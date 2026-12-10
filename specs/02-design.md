# 02 — Design: Fanpage Inbox Bot

Truy vết: mỗi mục ghi các `FR-*` mà nó đáp ứng.

## 1. Kiến trúc tổng thể

```
           Facebook Graph / Webhooks
                 │        ▲
     POST webhook│        │ Send API / Profile API
                 ▼        │
┌──────────────────────────────────────────────────────────────┐
│ apps/server  (NestJS, 1 process)                             │
│                                                              │
│  channels/facebook ──► ChannelRegistry ──► InboundService ───┼─► EventBus
│        ▲                                                     │     │
│        └──────────── OutboundService ◄── MessagesController  │     │
│                                                              │     ▼
│  conversations   contacts   media   routing   leads   presence    realtime(Socket.IO)
│        │            │         │        │        │         │           │
│        └────────────┴── TypeORM (Postgres | SQLite) ────────┘           │
│                                       leads ─► LeadPushWorker ─► Internal Lead API
└──────────────────────────────────────────────────────────────┘          │
                                                                          ▼
                                apps/web (React SPA) ◄── WebSocket + REST ─┘
```

- **Một process** cho Phase 1 (đủ NFR-1). Trạng thái presence ở bộ nhớ + DB; khi scale nhiều process: thêm Redis adapter cho Socket.IO và chuyển `PresenceService` sang Redis (interface đã tách).
- Giao tiếp giữa module: **gọi service qua DI cho truy vấn**, **phát sự kiện (`@nestjs/event-emitter`) cho tác dụng phụ** → module mới chỉ cần lắng nghe sự kiện (NFR-2).

## 2. Cấu trúc thư mục

```
apps/server/src
├── main.ts / app.module.ts
├── config/               cấu hình typed từ env                       (NFR-3,6.3)
├── common/               crypto, guards, decorators, events, utils
├── database/             TypeORM config, entities chung
├── modules/
│   ├── auth/             login, JWT strategy, RolesGuard              (FR-3.1)
│   ├── users/            CRUD agent                                   (FR-6.1)
│   ├── presence/         trạng thái online/bận, grace timer           (FR-3.2–3.5)
│   ├── channels/
│   │   ├── core/         ChannelAdapter interface, registry, types    (FR-9.1)
│   │   ├── facebook/     webhook ctrl, signature, graph client, adapter (FR-1)
│   │   ├── zalo/         Zalo cá nhân: bridge client, adapter, QR login, trạng thái (FR-9.4)
│   │   └── telegram/     Telegram cá nhân: driver GramJS (+ giả), adapter, đăng nhập, chọn nhóm (FR-9.5)
│   ├── pages/            CRUD fanpage, mã hoá token                   (FR-1.1,1.2,1.7,1.8)
│   ├── conversations/    Conversation, Message, inbound/outbound svc  (FR-2)
│   ├── media/            tải/lưu file, phục vụ file                   (FR-2.6,2.7)
│   ├── routing/          engine + strategies + queue                  (FR-4)
│   ├── leads/            extractors, lead svc, push outbox worker     (FR-5)
│   ├── labels/  quick-replies/  notes/  settings/  audit/  stats/     (FR-2.8–2.12, 6)
│   └── realtime/         Socket.IO gateway, push event tới client    (FR-2.15)
apps/web/src
├── api/ (REST client, socket)   store/ (zustand)
├── pages/ Login, Inbox, Leads, Admin(Agents, Pages, Labels, Replies, Settings), Dashboard
└── components/inbox/ ConversationList, ChatPanel, MessageBubble, Composer, CustomerPanel, LeadForm
```

## 3. Mô hình dữ liệu

