# 03 — Tasks

Trạng thái: `[x]` xong · `[ ]` chưa · `[~]` một phần. Mỗi task ghi spec nó thực hiện.

## Phase 0 — Nền tảng
- [x] T0.1 Monorepo `apps/server` (NestJS 11 + TypeORM) & `apps/web` (React + Vite) — NFR-2
- [x] T0.2 Config typed từ `.env`, chuyển `sqlite|postgres` — NFR-3
- [x] T0.3 Event bus (`@nestjs/event-emitter`) + tên sự kiện tập trung `common/events.ts` — NFR-2
- [x] T0.4 Seed admin từ `ADMIN_EMAIL/ADMIN_PASSWORD` — FR-6.1

## Phase 1 — Kết nối Facebook
- [x] T1.1 `ChannelAdapter` interface + `ChannelRegistry` — FR-9.1
- [x] T1.2 Webhook verify GET + POST có kiểm chữ ký raw body — FR-1.3, FR-1.4, FR-1.5
- [x] T1.3 `FacebookAdapter.parseWebhook` → `InboundEvent` (message, echo, read, delivery, referral, postback) — FR-1.6, FR-2.9
- [x] T1.4 `GraphClient`: profile, send text, send attachment multipart, sender_action, subscribe app, verify page — FR-1.1, FR-1.2, FR-2.6
- [x] T1.5 Pages module: CRUD, mã hoá token — FR-1.1, FR-1.7, FR-1.8
- [x] T1.6 Unit test chữ ký — NFR-7

## Phase 2 — Hộp thư
- [x] T2.1 Entities Contact/Conversation/Message/Label/Note/QuickReply — §3
- [x] T2.2 `InboundService` (idempotent, upsert contact, tạo conv, ingest media) — FR-2.7
- [x] T2.3 `OutboundService` + cửa sổ 24h/HUMAN_AGENT — FR-2.6, FR-2.14
- [x] T2.4 REST hội thoại: list/filter/search/tabs, messages, thao tác — FR-2.1–2.4, FR-2.8
- [x] T2.5 Labels, quick replies, notes — FR-2.8, FR-2.10, FR-2.12
- [x] T2.6 Gợi ý trả lời rule-based — FR-2.11
- [x] T2.7 Realtime gateway + typing — FR-2.15
- [x] T2.8 Media storage + phục vụ có auth — FR-2.6, FR-2.7

## Phase 3 — Presence & Routing
- [x] T3.1 `PresenceService` (socket count, grace timer, status) — FR-3.2–3.5
- [x] T3.2 `RoutingStrategy` + `LeastLoadStrategy` + `RoundRobinStrategy` — FR-4.3, FR-4.8
- [x] T3.3 `RoutingService`: sticky, queue, drain, requeue khi offline, mutex — FR-4.1–4.5, FR-4.7
- [x] T3.4 Chuyển giao / claim thủ công — FR-4.6
- [x] T3.5 Phân quyền xem hội thoại — FR-4.9
- [x] T3.6 Unit test strategy — NFR-7

## Phase 4 — Lead
- [x] T4.1 Extractors: phone, address, need (từ khoá cấu hình) — FR-5.1–5.4, FR-5.10
- [x] T4.2 `LeadPipeline` cộng dồn + tạo lead AUTO + nhãn Qualified — FR-5.5
- [x] T4.3 Lead thủ công + dedup — FR-5.6, FR-5.7
- [x] T4.4 Outbox push worker + retry + gửi lại — FR-5.8
- [x] T4.5 Trang lead + CSV — FR-5.9
- [x] T4.6 Unit test extractors — NFR-7

## Phase 5 — Web UI
- [x] T5.1 Login, layout, socket client, trạng thái online/bận
- [x] T5.2 Inbox 3 cột: danh sách (tab, lọc, tìm), chat (media, trạng thái), composer (file, emoji, mẫu, gợi ý), panel khách + lead
- [x] T5.3 Trang Lead
- [x] T5.4 Admin: nhân viên, fanpage, nhãn, mẫu trả lời, cấu hình; dashboard
- [x] T5.5 Thông báo trình duyệt + âm thanh — FR-2.16

