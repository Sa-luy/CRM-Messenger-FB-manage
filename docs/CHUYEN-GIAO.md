# Chuyển giao dự án Hộp thư Fanpage (bot.donso.net)

> Tài liệu chuyển giao cho trợ lý AI hoặc lập trình viên tiếp nhận (Antigravity, Cursor, Claude Code…). Cập nhật **11/12/2026**.
> Đọc theo thứ tự: tài liệu này → [`CLAUDE.md`](../CLAUDE.md) (quy tắc kỹ thuật) → `specs/01-requirements.md` → `specs/02-design.md` → `specs/03-tasks.md`.
> **Không bao giờ** ghi mật khẩu, App Secret, token, khóa `ENCRYPTION_KEY` vào repo, vào chat hay vào log.

---

## 1. Hệ thống làm gì

- Hộp thư chung cho fanpage **Tập đoàn Bảo Duy - Solar Energy**. Nhận tin Messenger, bình luận Facebook, TikTok (bình luận), Zalo cá nhân (FR-9.4) và Telegram cá nhân (FR-9.5).
- Tự **chia khách cho sale đang online**, cho sale chat đầy đủ media.
- Tự **trích khách tiềm năng** (SĐT + địa chỉ + nhu cầu), đẩy sang CRM / Google Sheet.
- Có thống kê, chấm điểm nhân viên, cảnh báo, cài đặt cá nhân, ảnh đại diện nhân viên và chat nội bộ.
- Giao diện và spec viết **tiếng Việt**. Chủ dự án nhắn tiếng Việt và muốn được **trả lời bằng tiếng Việt**.

## 2. Kiến trúc và mã nguồn

Monorepo, không dùng workspaces. Mỗi app có `node_modules` riêng.

| Thư mục | Công nghệ | Vai trò |
|---|---|---|
| `apps/server` | NestJS 11, TypeORM (SQLite khi chạy trên máy, Postgres trên VPS), Socket.IO | API `/api`, webhook, realtime; phục vụ luôn bản build web |
| `apps/web` | React 19, Vite, zustand | Giao diện (`api/`, `store/store.ts`, `pages/`, `components/`) |
| `apps/zalo-bridge` | Node ESM, `zca-js` (không chính thức) | Giữ phiên Zalo Web của từng sale, chạy container `zalo` |

Các quy tắc bắt buộc (chi tiết trong `CLAUDE.md`):

- **Spec-driven**:
  - Đổi hành vi thì sửa spec trong cùng thay đổi: FR mới ở `01-requirements.md`, thiết kế ở `02-design.md`, task ở `03-tasks.md`.
  - Code ghi chú `// spec: FR-x.y`.
- **Event bus (NFR-2)**: tác dụng phụ giữa các module đi qua sự kiện trong `apps/server/src/common/events.ts` và `@OnEvent`. `modules/realtime/realtime.gateway.ts` chuyển sự kiện tới trình duyệt. Tính năng mới thì viết listener mới, không chèn vào inbound/outbound.
- **Không có migration**: TypeORM `synchronize` bật cả trên production. Cột mới phải nullable hoặc có default. Entity nằm trong `src/database/entities` (`ALL_ENTITIES`).
- **Cài đặt nghiệp vụ** (chia khách, bình luận, CRM, Meta App…) lưu trong DB qua `modules/settings` và sửa ở trang Quản trị, không qua `.env`.
- **Serialize hội thoại** qua `conversations/conversation.serializer.ts`. Field mới phải thêm cả vào `apps/web/src/types.ts`.
- **Hướng dẫn cài đặt nằm trong trang Quản trị**: khi hướng dẫn chủ dự án làm một quy trình bên ngoài (Meta, TikTok, Zalo…), viết luôn hướng dẫn từng bước vào trang Quản trị cạnh phần cài đặt đó. Dùng khối gập "📖 Hướng dẫn từng bước", ví dụ `apps/web/src/components/TikTokGuide.tsx`. Không ghi bí mật vào đó.

Lệnh hay dùng (chạy ở thư mục gốc):

```
npm run install:all   # cài server + web
npm run build         # build web rồi server
npm test              # jest phía server (hiện 139+ test, phải xanh trước khi deploy)
npm run dev:server    # http://localhost:3000/api
npm run dev:web       # http://localhost:5173
```

Kiểm thử đầu-cuối: `apps/server/scripts/*-smoke.mjs`, cách chạy xem `CLAUDE.md`. Web không có test tự động, phải kiểm bằng trình duyệt.

Trên Windows, dừng server chạy nền bằng PowerShell, chỉ dừng đúng process mình bật.

## 3. Triển khai (production)