```
User(id, name, email, passwordHash, role[SUPER_ADMIN|ADMIN|AGENT], maxConcurrent, isActive,
     status[ONLINE|BUSY|AWAY|OFFLINE], lastAssignedAt, avatarUrl?(FR-6.14), preferences?(json, FR-6.13, select:false), createdAt)

StaffMessage(id, channel['team'|'dm:<idA>:<idB>' sorted], senderId, text?, attachments?(json), createdAt)   idx(channel, createdAt)  (FR-6.15)
StaffChatRead(userId+channel PK, lastReadAt)    unread = tin của người khác có createdAt > lastReadAt

Page(id, channel[MESSENGER|INSTAGRAM], externalId(page id), name, pictureUrl,
     accessTokenEnc, isActive, createdAt)

Contact(id, pageId, channel, externalId(PSID), name, avatarUrl, phone?, address?,
        lastAssigneeId?, createdAt)                            unique(pageId, externalId)

Conversation(id, pageId, contactId, channel, type[DM|COMMENT],
     status[QUEUED|OPEN|DONE|ARCHIVED|SPAM], assigneeId?, queuedAt?,
     starred, unreadCount, lastMessageAt, lastMessagePreview, lastMessageFromPage,
     lastCustomerMessageAt, awaitingReply(bool), adId?, adTitle?, firstResponseAt?,
     createdAt)

Message(id, conversationId, externalId(mid)?, direction[IN|OUT|SYSTEM],
     senderType[CUSTOMER|AGENT|BOT|SYSTEM], senderUserId?, text?,
     attachments(json: [{type,url,mime,name,size}]), status[PENDING|SENT|DELIVERED|READ|FAILED],
     error?, replyToExternalId?, createdAt)                   unique(externalId)

Label(id, name, color)  ConversationLabel(conversationId, labelId)
Note(id, conversationId, authorId, text, createdAt)
QuickReply(id, shortcut, text, createdBy)

LeadExtraction(conversationId PK, phone?, phoneText?, address?, need?, updatedAt)
Lead(id, conversationId?, contactId?, pageId?, name, phone, address?, need?, note?,
     source[AUTO|MANUAL], createdById?, pushStatus[PENDING|SENT|FAILED],
     pushAttempts, nextAttemptAt?, lastError?, externalRef?, createdAt, updatedAt)

Setting(key PK, value json)       AuditLog(id, actorId?, action, entity, entityId, data json, createdAt)
```

Chỉ mục: `conversation(status, lastMessageAt)`, `conversation(assigneeId, status)`, `message(conversationId, createdAt)`, `lead(phone)`.

## 4. Luồng chính

### 4.1 Nhận tin (FR-1.3–1.6, FR-2.7, FR-2.9)
1. `FacebookWebhookController.receive` đọc **raw body**, kiểm tra `X-Hub-Signature-256 = sha256=HMAC(appSecret, raw)` bằng `timingSafeEqual` → sai: 403.
2. Trả 200 ngay; đẩy payload vào `setImmediate` → `FacebookAdapter.parseWebhook()` chuẩn hoá thành `InboundEvent[]`:
   `{kind: message|echo|read|delivery|referral|postback, pageExternalId, contactExternalId, mid, text, attachments[], referral?, timestamp}`.
3. `InboundService.handle(event)`:
   - bỏ qua nếu `mid` đã tồn tại (idempotent);
   - upsert `Contact` (lần đầu gọi `getProfile` lấy tên + avatar);
   - lấy hội thoại DM hiện tại của contact (không phải SPAM) hoặc tạo mới;
   - `MediaService.ingestRemote(url)` tải từng attachment về `storage/` → URL nội bộ `/media/<id>`;
   - lưu `Message(IN)`, cập nhật `lastMessage*`, `unreadCount++`, `awaitingReply=true`;
   - nếu có referral quảng cáo → set `adId`, gắn nhãn `ad_reply`;
   - phát `message.received {conversation, message, isNewConversation}`.
4. `echo` (tin page gửi từ nơi khác, vd Meta Inbox) → lưu `Message(OUT, senderType=AGENT, senderUserId=null)` nếu chưa có `mid`, để hộp thư đồng bộ.
5. `read`/`delivery` → cập nhật `status` các tin OUT ≤ watermark, phát `message.status`.

### 4.2 Chia việc (FR-4)
`RoutingService` lắng nghe:

| Sự kiện | Hành động |
|---|---|
| `message.received` khi conv `QUEUED`/`DONE`/chưa có assignee | `assign(conv)` |
| `presence.available(userId)` (online lại, BUSY→ONLINE) | `drainQueue()` |
| `conversation.closed` / `conversation.transferred` | `drainQueue()` |
| `presence.unavailable(userId)` | hẹn `REASSIGN_AFTER_SECONDS` → requeue các conv `awaitingReply` của user nếu họ vẫn chưa quay lại |

