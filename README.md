# Fanpage Inbox Bot

Hộp thư riêng cho fanpage Facebook: nhận tin nhắn Messenger, **tự chia cho nhân viên đang online & rảnh**,
chat đầy đủ media, và **tự phát hiện khách hàng tiềm năng** (SĐT + địa chỉ + nhu cầu) để đẩy sang API nội bộ.

Dự án làm theo **spec-driven development** — đọc spec trước khi sửa code:

| Tài liệu | Nội dung |
|---|---|
| [specs/01-requirements.md](specs/01-requirements.md) | Yêu cầu (FR/NFR), phạm vi, câu hỏi mở |
| [specs/02-design.md](specs/02-design.md) | Kiến trúc, module, dữ liệu, luồng, API |
| [specs/03-tasks.md](specs/03-tasks.md) | Danh sách task & trạng thái |

Code tham chiếu spec bằng comment `spec: FR-x.y`.

**Cài đặt trên máy mới / VPS: xem [docs/SETUP.md](docs/SETUP.md)** (yêu cầu, biến môi trường, Docker, kết nối Facebook, xử lý sự cố).

## Cấu trúc

```
apps/server   NestJS 11 + TypeORM (Postgres | SQLite) + Socket.IO
  src/modules/
    channels/core       ChannelAdapter interface + registry (thêm Instagram/Zalo tại đây)
    channels/facebook   webhook, kiểm chữ ký, Graph API client, Messenger adapter
    conversations       inbound / outbound / hộp thư / ghi chú
    routing             chia việc (strategy least_load | round_robin), hàng đợi
    presence            online / bận / vắng, theo kết nối socket
    leads               extractor (SĐT/địa chỉ/nhu cầu), pipeline, outbox đẩy API nội bộ
    pages, media, labels, quick-replies, users, auth, settings, audit, stats, realtime
apps/web      React + Vite: hộp thư 3 cột, khách tiềm năng, tổng quan, quản trị
```

Các module giao tiếp qua **event bus** (`src/common/events.ts`) — thêm tính năng mới (vd bot AI tự trả lời)
bằng cách viết module lắng nghe `message.received`, không phải sửa module cũ.

## Chạy thử trên máy

```powershell
git clone https://github.com/Sa-luy/CRM-Messenger-FB-manage.git
cd CRM-Messenger-FB-manage
npm run install:all
copy apps\server\.env.example apps\server\.env   # rồi sửa ENCRYPTION_KEY, JWT_SECRET, FB_*
npm run dev:server     # http://localhost:3000/api
npm run dev:web        # http://localhost:5173  (đăng nhập ADMIN_EMAIL / ADMIN_PASSWORD)
```

Kiểm thử:

```powershell
npm test                                   # unit: chữ ký webhook, trích xuất lead, chiến lược chia việc
```

Smoke test end-to-end (không cần Facebook — giả lập webhook có chữ ký): khởi động server với `FB_APP_SECRET=test`,
`SQLITE_PATH=./data/smoke.sqlite`, `PORT=3999` rồi chạy `node scripts/smoke.mjs` trong `apps/server`.

## Kết nối Fanpage Facebook

1. Tạo app tại developers.facebook.com → loại **Business** → thêm sản phẩm **Messenger**.
2. **Webhook**: Callback URL `https://<domain>/api/webhooks/facebook`, Verify Token = `FB_VERIFY_TOKEN`.
   Chọn các field: `messages, messaging_postbacks, message_reads, message_deliveries, messaging_referrals, message_echoes, feed`.
3. Nhập **App ID / App Secret** ở **Quản trị → Fanpage** (hoặc `FB_APP_ID` / `FB_APP_SECRET` trong `.env`) (dùng để kiểm chữ ký webhook — sai là bị từ chối 403).
4. Lấy **Page Access Token dài hạn** (khuyên dùng System User trong Business Manager) với quyền
   `pages_messaging`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`.
5. Trong web: **Quản trị → Fanpage** → nhập Page ID + token → hệ thống xác minh và tự đăng ký webhook cho page.
6. Để app chạy cho khách thật: gửi **App Review** cho `pages_messaging` (và tính năng **Human Agent** nếu muốn trả lời sau 24h).

## Chia hội thoại

- Nhân viên đăng nhập web = online. Chọn trạng thái **Đang có mặt / Bận / Vắng mặt** ở góc trên.
- Tin nhắn mới → giao cho người **ONLINE** và còn chỗ (`số hội thoại mở < tối đa`), ưu tiên người từng chăm khách đó,
  sau đó người ít việc nhất. Không ai rảnh → **hàng đợi**, tự giao ngay khi có người rảnh.
- Nhân viên mất kết nối > `PRESENCE_GRACE_SECONDS`, sau thêm `REASSIGN_AFTER_SECONDS` mà chưa quay lại → các khách đang chờ trả lời được trả về hàng đợi.
- Đánh dấu **xong** (✓) để giải phóng chỗ cho khách tiếp theo.

## Khách hàng tiềm năng → API nội bộ

Cấu hình `LEAD_API_URL`, `LEAD_API_AUTH_HEADER`, `LEAD_API_KEY`. Payload mặc định ở `specs/02-design.md §7`;
nếu API của bạn khác, chỉ sửa `buildPayload()` trong `apps/server/src/modules/leads/lead-push.service.ts`.
Lỗi sẽ được thử lại (backoff mũ, 8 lần), có nút **Gửi lại** trên giao diện.

## Triển khai VPS (Docker)

```bash
cp apps/server/.env.example apps/server/.env   # điền giá trị thật, PUBLIC_URL=https://<domain>
# đặt chứng chỉ TLS vào deploy/certs (fullchain.pem, privkey.pem), sửa server_name trong deploy/nginx.conf
docker compose up -d --build
```

Production nên đặt `DB_SYNC=false` sau lần khởi tạo đầu tiên và dùng migration của TypeORM khi đổi schema.
Không dùng Docker: `npm run build && pm2 start apps/server/dist/main.js --name inbox` sau Nginx.
