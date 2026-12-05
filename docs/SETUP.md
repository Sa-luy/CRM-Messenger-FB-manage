# Hướng dẫn cài đặt trên môi trường mới

Tài liệu này đi từ một máy trống tới hệ thống chạy được: (A) chạy trên máy cá nhân để phát triển,
(B) triển khai lên VPS bằng Docker, (C) kết nối Fanpage Facebook, (D) cấu hình sau khi chạy.

---

## 0. Yêu cầu

| Thành phần | Phiên bản | Ghi chú |
|---|---|---|
| Node.js | 22 LTS trở lên (đã chạy với 22 và 24) | kèm npm |
| Git | bất kỳ | |
| Docker + Docker Compose | Docker 24+ | chỉ cần khi triển khai VPS |
| Tên miền + HTTPS | | bắt buộc để Facebook gọi webhook và đăng nhập Facebook |

`better-sqlite3` là module native. Thường npm tải sẵn bản build; nếu báo lỗi biên dịch thì cài thêm
công cụ build: Windows → "Desktop development with C++" (Visual Studio Build Tools), Ubuntu → `sudo apt install python3 make g++`.

---

## A. Chạy trên máy cá nhân (SQLite, không cần Postgres)

### 1. Lấy mã nguồn và cài thư viện

```bash
git clone https://github.com/Sa-luy/CRM-Messenger-FB-manage.git
cd CRM-Messenger-FB-manage
npm run install:all          # cài cho apps/server và apps/web
```

### 2. Tạo file cấu hình `apps/server/.env`

```bash
cp apps/server/.env.example apps/server/.env      # Windows: copy apps\server\.env.example apps\server\.env
```

Sửa tối thiểu các giá trị sau:

| Biến | Cách lấy |
|---|---|
| `ENCRYPTION_KEY` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` — dùng để mã hoá token fanpage, **không được đổi** sau khi đã lưu dữ liệu (mất key = phải kết nối lại fanpage) |
| `JWT_SECRET` | chuỗi ngẫu nhiên dài, ví dụ `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | tài khoản quản trị được tạo ở lần chạy đầu (khi chưa có user nào). Đổi mật khẩu sau khi đăng nhập |
| `PUBLIC_URL` | địa chỉ công khai của hệ thống (máy cá nhân: `http://localhost:3000`) |

