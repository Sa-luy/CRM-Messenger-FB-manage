# AGENTS.md: hướng dẫn cho trợ lý AI (Antigravity, Cursor, Codex…)

Trước khi làm bất cứ việc gì, đọc theo thứ tự:

1. [`docs/CHUYEN-GIAO.md`](docs/CHUYEN-GIAO.md): trạng thái dự án, production, các app Meta/TikTok, việc đang chờ.
2. [`CLAUDE.md`](CLAUDE.md): kiến trúc, lệnh build/test/deploy, quy tắc kỹ thuật. Áp dụng cho mọi trợ lý, không riêng Claude.
3. `specs/01-requirements.md`, `specs/02-design.md`, `specs/03-tasks.md`: đổi hành vi thì sửa spec cùng lúc, code ghi `// spec: FR-x.y`.

Quy tắc ngắn:

- Trả lời chủ dự án bằng **tiếng Việt**.
- Tác dụng phụ giữa các module đi qua event bus (`apps/server/src/common/events.ts` + `@OnEvent`).
- Không có migration, TypeORM `synchronize` bật cả trên production: cột mới phải nullable hoặc có default.
- `npm run build` và `npm test` phải chạy xong không lỗi trước khi deploy.
- **Chỉ commit / deploy / tắt-bật server khi chủ dự án đồng ý rõ ràng.**
- Không in, ghi hay commit bí mật: App Secret, token, mật khẩu, `ENCRYPTION_KEY`.
