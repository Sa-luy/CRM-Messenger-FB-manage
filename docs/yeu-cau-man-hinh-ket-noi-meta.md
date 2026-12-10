# Yêu cầu: làm màn hình "Kết nối Meta" trong trang quản trị

> Gửi cho Claude (hoặc lập trình viên) của hệ thống cần làm, ví dụ vubaodan.com.
> Mục tiêu: admin tự đổi Meta App, tự cấu hình webhook và tự kết nối fanpage ngay trên giao diện, không phải sửa code hay file `.env`.
> Mẫu tham khảo là màn hình đang chạy ở bot.donso.net (Quản trị → Fanpage).
> Làm theo công nghệ sẵn có của hệ thống đó. Mọi chữ trên giao diện viết bằng tiếng Việt.

## 1. Giao diện (một trang, hai khối)

### Khối "Meta App (Webhook)"

| Dòng | Thành phần | Hành vi |
|---|---|---|
| **App ID** | ô nhập + nút **Lưu** | Lưu vào cài đặt trong DB |
| **Callback URL** | chữ chỉ đọc `https://<tên miền>/api/webhooks/facebook` + nút **Copy** | Tự sinh từ địa chỉ công khai của hệ thống |
| **Verify Token** | ô nhập + **Copy**, **Tạo mới** (sinh chuỗi ngẫu nhiên 20 ký tự hex), **Lưu** | Lưu trong DB, có mã hoá |
| **App Secret** | ô mật khẩu, placeholder `Đang dùng ••••xxxx — nhập để đổi` + nút **Lưu App Secret** | Lưu **mã hoá**. API **không bao giờ** trả lại Secret, chỉ trả 4 ký tự cuối để hiện gợi ý |
| Dòng hướng dẫn nhỏ | | "App ID & App Secret lấy ở Meta App → Cài đặt ứng dụng → Thông tin cơ bản. Callback URL và Verify Token dán vào Messenger → Cài đặt → Webhooks. Để dùng nút Kết nối bằng Facebook, thêm `https://<tên miền>/api/facebook-login/callback` vào *URI chuyển hướng OAuth hợp lệ* (Đăng nhập bằng Facebook → Cài đặt)" + nút **Copy** URL đó |

### Khối "Fanpage"
- Nút **Kết nối bằng Facebook**, kèm chú thích: "Đăng nhập Facebook, tích các fanpage cần dùng, không phải copy token".
- **Nhập tay** (dự phòng): ô **Page ID**, ô **Page Access Token** và nút **Kết nối fanpage**. Ghi chú danh sách quyền cần có (xem mục 3).
- **Bảng fanpage**: ảnh đại diện, tên trang, ID trang, trạng thái (**Đang kết nối** / Đã ngắt), và hai thao tác:
  - **Đăng ký lại webhook**
  - **Ngắt**

## 2. Phía máy chủ

### Lưu cài đặt
Lưu trong bảng cài đặt của DB, không lưu trong `.env`: `fb.appId`, `fb.appSecret` (mã hoá), `fb.verifyToken` (mã hoá). Chỉ **admin cao nhất** được xem và sửa.

- `GET /api/fb-settings` → `{ appId, appSecretHint: "••••" + 4 ký tự cuối, verifyToken, webhookUrl, oauthRedirectUrl }`
- `PUT /api/fb-settings` → nhận một trong `appId` / `appSecret` / `verifyToken`. Kiểm tra: App ID chỉ gồm chữ số; Secret là chuỗi hex 32 ký tự.

### Webhook (`/api/webhooks/facebook`)
- **GET** (Meta bấm "Xác minh và lưu"): nếu `hub.mode == "subscribe"` và `hub.verify_token` trùng Verify Token đang lưu, trả về `hub.challenge` dạng text thô. Ngược lại trả 403.
- **POST**: kiểm tra header `X-Hub-Signature-256` = `sha256=` + HMAC-SHA256(**raw body**, App Secret). Phải dùng body gốc **chưa parse JSON**. Sai chữ ký thì trả 403. Đúng thì trả `200 EVENT_RECEIVED` **ngay**, rồi mới xử lý tin nhắn hoặc bình luận ở nền.
- Khi đổi App Secret trên giao diện, việc kiểm tra chữ ký dùng Secret mới **ngay lập tức**, không cần khởi động lại.

