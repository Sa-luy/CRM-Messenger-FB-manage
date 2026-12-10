/**
 * spec: FR-9.3 — step-by-step guide to (re)do the whole TikTok setup, kept next to the TikTok settings so the admin
 * can follow it again later without help. Facts from TikTok's own docs / help center (Dec 2026).
 */
export default function TikTokGuide({ redirectUri }: { redirectUri: string }) {
  return (
    <details className="guide">
      <summary>📖 Hướng dẫn từng bước kết nối TikTok (bấm để mở)</summary>

      <h5>Phần A — App TikTok cho nhà phát triển (chỉ làm 1 lần)</h5>
      <ol>
        <li>Vào <a href="https://business-api.tiktok.com/portal/apps" target="_blank" rel="noreferrer">business-api.tiktok.com → My Apps</a>, đăng nhập tài khoản developer của công ty.</li>
        <li>App đang dùng: <b>Bao Duy Inbox</b> (App ID <code>7717237937099767826</code>). Cột <i>Verification Status</i> phải là <b>Approved</b>. Nếu làm app mới: <b>Create App</b>, khai báo đúng như dưới rồi gửi duyệt.</li>
        <li>Bấm <b>Edit</b> app → mục <b>Scope of permission</b> phải có nhóm <b>TikTok Accounts</b>: <i>Account user, Get account media, Account comment, Auth code management</i>.</li>
        <li>Mục <b>TikTok account holder redirect URL</b> phải có đúng địa chỉ: <code>{redirectUri}</code> (TikTok yêu cầu bắt đầu bằng <code>https://</code>, không có <code>?</code> hay <code>#</code>).</li>
        <li>App phải có <b>App logo</b> (JPG/PNG ≤ 512×512) — thiếu logo thì khi bấm "Kết nối TikTok" sẽ gặp trang lỗi.</li>
        <li>Trong <b>Basic Information</b> copy 3 thứ: <b>App ID</b>, <b>Secret</b>, <b>TikTok account holder authorization URL</b>.</li>
      </ol>

      <h5>Phần B — Nhập thông tin vào trang này</h5>
      <ol>
        <li>Dán <b>App ID</b> → <b>Lưu</b>.</li>
        <li>Dán <b>Secret</b> → <b>Lưu Secret</b> (Secret được mã hoá, không hiện lại; không gửi Secret qua chat / Zalo).</li>
        <li>Dán <b>Authorization URL</b> → <b>Lưu</b>. Dòng "Redirect URL đang dùng" phải trùng với redirect URL khai báo ở Phần A.</li>
      </ol>

      <h5>Phần C — Kết nối tài khoản TikTok</h5>
      <ol>
        <li>Bấm <b>Kết nối TikTok</b> → đăng nhập <b>tài khoản TikTok doanh nghiệp</b> của công ty (không phải tài khoản cá nhân) → <b>Cho phép</b>.</li>
        <li>Quay về trang này, bảng phía trên có dòng mới nhãn <b>TikTok</b>.</li>
        <li>Khoảng 2 phút sau, bình luận video (7 ngày gần nhất lần đầu) hiện ở hộp thư → tab <b>Bình luận trên TikTok</b>, chia cho sale như bình luận Facebook. Sale trả lời công khai / ẩn bình luận ngay trong hộp thư.</li>
        <li>Tự trả lời / tự ẩn bình luận TikTok dùng chung công tắc <b>Cài đặt → Bình luận</b> với Facebook.</li>
        <li>Quyền tự gia hạn mỗi ngày; sau <b>1 năm</b> (hoặc nếu chủ tài khoản gỡ quyền trong app TikTok) phải bấm <b>Kết nối TikTok</b> lại.</li>
      </ol>

      <h5>Phần D — Xin quyền tin nhắn riêng TikTok (Business Messaging API)</h5>
      <p className="muted small">Cần để nhận / trả lời tin nhắn TikTok và nhắn riêng từ bình luận. Đã gửi lần đầu ngày 10/12/2026 — chỉ gửi lại nếu bị từ chối.</p>
      <ol>
        <li>Mở form <a href="https://bytedance.sg.larkoffice.com/share/base/form/shrlg7vFArGhg9V20neYCEwIKrb" target="_blank" rel="noreferrer">Data Security and Privacy Review Intake Form</a> (link nằm trong tài liệu TikTok "Access to Business Messaging API").</li>
        <li>Điền:
          <ul>
            <li><b>1 Developer Company:</b> Bao Duy Group</li>
            <li><b>2 Company Legal Entity Name:</b> tên pháp lý tiếng Anh, đúng từng chữ như giấy phép kinh doanh (BAO DUY GROUP JOINT STOCK COMPANY)</li>
            <li><b>3 Headquarters Location:</b> Da Nang, Vietnam</li>
            <li><b>4 Website URL:</b> https://tapdoanbaoduy.com</li>
            <li><b>5 Contact Person's Name:</b> họ tên thật (không dấu) người sẽ trả lời TikTok</li>
            <li><b>6 Contact Person's Email:</b> email <u>cá nhân</u> đuôi @tapdoanbaoduy.com của người đó (không dùng email chung, không Gmail)</li>
            <li><b>7 TikTok Representative's Email:</b> để trống</li>
            <li><b>8 Loại đơn:</b> "This is my first time applying…" (bị từ chối trước đó thì chọn "My previous application can't be proceed…")</li>
            <li><b>9 Developer App ID:</b> 7717237937099767826</li>
            <li><b>10 Regions:</b> chỉ <b>APAC</b> — <u>không</u> chọn United States (phải qua thêm vòng xét của Mỹ, rất lâu)</li>
          </ul>
        </li>
        <li>Bấm <b>Submit</b> — chỉ <b>một lần</b>.</li>
        <li>Trong ~10 ngày làm việc, người ở câu 6 nhận email <i>"TikTok/ByteDance Third-Party Due Diligence Questionnaire"</i> (xem cả Spam). Trả lời đầy đủ, nhanh; có thể đính kèm chính sách quyền riêng tư <code>https://tapdoanbaoduy.com/privacy</code>. Kết quả chỉ báo qua email.</li>
      </ol>

      <h5>Phần E — Xác minh doanh nghiệp cho tài khoản TikTok (Verified Business Account)</h5>
      <p className="muted small">Cần cho tính năng nhắn riêng từ bình luận (Comment-to-Message). Kiểm tra trước: app TikTok → Hồ sơ → ☰ → <b>Bộ công cụ dành cho doanh nghiệp</b> (Business Suite); dưới tên tài khoản có dòng <b>"Tài khoản doanh nghiệp đã xác minh"</b> thì bỏ qua phần này. Tài khoản <b>Bảo Duy Group - Solar Energy</b> đã xác minh (kiểm tra 10/12/2026). Lối tắt: cũng trong màn hình đó, mục Công cụ → <b>Xác minh doanh nghiệp</b>.</p>
      <ol>
        <li>Chuẩn bị: ảnh chụp rõ <b>giấy phép kinh doanh</b>; điện thoại nhận được SMS; người làm trên 18 tuổi.</li>
        <li>App TikTok (tài khoản doanh nghiệp) → <b>Hồ sơ</b> → <b>☰</b> → <b>Cài đặt và quyền riêng tư</b> (Settings and privacy).</li>
        <li><b>Tài khoản</b> (Account) → <b>Xác minh doanh nghiệp</b> (Business verification) → đồng ý điều khoản → <b>Bắt đầu</b> (Get started).</li>
        <li>Chọn quốc gia <b>Việt Nam</b>; điền thêm điện thoại, website, ngành nghề (không bắt buộc) → <b>Tiếp</b>.</li>
        <li>Tải giấy phép kinh doanh; gõ <b>Tên pháp lý</b> và <b>Mã số doanh nghiệp</b> đúng y như trên giấy → <b>Tiếp</b>.</li>
        <li>Chọn xác minh bằng <b>SMS</b> hoặc <b>gọi thoại</b> → nhập mã → <b>Gửi</b> (Submit).</li>
        <li>Duyệt trong 1–5 ngày làm việc; kết quả báo trong app + email của tài khoản TikTok. Xem tiến độ tại chính trang Xác minh doanh nghiệp.</li>
      </ol>

      <h5>Phần F — Cài đặt tin nhắn trên tài khoản TikTok</h5>
      <ol>
        <li>App TikTok → <b>Hồ sơ</b> → <b>☰</b> → <b>Cài đặt và quyền riêng tư</b> → <b>Quyền riêng tư</b> (Privacy) → <b>Tin nhắn trực tiếp</b> (Direct messages) → <b>Cài đặt quyền</b> (dòng đầu tiên).</li>
        <li><b>Kết nối tiềm năng</b> (Potential connections) và <b>Những người khác trên TikTok</b> (Others on TikTok): chọn <b>Yêu cầu</b> (Requests), hoặc <b>Hộp thư</b> (Inbox) nếu đó là lựa chọn duy nhất được bật — tài khoản doanh nghiệp đã xác minh thường bị khoá "Yêu cầu" và để sẵn "Hộp thư", như vậy là được (Bảo Duy Group - Solar Energy đang là "Hộp thư", 10/12/2026).</li>
        <li>Tuyệt đối <b>không</b> chọn <b>Không nhận</b> (Don't receive) — khi đó khách lạ không nhắn được và không dùng được nhắn riêng từ bình luận.</li>
      </ol>

      <h5>Phần G — Sau khi TikTok duyệt quyền tin nhắn</h5>
      <ol>
        <li>Báo cho người phụ trách hệ thống để bật hộp thư tin nhắn TikTok và Comment-to-Message.</li>
        <li>Bấm <b>Kết nối TikTok</b> lại một lần để tài khoản cấp thêm quyền tin nhắn.</li>
        <li>Giới hạn của TikTok: chỉ nhắn riêng với bình luận gốc mà TikTok đánh giá là "muốn mua / hỏi thông tin", trong <b>48 giờ</b> sau khi khách bình luận; tối đa 10 tin trong 48 giờ sau mỗi tin của khách.</li>
      </ol>

      <h5>Khi có lỗi</h5>
      <ul>
        <li><b>Bấm Kết nối TikTok bị trang lỗi</b>: app thiếu logo, hoặc redirect URL ở Phần A không trùng dòng "Redirect URL đang dùng".</li>
        <li><b>Quay về báo "Phiên kết nối hết hạn"</b>: làm lại trong vòng 15 phút sau khi bấm nút; mã của TikTok chỉ sống 10 phút.</li>
        <li><b>Không thấy bình luận</b>: chờ 2–3 phút; tài khoản phải còn ở bảng trên với trạng thái "Đang kết nối"; bình luận cũ hơn 7 ngày không được lấy về.</li>
        <li><b>Báo "Quyền truy cập TikTok … đã hết hạn"</b>: bấm Kết nối TikTok lại.</li>
      </ul>
    </details>
  );
}