`assign(conv)`:
```
candidates = presence.availableAgents()          // ONLINE && open < maxConcurrent
if contact.lastAssigneeId ∈ candidates → chọn người đó           (sticky, FR-4.2)
else chọn theo strategy (LeastLoadStrategy: min open, rồi min lastAssignedAt)  (FR-4.3)
nếu rỗng → status=QUEUED, queuedAt=now                           (FR-4.4)
else → status=OPEN, assigneeId, ghi Message(SYSTEM "Đã giao cho X"), AuditLog,
       phát conversation.assigned
```
`drainQueue()` lặp: lấy conv `QUEUED` theo `queuedAt` tăng dần, gọi `assign` tới khi hết ứng viên.
Đồng thời: mọi thao tác routing chạy qua **mutex trong process** (`async-mutex`) để không giao 1 conv cho 2 người / vượt `maxConcurrent`.

`RoutingStrategy` interface: `pick(candidates: AgentLoad[], conv): AgentLoad | null`. Đăng ký theo setting `routing.strategy` (`least_load` | `round_robin`).

### 4.2b Điểm nhân viên & chia theo điểm (FR-4.10, FR-10)
- `modules/scoring`: entity `agent_daily_stats (userId, day, onlineSeconds, replyCount, replySecondsSum)`.
  - Mỗi 60s: agent đang kết nối với trạng thái `ONLINE`/`BUSY` được +60 `onlineSeconds` cho ngày hiện tại (giờ VN).
  - `message.created`: tin khách → ghi mốc "chờ trả lời" của hội thoại (nếu chưa có); tin `AGENT` có `senderUserId` → nếu có mốc, cộng `replyCount`/`replySecondsSum` cho agent đó và xoá mốc.
  - `ScoringService` giữ cache điểm (làm mới mỗi phút + khi gọi API) → `score(userId)` đồng bộ cho routing.
- `ScoreStrategy.pick`: sort theo `score` giảm dần → `open` tăng dần → `lastAssignedAt` cũ nhất. `RoutingService` gắn `score` vào `AgentLoad` trước khi gọi strategy.
- API: `GET /api/scoring` (admin) → `[{ userId, score, onlineHours, avgReplySeconds, replies }]`.

### 4.3 Presence (FR-3.2–3.5)
- `PresenceService` giữ `Map<userId, {sockets:Set, status, graceTimer}>`.
- Socket connect (JWT trong handshake) → thêm socket; nếu đây là socket đầu và status đã chọn là ONLINE → `presence.available`.
- Disconnect hết → bắt đầu grace timer `PRESENCE_GRACE_SECONDS` → `OFFLINE` + `presence.unavailable`.
- Agent đổi trạng thái qua `PATCH /me/status` hoặc socket `presence:set`.
- `openCount(userId)` = count conv `OPEN` của user (cache, cập nhật theo sự kiện, đồng bộ lại mỗi 60s).

### 4.4 Gửi tin (FR-2.6, FR-2.14)
`POST /conversations/:id/messages` (multipart: `text?`, `files[]?`)
1. Kiểm tra quyền (assignee hoặc admin).
2. Kiểm tra cửa sổ: `now - lastCustomerMessageAt` ≤ 24h → `RESPONSE`; ≤ 7 ngày & setting `messenger.humanAgentTag` → `MESSAGE_TAG/HUMAN_AGENT`; còn lại → 422.
3. Lưu `Message(OUT, PENDING)`, phát realtime ngay (optimistic).
4. `OutboundService` → `adapter.sendMessage()`: văn bản qua `/me/messages`; file gửi **multipart `filedata`** với `attachment.type ∈ image|video|audio|file` (theo MIME).
5. Thành công → lưu `mid`, `SENT`; lỗi → `FAILED` + `error`, cho phép gửi lại.
6. Đặt `awaitingReply=false`, `firstResponseAt` nếu chưa có, `unreadCount=0`.