## Phase 6 — Triển khai
- [x] T6.1 Dockerfile + docker-compose (postgres, nginx) — NFR-6
- [x] T6.2 README: tạo Meta App, webhook, quyền, biến môi trường
- [x] T6.3 Smoke test end-to-end `apps/server/scripts/smoke.mjs` (18 kiểm tra: hàng đợi, giao việc, giới hạn tải, lead, trùng tin)
- [x] T6.4 Cấu hình App Secret / Verify Token trên trang Quản trị (mã hoá, ghi đè .env) — FR-6.3
- [x] T6.5 Nút "Kết nối bằng Facebook" (OAuth → token dài hạn → chọn nhiều fanpage) — FR-1.1

## Phase 7 — Điểm nhân viên & chia theo điểm
- [x] T7.1 Module `scoring`: entity `agent_daily_stats`, ghi online mỗi phút, đo thời gian phản hồi — FR-10.1
- [x] T7.2 Công thức điểm 7 ngày + cache + `GET /api/scoring` — FR-10.2
- [x] T7.3 `ScoreStrategy` + lựa chọn "Theo điểm" trong Cài đặt — FR-4.10
- [x] T7.4 UI: cột Điểm ở trang Nhân viên — FR-10.3
- [x] T7.5 Unit test strategy + công thức điểm — NFR-7

## Phase 8 — Khu quản trị & báo cáo
- [x] T8.1 `Conversation.closedAt/closedById` khi đánh dấu xong — FR-6.6
- [x] T8.2 `GET /api/stats/report?period=day|week|month|year` — FR-6.6
- [x] T8.3 Layout menu trái cho trang quản trị (mobile: ngăn kéo) — FR-6.5
- [x] T8.4 Trang Thống kê: thẻ, xu hướng, phân loại, nhãn, nhân viên — FR-6.6
- [x] T8.5 Tab Hiệu suất nhân viên / Khách có SĐT / Thời lượng online (lọc từ–đến ngày, nhân viên) — FR-6.7

## Phase 9 — Phân quyền nhận khách
- [x] T9.1 Cờ `autoAssign` theo người (mặc định theo vai trò), lọc trong routing, cột "Nhận khách tự động" — FR-4.11

- [x] T9.2 Vai trò Super Admin (Fanpage, Meta App, CRM, Telegram, tài khoản admin); Admin chỉ quản lý nhân viên — FR-6.12
- [x] T9.3 Trang Cài đặt cá nhân: theme (46) + chế độ tối + phông + cỡ chữ tin nhắn + lời chào/thành tích, menu ẩn/hiện/sắp xếp, âm báo/thông báo máy tính, phím gửi tin; lưu theo tài khoản (localStorage + `/me/profile/preferences`) — FR-6.13
- [x] T9.4 Ảnh đại diện nhân viên: tải lên/cắt vuông/gỡ ở Hồ sơ cá nhân, hiện ở menu, bảng nhân viên, người phụ trách, báo cáo — FR-6.14
- [x] T9.5 Chat nội bộ: kênh chung + chat 1-1, trạng thái online, realtime, lịch sử DB, badge chưa đọc trên menu, âm báo theo cài đặt — FR-6.15

## Backlog (Phase 2+)
- [x] B7 Zalo cá nhân qua QR (apps/zalo-bridge + kênh ZALO, giữ hội thoại ở sale chủ số, cảnh báo mất kết nối) — FR-9.4
- [x] B8 Telegram cá nhân của sale (GramJS, đăng nhập SĐT + mã + 2FA ở Hồ sơ, chọn nhóm nội bộ), tab Telegram riêng không vào Tất cả tin nhắn, chỉ chủ tài khoản xem (kể cả admin không), không tạo lead; Super Admin cài API ID/hash — FR-9.5
- [ ] B1 Instagram DM adapter — FR-9.1
- [ ] B2 Bình luận FB/IG (feed webhook, private reply) — FR-9.2
- [ ] B3 Bot AI tự trả lời / AI lead extractor
- [ ] B4 Redis cho multi-instance
- [ ] B5 Ghi âm voice trên trình duyệt
- [ ] B6 Audit log UI, báo cáo nâng cao