### Nút "Kết nối bằng Facebook" (OAuth)
1. `GET /api/facebook-login/url` (chỉ admin): tạo `state` ngẫu nhiên (lưu 15 phút), rồi trả về URL:
   ```
   https://www.facebook.com/dialog/oauth?client_id=<App ID>&redirect_uri=<tên miền>/api/facebook-login/callback
     &state=<state>&response_type=code&auth_type=rerequest
     &scope=pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement,pages_read_user_content,pages_manage_engagement,business_management
   ```
   Nếu chưa nhập App ID hoặc App Secret thì báo lỗi rõ ràng bằng tiếng Việt.
2. `GET /api/facebook-login/callback` (công khai):
   - Kiểm tra `state`.
   - Đổi `code` lấy user token: `GET /v21.0/oauth/access_token?client_id&client_secret&redirect_uri&code`.
   - Đổi sang **token dài hạn**: `grant_type=fb_exchange_token&fb_exchange_token=<token>`.
   - Gọi `GET /me/accounts?fields=id,name,access_token,tasks,picture&limit=100`, đi hết các trang kết quả. Token trang lấy từ user token dài hạn **không hết hạn**.
   - Gọi `GET /me/permissions` để biết người dùng đã bỏ tích quyền nào.
   - Giữ danh sách trang trong bộ nhớ máy chủ 15 phút với một khoá ngẫu nhiên, rồi chuyển hướng về `/admin/pages?fb=<khoá>`, kèm `&missing=<các quyền thiếu>` nếu có. Lỗi thì chuyển về `?fbError=<thông báo>`.
   - **Không** gửi token trang về trình duyệt.
3. Giao diện thấy `?fb=` thì gọi `GET /api/facebook-login/found/<khoá>`, hiện danh sách trang (có ô tích, trang đã kết nối thì đánh dấu). Nếu thiếu quyền thì hiện cảnh báo vàng: *"Bạn chưa cấp quyền …, bấm Kết nối lại và tích đủ"*.
4. Bấm **Kết nối** gọi `POST /api/facebook-login/connect { key, pageIds: [...] }`. Máy chủ kết nối từng trang theo mục kế tiếp.

### Kết nối một trang (dùng chung cho OAuth và nhập tay)
1. `GET /v21.0/<pageId>?fields=id,name,picture` bằng token trang, để kiểm tra token hợp lệ.
2. **Đăng ký webhook cho trang**:
   `POST /v21.0/<pageId>/subscribed_apps?subscribed_fields=messages,messaging_postbacks,message_reads,message_deliveries,messaging_referrals,message_echoes,feed`
   (`feed` dùng cho bình luận.)
3. Lưu trang: ID, tên, ảnh, **token mã hoá**, `isActive = true`. Nếu trang đã có thì cập nhật, không tạo trùng.
4. Ghi nhật ký thao tác (ai kết nối, lúc nào). **Không** ghi token vào log.
5. Lỗi nào cũng trả thông báo tiếng Việt kèm lời Facebook trả về, ví dụ "Không đăng ký được webhook cho page: …".

**Đăng ký lại webhook**: chạy lại bước 2 bằng token đã lưu.
**Ngắt**: đặt `isActive = false`. Không xoá lịch sử hội thoại.

## 3. Quyền cần có
`pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`, `business_management`.
Muốn trả lời khách sau 24 giờ thì thêm tính năng **Human Agent**. Muốn lấy ảnh đại diện khách thì thêm **Business Asset User Profile Access**.

## 4. Bảo mật (bắt buộc)
- Mã hoá App Secret, Verify Token và token trang khi lưu (ví dụ AES-256-GCM, khoá để trong biến môi trường).
- Không trả Secret hay token ra API, không in ra log, không gửi về trình duyệt.
- Chỉ admin cao nhất được vào màn hình này.

## 5. Kiểm tra sau khi làm xong
1. Nhập App ID, App Secret và Verify Token, bấm Lưu. Tải lại trang, Secret phải chỉ hiện `••••xxxx`.
2. Trong Meta App → Messenger → Webhooks: dán Callback URL và Verify Token, bấm **Xác minh và lưu**. Meta phải báo thành công.
3. Thêm OAuth redirect URL vào Meta App. Bấm **Kết nối bằng Facebook**, tích một trang. Trang phải hiện trong bảng với trạng thái **Đang kết nối**.
4. Nhắn thử vào trang: tin phải vào hệ thống trong vài giây. Bình luận thử dưới một bài viết: bình luận cũng phải vào.
5. Đổi App Secret sang giá trị sai: webhook mới phải bị từ chối (403). Đổi lại đúng: nhận tin bình thường.
6. Khi đổi sang một Meta App khác, chỉ cần nhập App ID và Secret mới, cập nhật webhook bên Meta, rồi bấm **Kết nối bằng Facebook** lại. Không phải sửa code.