### 4.5 Lead (FR-5)
```
message.received(text) ──► LeadPipeline
   ├─ extractors[] (PhoneExtractor, AddressExtractor, NeedExtractor, …plugin)
   ├─ merge vào LeadExtraction(conversationId)   (chỉ ghi đè trường rỗng; SĐT mới nhất thắng)
   ├─ phát lead.extraction.updated  → UI cập nhật panel
   └─ nếu phone && address && need && chưa có lead AUTO cho conv
          → LeadsService.upsert(source=AUTO)  (dedup theo phone trong LEAD_DEDUP_DAYS)
          → gắn nhãn "Qualified", Message(SYSTEM "Đã ghi nhận khách hàng tiềm năng")
          → phát lead.created
LeadPushWorker: mỗi 10s lấy lead PENDING có nextAttemptAt ≤ now
   → POST LEAD_API_URL; 2xx → SENT (+externalRef từ response.id nếu có)
   → lỗi → attempts++, nextAttemptAt = now + 2^attempts * 30s; attempts ≥ 8 → FAILED
```
`LeadExtractor` interface: `extract(text, ctx): Partial<{phone, address, need}>`; đăng ký qua token `LEAD_EXTRACTORS` (multi-provider) → thêm AI extractor không đụng pipeline.

### 4.6 Realtime (FR-2.15, FR-2.16)
Socket.IO namespace `/inbox`, auth JWT. Phòng: `user:<id>`, `admins`, `queue`.
Server → client: `conversation.upsert`, `message.new`, `message.status`, `conversation.assigned`, `lead.extraction`, `lead.created`, `presence.update`, `staff.message` (kênh chung → phòng `everyone`, chat 1-1 → `user:<a>` + `user:<b>`), `staff.read` (→ `user:<id>`, các tab khác xoá badge), `staff.update` (tên/ảnh nhân viên đổi → tải lại `/users`) (FR-6.14, FR-6.15).
Client → server: `presence:set {status}`, `typing {conversationId}` (→ `sender_action=typing_on`, throttle 5s).
Quy tắc phát: sự kiện của conv gửi tới `user:<assigneeId>` + `admins` (+ `queue` nếu QUEUED và setting cho phép).

## 5. REST API (tiền tố `/api`)

| Method & path | Mô tả | Quyền |
|---|---|---|
| POST `/auth/login` | trả `{token, user}` | public |
| GET `/me`, PATCH `/me/status` | thông tin, đổi trạng thái | auth |
| GET/POST/PATCH `/users` | quản lý nhân viên | admin |
| GET `/presence` | danh sách agent + trạng thái + tải | auth |
| GET/POST/DELETE `/pages`, POST `/pages/:id/subscribe` | fanpage | admin |
| GET `/conversations?tab&filter&labelId&assigneeId&q&cursor` | danh sách | auth |
| GET `/conversations/:id` | chi tiết + contact + labels + extraction + leads | auth |
| GET `/conversations/:id/messages?before` | phân trang tin | auth |
| POST `/conversations/:id/messages` | gửi (multipart) | assignee/admin |
| POST `/conversations/:id/read`, `/unread`, `/star`, `/done`, `/reopen`, `/archive`, `/spam` | thao tác | assignee/admin |
| POST `/conversations/:id/assign {userId}` | chuyển giao | assignee/admin |
| POST `/conversations/:id/claim` | nhận từ hàng đợi | auth |
| PUT `/conversations/:id/labels {labelIds}` | nhãn | assignee/admin |
| GET/POST `/conversations/:id/notes` | ghi chú | assignee/admin |
| GET/POST/PATCH/DELETE `/labels`, `/quick-replies` | danh mục | GET auth, ghi admin |
| GET `/leads?…`, GET `/leads/export.csv`, POST `/leads`, PATCH `/leads/:id`, POST `/leads/:id/push` | lead | auth (agent: lead của mình) |
| GET/PUT `/settings` | cấu hình | admin |
| GET `/stats/overview` | dashboard | admin |
| GET `/stats/me/today` | lời chào: hội thoại đã trả lời, tin đã gửi, lead hôm nay của chính mình (FR-6.13) | auth |
| GET/PUT `/me/profile/preferences {preferences}` | cài đặt cá nhân (object ≤ 8 KB, server không diễn giải) (FR-6.13) | auth (của mình) |
| POST `/me/profile/avatar` (multipart `file`), DELETE `/me/profile/avatar` | ảnh đại diện của mình: JPG/PNG/WEBP/GIF ≤ 2 MB, phát `user.updated` (FR-6.14) | auth (của mình) |
| GET `/staff-chat`, GET `/staff-chat/unread` | danh sách kênh (kênh chung + từng đồng nghiệp: trạng thái, tin cuối, chưa đọc) / tổng chưa đọc (FR-6.15) | auth |
| GET/POST `/staff-chat/:with/messages?before` (multipart `text`, `files`), POST `/staff-chat/:with/read` | `:with` = `team` hoặc id đồng nghiệp; lịch sử 50 tin, gửi, đánh dấu đã đọc (FR-6.15) | auth (chat 1-1: chỉ hai người) |
| GET/POST `/webhooks/facebook` | webhook Meta | chữ ký |
| GET `/media/:file` | file media (token qua query `t=` hoặc header) | auth |