- VPS Linux, thư mục `/opt/inbox`, chạy `docker-compose.vps.yml` gồm `postgres`, `server` (cổng 127.0.0.1:3000) và `zalo`. Nginx của aaPanel làm proxy cho tên miền **bot.donso.net**.
- SSH bằng khóa `~/.ssh/inbox_vps`, user `root`. IP VPS không ghi trong repo: xem `~/.ssh/known_hosts` trên máy chủ dự án, `D:/Chatbot-backup/RESTORE.md`, hoặc hỏi chủ dự án.
- Deploy:
  ```
  npm run build && tar czf - apps/server/src apps/web/src apps/server/scripts specs | ssh -i ~/.ssh/inbox_vps root@<IP> 'cd /opt/inbox && tar xzf - && docker compose -f docker-compose.vps.yml up -d --build'
  ```
  Sau đó xem log có dòng `Nest application successfully started`.
- Script một lần trên DB: `docker compose -f docker-compose.vps.yml exec -T server node - < script.cjs`. Trong container: `/app/server/dist`, `/app/server/node_modules`, biến `DATABASE_URL`, `ENCRYPTION_KEY`. Token và App Secret trong DB được mã hóa AES-GCM, giải bằng `dist/common/crypto.util.js`. **Chỉ in số đếm hoặc 4 ký tự cuối, không in bí mật.**
- Sao lưu và khôi phục: `D:/Chatbot-backup/RESTORE.md`.
- Quy ước làm việc: **chỉ commit và deploy khi chủ dự án đồng ý**. Commit lên nhánh `main`, remote `github.com/Sa-luy/CRM-Messenger-FB-manage`. Cuối commit message có dòng Co-Authored-By nếu công cụ yêu cầu.

## 4. Trạng thái hiện tại (11/12/2026)

### Mã nguồn
- `main` sạch, đã đẩy lên GitHub. Production đang chạy đúng các commit mới nhất:
  - `d14eb05`, `d7c1f76`: Telegram cá nhân, FR-9.5
  - `126fb31`: ảnh đại diện nhân viên (FR-6.14) và chat nội bộ (FR-6.15)
  - `65a8e86`: trang Cài đặt cá nhân, FR-6.13
- Backlog chưa làm (`specs/03-tasks.md`): B1 Instagram DM, B3 bot AI, B4 Redis nhiều instance, B5 ghi âm, B6 giao diện audit log.

### Meta / Facebook

| App | ID | Dùng cho | Trạng thái |
|---|---|---|---|
| **Bao Duy group** | 1894866281232058 | **bot.donso.net** (hệ thống này) | Live. Gắn doanh nghiệp **Bao Duy Group** (BAO DUY GROUP JOINT STOCK COMPANY, business_id 3931858750448626, **đã xác minh**). Là Tech Provider. **Đang chờ xét duyệt** 10 quyền (gửi 09/12), gồm Human Agent và Business Asset User Profile Access (ảnh khách). |
| Tập đoàn Bảo Duy | 2640573029702332 | Hệ thống riêng của sếp (vubaodan.com → nay **baoduy.net**) | Không thuộc dự án này. Sếp đã gỡ doanh nghiệp bị từ chối khỏi app. Hệ thống của sếp nay chạy bằng **app khác của sếp**. |
| Bảo Duy | 1955112719189000 | Tạo thử ngày 11/12, **không dùng** | Có thể xóa. |

**Sự việc ngày 11/12:** app Bao Duy group từng được chuyển tạm sang baoduy.net trong khoảng 09:03–13:31 giờ VN. Sau đó đã **trả lại như cũ**:
- Webhook trỏ `https://bot.donso.net/api/webhooks/facebook`. Đặt qua Graph `/{app}/subscriptions`, gồm các trường feed, messages, message_echoes, message_reads, message_deliveries, messaging_postbacks, messaging_referrals, standby.
- Trang Solar Energy (ID 608792248989487) đăng ký lại 7 trường (`GraphClient.subscribeApp`).
- 217 tin lỡ trong lúc tắt đã được kéo bù.

**Việc chủ dự án cần tự sửa trên Meta** (Bao Duy group → Thông tin cơ bản), vì lúc chuyển đã bị đổi sang baoduy.net:

| Ô | Giá trị đúng |
|---|---|
| Miền ứng dụng | `bot.donso.net` |
| URL chính sách quyền riêng tư | `https://tapdoanbaoduy.com/privacy` |
| URL hướng dẫn xóa dữ liệu | `https://tapdoanbaoduy.com/privacy` |
| Điều khoản dịch vụ | để trống |
| URL trang web | `https://bot.donso.net/` |
| URI chuyển hướng OAuth hợp lệ | chỉ `https://bot.donso.net/api/facebook-login/callback` (xóa dòng baoduy.net) |

Nếu chưa xác nhận đã sửa thì hỏi lại chủ dự án.