Các biến Facebook (`FB_APP_ID`, `FB_APP_SECRET`, `FB_VERIFY_TOKEN`) và CRM (`LEAD_API_*`) có thể để trống lúc đầu
và nhập sau trong web (**Quản trị → Fanpage**, phần Meta App; CRM ở **Quản trị → Cài đặt**). Danh sách đầy đủ ở mục [Biến môi trường](#biến-môi-trường).

### 3. Chạy

Mở 2 terminal ở thư mục gốc:

```bash
npm run dev:server     # API: http://localhost:3000/api  (tự tạo DB ở apps/server/data/inbox.sqlite)
npm run dev:web        # Giao diện: http://localhost:5173
```

Mở http://localhost:5173 và đăng nhập bằng `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

Muốn xem thử với dữ liệu giả (không cần Facebook), khi server đang chạy:

```bash
npm run demo           # tạo fanpage giả, 2 nhân viên lan@demo.local / minh@demo.local (mật khẩu demo123) và tin nhắn mẫu
```

### 4. Chạy bản build (giống production)

```bash
npm run build          # build web rồi server
npm start              # server phục vụ cả API và giao diện ở http://localhost:3000
```

### 5. Kiểm thử

```bash
npm test                                        # unit test (jest) của server
cd apps/server && npx jest src/modules/leads    # chạy một nhóm test
cd apps/server && npm run typecheck
```

Smoke test end-to-end (giả lập webhook có chữ ký, không cần Facebook). Cần `npm run build` trước, trong `apps/server`:

```bash
# terminal 1 — server trên DB riêng, cổng 3999 (ENCRYPTION_KEY lấy từ .env)
export ENCRYPTION_KEY=...   # PowerShell: $env:ENCRYPTION_KEY="..."
MESSAGE_SYNC=off PORT=3999 SQLITE_PATH=./data/smoke.sqlite FB_APP_SECRET=test FB_VERIFY_TOKEN=my-verify-token \
  GRAPH_BASE_URL=http://localhost:3998 node dist/main.js

# terminal 2 (cùng ENCRYPTION_KEY)
node scripts/smoke.mjs             # hộp thư + chia việc
node scripts/comments-smoke.mjs    # bình luận Facebook (dùng Graph API giả ở cổng 3998)
```

Mỗi lần chạy lại nên xoá `apps/server/data/smoke.sqlite`. Các script khác: `tiered-smoke`, `spread-smoke`, `score-smoke`, `qr-smoke`.

---

## B. Triển khai lên VPS (Docker + Postgres)

Ví dụ trên Ubuntu 22.04/24.04.

### 1. Cài Docker và lấy mã nguồn

```bash
curl -fsSL https://get.docker.com | sh
git clone https://github.com/Sa-luy/CRM-Messenger-FB-manage.git /opt/inbox
cd /opt/inbox
cp apps/server/.env.example apps/server/.env
nano apps/server/.env
```

Trong `.env` trên VPS:
- `ENCRYPTION_KEY`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` như mục A.2 (giá trị mới, mạnh).
- `PUBLIC_URL=https://<tên-miền-của-bạn>` — dùng cho đăng nhập Facebook và link ảnh/tệp.
- Không cần sửa `DB_TYPE` / `DATABASE_URL`: file compose tự đặt Postgres.
- Đặt mật khẩu Postgres riêng: tạo file `/opt/inbox/.env` (cạnh file compose) chứa `POSTGRES_PASSWORD=<mật-khẩu>`.

### 2. Chọn một trong hai cách chạy

**Cách 1 — VPS đã có Nginx/aaPanel lo HTTPS** (`docker-compose.vps.yml`, app nghe ở `127.0.0.1:3000`):

```bash
docker compose -f docker-compose.vps.yml up -d --build
```

Sau đó tạo reverse proxy tên miền → `http://127.0.0.1:3000` (aaPanel: Website → Proxy Project), bật SSL,
và **bật WebSocket** cho đường dẫn `/socket.io/`, `client_max_body_size 30m`.

**Cách 2 — VPS trống, dùng Nginx kèm theo** (`docker-compose.yml`, có sẵn container nginx ở cổng 80/443):

1. Sửa `server_name inbox.example.com` trong `deploy/nginx.conf` thành tên miền của bạn.
2. Lấy chứng chỉ (ví dụ `certbot certonly --standalone -d <tên-miền>`) rồi chép `fullchain.pem`, `privkey.pem` vào `deploy/certs/`.
3. `docker compose up -d --build`

### 3. Kiểm tra

```bash
docker compose -f docker-compose.vps.yml logs -f server     # chờ dòng "Nest application successfully started"
curl -I https://<tên-miền>/                                  # trả về 200
```

### 4. Cập nhật phiên bản mới

```bash
cd /opt/inbox && git pull
docker compose -f docker-compose.vps.yml up -d --build
```

Dữ liệu nằm trong volume Docker `pgdata` (Postgres) và `appdata` (ảnh/tệp) — không mất khi build lại.
Sao lưu DB: `docker compose -f docker-compose.vps.yml exec -T postgres pg_dump -U inbox inbox > backup.sql`.

Lưu ý: schema DB được TypeORM tự đồng bộ (`DB_SYNC=true`, mặc định). Hệ thống chưa có migration, nên giữ nguyên `true`.

---

## C. Kết nối Fanpage Facebook

### 1. Tạo Meta App

1. Vào https://developers.facebook.com → **My Apps → Create App** → loại **Business**.
2. Thêm sản phẩm **Messenger** và **Facebook Login for Business** (hoặc Facebook Login).
3. **App settings → Basic**: lấy **App ID** và **App Secret**.
4. **Facebook Login → Settings → Valid OAuth Redirect URIs**: thêm `https://<tên-miền>/api/facebook-login/callback`.

### 2. Nhập thông tin vào hệ thống

Trong web: **Quản trị → Fanpage**, phần Meta App → nhập App ID, App Secret, Verify Token (bấm "Tạo mới" hoặc tự đặt).
Trang này cũng hiện sẵn Callback URL và OAuth Redirect URI để copy.
Giá trị nhập ở đây được mã hoá và ghi đè `.env` (có thể dùng `FB_APP_ID`, `FB_APP_SECRET`, `FB_VERIFY_TOKEN` trong `.env` thay thế).

### 3. Cấu hình Webhook

Trong Meta App → **Messenger → Settings** (hoặc **Webhooks**, đối tượng **Page**):

- Callback URL: `https://<tên-miền>/api/webhooks/facebook`
- Verify Token: đúng chuỗi đã nhập ở bước 2
- Chọn field: `messages, messaging_postbacks, message_reads, message_deliveries, messaging_referrals, message_echoes, feed`
  (`feed` dùng cho bình luận bài viết / quảng cáo)

Webhook được kiểm chữ ký bằng App Secret — sai App Secret thì Facebook gửi tới sẽ bị từ chối (403).

### 4. Kết nối fanpage

**Quản trị → Fanpage → Kết nối bằng Facebook** → đăng nhập bằng tài khoản quản trị page → chọn page.
Hệ thống lấy token dài hạn, mã hoá lưu lại và tự đăng ký webhook cho page. Quyền được xin:
`pages_show_list, pages_messaging, pages_manage_metadata, pages_read_engagement, pages_read_user_content, pages_manage_engagement, business_management`.

Khi thêm tính năng cần quyền mới (ví dụ bình luận), phải **kết nối lại** page để cấp quyền.

### 5. Cho khách thật dùng

Khi app ở chế độ Development chỉ người có vai trò trong app mới nhắn được. Để chạy thật:
chuyển app sang **Live** và gửi **App Review** cho các quyền trên (và tính năng **Human Agent** nếu muốn trả lời sau 24h).

---

## D. Cấu hình sau khi chạy (trong web, tài khoản ADMIN)

1. **Đổi mật khẩu admin** (Hồ sơ).
2. **Quản trị → Nhân viên**: tạo tài khoản sale.
3. **Quản trị → Cài đặt**:
   - Cách chia khách: Module 1 (theo vòng + điểm), Module 2 (rải đều), hoặc ít việc nhất / xoay vòng.
   - Giờ làm việc, từ khoá tiêu cực, bình luận Facebook (tự nhắn riêng / trả lời / ẩn bình luận).
   - CRM: URL + API key để đẩy khách tiềm năng (hoặc `LEAD_API_URL`, `LEAD_API_KEY` trong `.env`).
     Payload mặc định ở `specs/02-design.md §7`; API khác thì sửa `buildPayload()` trong
     `apps/server/src/modules/leads/lead-push.service.ts`.
   - Telegram bot (tuỳ chọn): token bot để báo tin nhắn mới cho sale.

---

## Biến môi trường

File mẫu: `apps/server/.env.example`.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 3000 | cổng HTTP |
| `PUBLIC_URL` | http://localhost:3000 | địa chỉ công khai (OAuth redirect, link media) |
| `JWT_SECRET` | dev-secret | ký token đăng nhập — **bắt buộc đổi** |
| `ENCRYPTION_KEY` | (trống) | 32 byte base64, mã hoá token/secret — **bắt buộc** |
| `STORAGE_DIR` | ./storage | nơi lưu ảnh/tệp |
| `DB_TYPE` | sqlite | `sqlite` hoặc `postgres` |
| `SQLITE_PATH` | ./data/inbox.sqlite | file SQLite |
| `DATABASE_URL` | | chuỗi kết nối Postgres |
| `DB_SYNC` | true | tự đồng bộ schema |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | | admin tạo ở lần chạy đầu |
| `FB_APP_ID`, `FB_APP_SECRET`, `FB_VERIFY_TOKEN` | | Meta App (có thể nhập trong web: Quản trị → Fanpage) |
| `FB_GRAPH_VERSION` | v21.0 | phiên bản Graph API |
| `PRESENCE_GRACE_SECONDS` | 60 | mất kết nối bao lâu thì coi là offline |
| `REASSIGN_AFTER_SECONDS` | 120 | offline thêm bao lâu thì trả khách về hàng đợi |
| `LEAD_API_URL`, `LEAD_API_AUTH_HEADER`, `LEAD_API_KEY` | | API CRM nhận khách tiềm năng |
| `LEAD_DEDUP_DAYS` | 30 | số ngày chống trùng SĐT |
| `MESSAGE_SYNC` | (bật) | `off` để tắt đồng bộ tin nhắn định kỳ (dùng khi test) |
| `GRAPH_BASE_URL` | https://graph.facebook.com | chỉ dùng để test với Graph API giả |
| `WEB_DIST` | ../../web/dist (so với dist server) | thư mục giao diện đã build |
| `API_URL` (web, khi dev) | http://localhost:3000 | Vite proxy `/api` và `/socket.io` tới đâu |

---

## Xử lý sự cố

| Hiện tượng | Nguyên nhân thường gặp |
|---|---|
| Facebook báo "callback URL couldn't be validated" | Verify Token không khớp, hoặc tên miền chưa có HTTPS hợp lệ |
| Có tin nhắn trên Facebook nhưng không vào hệ thống | App Secret sai (log có 403), page chưa được kết nối lại sau khi đổi App, hoặc app chưa Live |
| Không thấy bình luận | thiếu field `feed` trong webhook, hoặc page chưa cấp `pages_read_user_content` / `pages_manage_engagement` (kết nối lại page) |
| Giao diện không cập nhật realtime | reverse proxy chưa bật WebSocket cho `/socket.io/` |
| Lỗi giải mã token sau khi chuyển máy | `ENCRYPTION_KEY` khác với máy cũ — dùng lại key cũ hoặc kết nối lại fanpage |
| `npm install` lỗi `better-sqlite3` | thiếu công cụ build C++ (xem mục 0) |