## 6. Bảo mật (NFR-4)
- Raw body chỉ bật cho route webhook; HMAC so sánh constant-time.
- Page token mã hoá AES-256-GCM với `ENCRYPTION_KEY` (32 byte base64).
- `@nestjs/throttler`: 10 lần/phút cho `/auth/login`.
- Upload: `multer` giới hạn 25MB, whitelist MIME `image/* video/* audio/* application/pdf, office, zip, text/plain`.
- Media phục vụ qua controller có auth (ký URL ngắn hạn `?t=<jwt>` cho thẻ `<img>/<video>`).

## 7. Internal Lead API (mặc định — chờ xác nhận, xem câu hỏi mở #1)
```
POST ${LEAD_API_URL}
Headers: Content-Type: application/json, ${LEAD_API_AUTH_HEADER}: ${LEAD_API_KEY}
Body:
{
  "source": "facebook_inbox", "method": "AUTO" | "MANUAL",
  "name": "Nam Tran", "phone": "0912345678", "address": "...", "need": "...",
  "note": "...", "page": {"id": "...", "name": "..."},
  "conversation_url": "https://<host>/inbox/<convId>",
  "ad_id": "...", "agent": {"id": "...", "name": "...", "email": "..."},
  "created_at": "ISO-8601"
}
→ 2xx = thành công; nếu body có "id" sẽ lưu vào externalRef.
```
Mapping nằm trong `LeadPushClient.buildPayload()` — đổi schema chỉ sửa 1 hàm.

## 8. Cấu hình (env)
`PORT, PUBLIC_URL, DB_TYPE(sqlite|postgres), DATABASE_URL, SQLITE_PATH, JWT_SECRET, ENCRYPTION_KEY,
FB_APP_SECRET, FB_VERIFY_TOKEN, FB_GRAPH_VERSION(v21.0), STORAGE_DIR, PRESENCE_GRACE_SECONDS,
REASSIGN_AFTER_SECONDS, LEAD_API_URL, LEAD_API_AUTH_HEADER, LEAD_API_KEY, LEAD_DEDUP_DAYS,
ADMIN_EMAIL, ADMIN_PASSWORD` (seed admin lần đầu), `ZALO_BRIDGE_URL` (FR-9.4, mặc định `http://localhost:3100`; docker `http://zalo:3100`), `TELEGRAM_FAKE=1` (FR-9.5, chỉ kiểm thử: Telegram giả + `/api/dev/telegram-fake/*`).
Bridge: `ZALO_SERVER_URL, ZALO_BRIDGE_PORT(3100), ZALO_DATA_DIR(/data/zalo), ZALO_SEND_DELAY_MS(2000-5000), ZALO_FAKE`.

## 9. Triển khai (NFR-6)
- `docker-compose.yml`: `postgres`, `server` (phục vụ luôn build của web dưới `/`), `nginx` (TLS, proxy `/socket.io` với upgrade).
- Webhook URL đăng ký trong Meta App: `https://<domain>/api/webhooks/facebook`.

