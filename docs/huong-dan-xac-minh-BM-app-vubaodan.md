# Hướng dẫn: xác minh lại Business Manager để nộp xét duyệt app "Tập đoàn Bảo Duy" (vubaodan.com)

> Dành cho sếp, hoặc Claude của sếp đọc và hướng dẫn từng bước.
> Người thao tác phải có **toàn quyền (Full control)** trong Business Manager "Tập đoàn Bảo Duy".
> Không gửi mật khẩu, App Secret hay mã truy cập qua chat.

## 1. Tình trạng hiện tại (10/12/2026)

| Mục | Giá trị |
|---|---|
| App Meta | **Tập đoàn Bảo Duy**, App ID `2640573029702332`, dùng cho hệ thống **vubaodan.com** (webhook trỏ về vubaodan.com) |
| Business Manager (BM) đang gắn với app | **Tập đoàn Bảo Duy**, trạng thái xác minh doanh nghiệp: **Không được phê duyệt** |
| Đã làm xong trong yêu cầu xét duyệt | Cài đặt ứng dụng (link quyền riêng tư và xoá dữ liệu: `https://tapdoanbaoduy.com/privacy`, có logo), chọn đủ quyền |
| Đang bị chặn | Bước **Xác minh**: nút "Gửi lại" bị mờ. Phải có BM đã xác minh thì mới gửi xét duyệt được |

Các quyền đang xin (10): `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_show_list`, `business_management`, `pages_read_user_content`, `pages_manage_engagement`, **Human Agent**, **Business Asset User Profile Access**, `public_profile`.

App **Bao Duy group** (`1894866281232058`) của hệ thống bot.donso.net là một app khác, không bị ảnh hưởng bởi các bước dưới đây.

## 2. Cách A (nên làm): xác minh lại chính BM "Tập đoàn Bảo Duy"

Cách này không phải gỡ gì, nên vubaodan.com không bị mất kết nối.

1. Vào **business.facebook.com**. Ở góc trên bên trái, chọn đúng BM **Tập đoàn Bảo Duy**.
2. Vào **Cài đặt** (biểu tượng bánh răng), chọn **Trung tâm bảo mật** (Security Center). Ở một số giao diện, mục này tên là **Ủy quyền và xác minh**. Sau đó chọn **Xác minh doanh nghiệp**.
3. Đọc **lý do bị từ chối** Meta ghi ở đó.
4. Sửa theo lý do bị từ chối. Các lỗi hay gặp:
   - **Tên pháp lý** gõ không khớp từng chữ với Giấy chứng nhận đăng ký doanh nghiệp, kể cả "CÔNG TY CỔ PHẦN…", dấu chấm, dấu phẩy.
   - **Địa chỉ** không khớp giấy phép. Địa chỉ đã khai trước đây: 790 Ngô Quyền, Phường An Hải, Đà Nẵng. Dò lại theo giấy.
   - **Số điện thoại** không gọi hoặc nhắn được, hoặc không trùng số công khai của công ty.
   - **Website** (`https://tapdoanbaoduy.com`) không ghi tên công ty hoặc địa chỉ. Nên có tên pháp lý, địa chỉ và số điện thoại ở chân trang.
   - **Giấy tờ** mờ, thiếu trang, hoặc hết hiệu lực. Tải bản scan rõ của Giấy chứng nhận đăng ký doanh nghiệp, kèm giấy tờ có mã số thuế nếu Meta hỏi.
   - **Email xác nhận** không thuộc tên miền công ty. Nên chọn nhận mã qua email `@tapdoanbaoduy.com`, hoặc xác minh tên miền.
5. Bấm **Bắt đầu xác minh / Gửi lại**, rồi làm theo các bước. Meta thường trả kết quả trong khoảng 1–5 ngày làm việc.
6. Nếu nút gửi lại bị khoá (đã bị từ chối nhiều lần), dùng mục **Yêu cầu xem xét lại** hoặc **Liên hệ hỗ trợ** ngay trên trang Xác minh doanh nghiệp.
7. Khi BM được xác minh, quay lại **developers.facebook.com**, mở app **Tập đoàn Bảo Duy**, vào **Xét duyệt ứng dụng**, rồi mục **Xác minh**. Bước này sẽ tự chuyển sang tích xanh.

## 3. Cách B: gỡ BM khỏi app và gắn BM khác đã xác minh

Chỉ dùng khi BM "Tập đoàn Bảo Duy" không xác minh được.

**Trước khi gỡ, cần biết vubaodan.com đang kết nối trang Facebook bằng cách nào:**
- Bằng **tài khoản Facebook cá nhân** (bấm "Kết nối/Đăng nhập Facebook" trong trang quản trị vubaodan.com): gỡ xong, nếu mất kết nối thì chỉ cần đăng nhập Facebook lại.
- Bằng **người dùng hệ thống (System User)** của BM "Tập đoàn Bảo Duy": gỡ BM có thể làm vubaodan.com **ngừng nhận tin**. Phải tạo mã mới ở BM mới rồi dán vào vubaodan.com.

Các bước:
1. developers.facebook.com → app **Tập đoàn Bảo Duy** → **Xét duyệt ứng dụng** → mục **Xác minh** → bấm **Gỡ** → xác nhận.
2. Bấm **Kết nối hồ sơ doanh nghiệp** và chọn một BM **đã xác minh** mà người làm có toàn quyền.
3. Ngay sau đó, nhờ ai nhắn thử vào trang. Kiểm tra vubaodan.com còn nhận tin và còn gửi trả lời được không.

## 4. Sau khi bước Xác minh có tích xanh: làm tiếp 3 mục còn lại

1. **Cách sử dụng hợp lệ**: với mỗi quyền, mô tả bằng tiếng Anh vubaodan.com dùng quyền đó để làm gì, kèm **video quay màn hình** đúng thao tác dùng quyền đó trên vubaodan.com.
2. **Xử lý dữ liệu**: trả lời các câu hỏi về nơi lưu dữ liệu, ai được xem, cách xoá dữ liệu khi khách yêu cầu.
3. **Hướng dẫn dành cho người xét duyệt**: link đăng nhập vubaodan.com, **một tài khoản thử riêng** cho người duyệt (không dùng tài khoản thật của nhân viên), và các bước để thấy từng tính năng.

Lưu ý:
- Meta yêu cầu mỗi quyền phải có **ít nhất 1 lệnh gọi API thành công** gần đây. **Human Agent** hiện có 0 lệnh gọi. Cần gửi thử 1 tin có tag `HUMAN_AGENT` từ vubaodan.com tới một khách đã nhắn trong vòng 7 ngày. Làm trên **trang khác**, không phải trang "Tập đoàn Bảo Duy - Solar Energy": hội thoại của trang đó đang do app bot.donso.net giữ, nên gọi thử sẽ lỗi. Không đổi cài đặt "ứng dụng nhận tin chính" (handover) của trang Solar Energy.
- Đã gửi xét duyệt thì **không sửa hay huỷ được**. Mỗi lần gửi, Meta xét lại toàn bộ app. Kiểm tra kỹ trước khi bấm Gửi.
- Sau này muốn thêm quyền mới (ví dụ `pages_manage_posts` để đăng bài) thì phải nộp xét duyệt lần nữa cho quyền đó.