**Trang Solar Energy dùng chung với hệ thống của sếp.** bot.donso.net hiện **chỉ để xem**:
- Tự chia khách: tắt (`routing.autoAssign=false`).
- Tự động bình luận (`comments.enabled`): tắt.
- CRM: tắt.
- **Google Sheet: đang bật**. Cần hỏi xem có ghi trùng với hệ thống của sếp không.

Không bật tự trả lời hay tự chia khách khi chưa hỏi chủ dự án.

**Bảo mật doanh nghiệp Bao Duy Group:** hiện chỉ có **1 quản trị viên** và **chưa bật xác thực 2 yếu tố**. Đã khuyên thêm quản trị viên thứ hai và bật 2FA. Tài khoản Facebook của chủ dự án đang nằm trong nhiều doanh nghiệp lạ ("Delirious Fernando Jhone", "Juan P"…). Đã khuyên rời các doanh nghiệp đó.

### TikTok
- App TikTok for Business **"Bao Duy Inbox"** (App ID 7717237937099767826) đã được duyệt. Bình luận TikTok đã chạy (FR-9.3).
- Redirect đã đăng ký:
  - `https://bot.donso.net/api/tiktok/callback`
  - `https://bot.donso.net/api/tiktok/account/callback`
- Tin nhắn trực tiếp TikTok: đã nộp **Data Security and Privacy Review Intake Form**. Đang chờ email **DSPR DDQ** (bảng câu hỏi thẩm định), dự kiến quanh **24/12/2026**, gửi tới người liên hệ (email công ty). Khi có, giúp soạn câu trả lời. Trước đó adapter TikTok **từ chối mọi lệnh gửi tin nhắn**.

## 5. Việc đang chờ / việc tiếp theo

1. **Chờ Meta duyệt app Bao Duy group.**
   - Giữ bot.donso.net chạy liên tục.
   - **Không khóa** tài khoản người duyệt `metareview@tapdoanbaoduy.com` (vai trò ADMIN, tắt nhận khách tự động).
   - Khi được duyệt:
     - viết và chạy script **lấy bù ảnh đại diện** cho khách Messenger chưa có `avatarUrl`, theo mẫu `scripts/backfill-names.cjs`: gọi Profile API lấy `profile_pic`, ingest qua media, chỉ in số đếm. Hôm 09/12 chỉ 2/1119 khách có ảnh;
     - rồi **khóa** tài khoản metareview.
   - Bị từ chối quyền nào thì sửa video hoặc mô tả và gửi lại riêng quyền đó.
2. **Chờ email DSPR DDQ của TikTok** (khoảng 24/12) và giúp trả lời.
3. Sau khi chủ dự án sửa các ô ở mục 4, kiểm tra lại cấu hình Meta.
4. Ý tưởng **gọi thoại Zalo** trong hộp thư / app "ZBảoDuy": **để sau, chưa làm khi chưa được yêu cầu**.
   - `zca-js` không có API gọi thoại.
   - Hướng dự kiến: server chỉ làm phần báo hiệu cuộc gọi, âm thanh WebRTC chạy trên máy sale.
   - Bắt đầu bằng thử nghiệm nhỏ trên một số Zalo phụ.
   - Rủi ro: Zalo đổi giao thức, Zalo khóa số.
5. Chưa kiểm thật trên production: âm báo và thông báo máy tính của chat nội bộ, giao diện điện thoại của trang Chat nội bộ.

## 6. Tài liệu khác trong repo

| File | Nội dung |
|---|---|
| `README.md` | Tổng quan |
| `docs/SETUP.md` | Cài đặt máy mới / VPS, biến môi trường, kết nối Facebook, xử lý sự cố |
| `docs/huong-dan-xac-minh-BM-app-vubaodan.md` | Hướng dẫn xác minh doanh nghiệp cho app của sếp (tên miền cũ vubaodan.com, nay là baoduy.net) |
| `docs/yeu-cau-man-hinh-ket-noi-meta.md` | Spec màn hình "Kết nối Meta" đưa cho hệ thống của sếp |
| `.claude/launch.json` | Cấu hình chạy thử `server`, `web`, `zalo-fake` |

## 7. Cách làm việc với chủ dự án

- Trả lời **tiếng Việt**, ngắn, từng bước có số thứ tự, ghi rõ bấm vào đâu. Chủ dự án hay gửi ảnh chụp màn hình rồi hỏi "tiếp".
- Chủ dự án tự làm các thao tác trên Meta / TikTok và tự nhập bí mật. Không xin họ gửi App Secret hay mật khẩu qua chat.
- Việc ảnh hưởng production (deploy, tắt/bật server, đổi webhook) chỉ làm khi họ đồng ý rõ ràng. Báo lại kết quả đã kiểm chứng: log, mã HTTP, số đếm.