## 10. Kiểm thử (NFR-7)
- `signature.spec.ts`: chữ ký đúng/sai/thiếu.
- `phone/address/need extractor.spec.ts`: bộ câu tiếng Việt thực tế.
- `least-load.strategy.spec.ts` + `routing.service.spec.ts`: sticky, hoà, đầy tải, hàng đợi.

## 10b. Cài đặt cá nhân & theme (FR-6.13)
- `apps/web/src/prefs/prefs.ts` — store zustand `usePrefs` (`Prefs`: lang, font, dark, msgSize, greeting, theme, menuOrder, menuHidden, sound, desktop, sendKey, quickLike, spellcheck). Lưu localStorage `inbox.prefs.<userId>` (+ `inbox.prefs.last` để áp ngay từ màn hình đăng nhập, không chớp) và PUT `/me/profile/preferences` (debounce 600 ms); khi đăng nhập `loadFor(userId)` lấy bản trên server (nếu server chưa có thì đẩy bản trên máy lên). `applyPrefs()` ghi biến CSS lên `<html>`, class `dark`, `color-scheme`, `--font` (font Google chỉ tải khi được chọn), `--msg-size`.
- `prefs/themes.ts` — danh mục theme: mỗi theme chỉ khai báo accent, accent2 và (theme tối) bg/card; `themeVars()` suy ra `--blue`, `--blue-dark`, `--blue-soft`, `--on-accent` (chữ trắng/đen theo tương phản), `--bg`, `--app-bg`, `--card`, `--text`, `--text2`, `--muted`, `--line`, `--line-soft`, `--hover`, `--in-bubble`. `styles.css` chỉ dùng các biến này cho nền/viền/chữ chung (màu trạng thái như pill/cảnh báo giữ màu riêng).
- Menu: `menuFor(me, prefs)` trong `AdminShell` lọc theo vai trò **trước** rồi mới sắp theo `menuOrder` / bỏ `menuHidden` — người dùng không thể thêm mục vượt quyền; route vẫn được chặn như cũ.
- Thông báo: `notify()` kiểm `prefs.sound` / `prefs.desktop`; `notifyUrgent()` (FR-4.16) không đổi. Soạn tin: `isSendKey()` / `keyHint()` trong `Composer.tsx`, dùng cả ở `PostPanel`.

## 10c. Ảnh đại diện & Chat nội bộ (FR-6.14, FR-6.15)
- Ảnh: `ProfilePage` cắt vuông + thu 256×256 JPEG bằng canvas rồi POST `/me/profile/avatar`; `ProfileService.setAvatar` lưu qua `MediaService.save`, xoá file cũ (`MediaService.remove`), emit `Events.USER_UPDATED` → gateway phát `staff.update`. Web: store giữ `users` (từ `/users`); `components/StaffAvatar.tsx` (`StaffAvatar`, `StaffName`) tra ảnh theo id nên mọi trang dùng cùng một ảnh, không cần thêm trường vào từng API báo cáo.
- Chat nội bộ: module `modules/staff-chat` (`StaffChatService`: `resolve`, `overview`, `history`, `send`, `markRead`; `canAccess` / `membersOf` / `dmKey`). Gửi tin → emit `Events.STAFF_MESSAGE`, đọc → `Events.STAFF_READ`; `RealtimeGateway` có `@OnEvent` chuyển tiếp tới socket (NFR-2). Web: `pages/TeamChatPage.tsx` (`/team-chat/:with?`), store `staffUnread` + `staffOpen` (chat đang mở không kêu/không tăng badge), âm báo qua `notify()` nên tôn trọng Cài đặt › Thông báo.

## 11. Điểm mở rộng
| Muốn thêm | Làm gì |
|---|---|
| Instagram DM / Zalo OA | thêm `XxxAdapter implements ChannelAdapter`, đăng ký trong `ChannelRegistry`, thêm webhook controller |
| Bot AI tự trả lời | module mới lắng nghe `message.received`, gọi `OutboundService.send(senderType=BOT)` |
| Chia việc theo kỹ năng/page | strategy mới implements `RoutingStrategy` |
| Trích xuất lead bằng AI | provider mới vào `LEAD_EXTRACTORS` |
| Nhiều server | Redis adapter Socket.IO + `PresenceStore` Redis + khoá phân tán cho routing |

## 12. Zalo cá nhân (FR-9.4)

```
điện thoại khách ⇄ Zalo ⇄ apps/zalo-bridge (zca-js, 1 phiên Zalo Web / số Zalo) ⇄ server (kênh ZALO) ⇄ hộp thư
```
- `apps/zalo-bridge` — tiến trình Node riêng (container `zalo`, không mở cổng ra ngoài). Giữ phiên Zalo Web của từng tài
  khoản (`/data/zalo/<uid>.session`, AES-GCM bằng `ENCRYPTION_KEY`), nghe WebSocket của Zalo, đẩy sự kiện về server
  `POST /api/channels/zalo/events`, nhận lệnh gửi `POST /accounts/:uid/send` (chờ 2–5 s + "đang soạn tin").
  Bí mật dùng chung = `HMAC-SHA256(ENCRYPTION_KEY, "zalo-bridge")`, header `x-bridge-secret`, không cần cấu hình thêm.
  API: `POST /logins`, `GET /logins/:id` (QR → scanned → done), `GET /accounts`, `POST /accounts/:uid/reconnect|send|typing`,
  `GET /accounts/:uid/users/:id`, `DELETE /accounts/:uid`. `ZALO_FAKE=1` thay zca-js bằng Zalo giả cho kiểm thử (`/fake/*`).
- Server: mỗi tài khoản Zalo là 1 `Page` (`channel=ZALO`, `externalId="zalo:<uid>"`, `ownerUserId`, `linkConnected`,
  `linkNote`, `linkChangedAt`); khách = `Contact.externalId` = id Zalo của khách; tin = `Message.externalId="zalo:<msgId>"`.
  `ZaloAdapter` (ChannelAdapter) gửi qua bridge; tin tự gửi từ điện thoại / tiếng vọng tin của mình đi đường `echo`
  (gộp theo `ref` = id tin trong hộp thư). `ownerUserId` null = số công ty: hội thoại đi qua routing như Messenger.
  Có `ownerUserId` = số riêng của sale: `InboundService` tạo hội thoại đã giao cho chủ; `RoutingService.keepWithZaloOwner`
  giữ ở chủ; `requeueWaiting` bỏ qua các hội thoại này.
  `ZaloService.refresh` (60 s) đọc lại trạng thái bridge; sự kiện `zalo.status` → `AlertService.onZalo` (kind `ZALO`).
- API người dùng: `GET /api/zalo/accounts`, `POST /api/zalo/accounts/login` (sale: luôn là chính mình; admin: `ownerUserId` hoặc null = số công ty), `GET /api/zalo/accounts/login/:id`,
  `POST /api/zalo/accounts/:id/reconnect`, `POST /api/zalo/accounts/:id/owner` (admin), `POST /api/zalo/accounts/:id/replace {newId}` (admin — chuyển contact/hội thoại sang số mới, gộp trùng theo id Zalo của khách), `DELETE /api/zalo/accounts/:id`.
  Giao diện: Quản trị → *Fanpage & Zalo* (mọi số, chọn chia tự động / chỉ giao cho 1 sale); Hồ sơ → *Zalo của tôi*; tab *Zalo* trong hộp thư.
- Kiểm thử: `apps/zalo-bridge` `npm test` (chuyển đổi tin), `apps/server/scripts/zalo-smoke.mjs` (bridge giả, 38 bước).

## 13. Telegram cá nhân (FR-9.5)

```
Telegram (MTProto) ⇄ GramJS TelegramClient (1 / tài khoản, trong tiến trình server) ⇄ kênh TELEGRAM ⇄ hộp thư (tab Telegram, chỉ chủ tài khoản)
```
- `tg-driver.ts`: interface `TgDriverFactory` (`startLogin(phone)` → `TgLogin.code/password/driver`, `restore(session)`) và `TgDriver`
  (`me, groups, sendText, sendFile, typing, chatInfo, onMessage, check, session, close(logOut)`). `GramFactory` dùng GramJS
  (`StringSession`, `auth.SignIn`, `SESSION_PASSWORD_NEEDED` → `account.GetPassword` + `computeCheck` + `auth.CheckPassword`, sự kiện
  `NewMessage`); API ID/hash đọc từ setting `secret.telegram.api` (mã hoá). `FakeTelegram` (`TELEGRAM_FAKE=1`, mã 11111, số đuôi 9
  cần mật khẩu "matkhau") + `TelegramFakeController` (`/api/dev/telegram-fake/inject|sent|revoke`) cho `telegram-smoke.mjs`.
  Chạy trong server (không có bridge riêng như Zalo); interface cho phép tách ra tiến trình riêng sau này.
- Mỗi tài khoản là 1 `Page` (`channel=TELEGRAM`, `externalId="tgu:<telegram user id>"`, `name="Tên · +84…"`, `accessTokenEnc` =
  session string mã hoá, `ownerUserId` = nhân viên, `chatIds` = nhóm đã chọn (simple-json), `linkConnected/linkNote`). Contact = 1 nhóm
  (`externalId` = chat id có dấu, vd `-100…`); `Message.externalId="tgu:<id>:<chat id>:<msg id>"`; `InboundEvent.senderName` = người viết.
- `TelegramAccountsService`: khôi phục mọi phiên khi khởi động (nền), `@Interval(2 phút)` kiểm tra `getMe` (mất phiên → `linkConnected=false`,
  thử nối lại trừ khi bị đăng xuất). Tin đến: bỏ nếu chat không nằm trong `chatIds`; tin `out` (tự gửi) chờ 1,5 s rồi bỏ nếu chính hộp thư
  vừa gửi (`TelegramDrivers.markSent/wasSent`), còn lại thành `echo`; tệp tải bằng GramJS vào storage trước khi vào `InboundService`
  (`InboundService.ingest` giữ URL `/api/media/…`). `TelegramAdapter` (ChannelAdapter) gửi qua driver đang sống của page.
- Quyền xem (chỉ chủ): `ConversationsService.canAccess` (TELEGRAM → `assigneeId = user`, kể cả admin), `visibility()` thêm
  `(channel <> 'TELEGRAM' OR assigneeId = :me)` cho mọi vai trò (list, counts, search); `RealtimeGateway.rooms` gửi sự kiện hội thoại
  Telegram chỉ tới `user:<chủ>` (không tới `admins`). Giao: `InboundService.getOrCreate` giao luôn cho `ownerUserId`
  (`OWNED_CHANNELS = ZALO, TELEGRAM`), `RoutingService.keepWithOwner`, `requeueWaiting` bỏ qua Telegram.
- Tab `telegram` = `channel=TELEGRAM AND type=DM`; tab *all* = `type=DM AND channel<>TELEGRAM`; `/conversations/counts` thêm `telegram`,
  `all` không gồm Telegram; web: badge menu Hộp thư = `all + telegram`, link tới hội thoại Telegram tự mở tab Telegram.
- Không phải khách: tin TELEGRAM không bật `awaitingReply/salePending`; `LeadPipelineService.process`, `ScoringService`, `notify/telegram.ts`,
  báo cáo (`report.ts`, `stats/overview`) bỏ qua kênh TELEGRAM; web ẩn khung lead và gợi ý trả lời.
- API: `GET /api/telegram/accounts` (của mình), `GET /api/telegram/accounts/all` (admin: chủ, tên, trạng thái, số nhóm — không có tin),
  `POST /api/telegram/accounts/login {phone}` → `{id, step:'code'}`, `POST …/login/:id/code {code}` → `step: 'password'|'done'`,
  `POST …/login/:id/password {password}`, `DELETE …/login/:id`, `GET|PUT /api/telegram/accounts/:id/groups` (chủ), `POST …/:id/reconnect`
  (chủ), `DELETE /api/telegram/accounts/:id` (chủ hoặc Super Admin; `auth.LogOut`), `GET|PUT /api/settings/telegram-app {apiId, apiHash}`
  (Super Admin). Audit `telegram.*`.
- Kiểm thử: `apps/server/scripts/telegram-smoke.mjs` với server chạy `TELEGRAM_FAKE=1`.
