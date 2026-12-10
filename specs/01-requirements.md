# 01 — Requirements: Fanpage Inbox Bot

> Spec-driven development: tài liệu này là **nguồn sự thật** cho hành vi hệ thống.
> Mọi thay đổi tính năng phải sửa spec trước (requirements → design → tasks), rồi mới sửa code.
> Mỗi yêu cầu có mã (`FR-x.y`) để truy vết sang `02-design.md`, `03-tasks.md` và code (comment `// spec: FR-x.y`).

## 1. Bối cảnh

Doanh nghiệp bán pin lưu trữ / điện mặt trời chạy quảng cáo Click-to-Messenger trên Facebook.
Hiện tại nhân viên dùng Hộp thư Meta Business Suite: không chia việc tự động, không biết ai đang rảnh,
phải tự nhặt SĐT/địa chỉ để nhập vào hệ thống nội bộ.

Mục tiêu: một **hộp thư riêng** chạy trên VPS, nhận tin nhắn từ fanpage, **tự chia cho nhân viên đang online & rảnh**,
nhân viên chat như trên Meta (văn bản + ảnh/video/âm thanh/file), và **tự động phát hiện khách hàng tiềm năng**
(SĐT + địa chỉ + nhu cầu) để đẩy sang API nội bộ.

## 2. Vai trò

| Vai trò | Mô tả |
|---|---|
| **Super Admin** | Toàn quyền hệ thống: mọi quyền của Admin + kết nối/ngắt fanpage, Meta App (App ID/Secret, Verify Token), CRM & Google Sheet, Telegram bot, cấp/sửa tài khoản Admin & Super Admin (FR-6.12) |
| **Admin** | Vận hành hằng ngày: quản lý tài khoản **nhân viên**, cấu hình chia việc, nhãn, câu trả lời mẫu, chấm điểm, thống kê, xem toàn bộ hội thoại & lead |
| **Agent (nhân viên)** | Đăng nhập, bật trạng thái online/bận, nhận & chat hội thoại được giao, tạo lead thủ công |
| **Customer** | Người nhắn tin vào fanpage (không đăng nhập hệ thống) |
| **Internal Lead API** | Hệ thống nội bộ (cổng mở) nhận khách hàng tiềm năng |

## 3. Yêu cầu chức năng

Định dạng: *Khi/Nếu `<điều kiện>`, hệ thống phải `<hành vi>`* (EARS).

### FR-1 Kết nối Fanpage Facebook
- **FR-1.1** Admin phải có thể thêm một fanpage bằng `Page ID` + `Page Access Token` (long-lived), hệ thống kiểm tra token bằng Graph API (`GET /{page-id}?fields=name,picture`) trước khi lưu.
  - Nút "Kết nối bằng Facebook" xin đủ quyền (tin nhắn, cài đặt Trang, đọc/quản lý bình luận, Business Manager) với `auth_type=rerequest` để Facebook hỏi lại quyền từng bị bỏ tích; sau khi đăng nhập hệ thống đọc `me/permissions` và cảnh báo danh sách quyền còn thiếu.
- **FR-1.2** Khi thêm fanpage, hệ thống phải đăng ký app vào page (`POST /{page-id}/subscribed_apps`, fields `messages, messaging_postbacks, message_reads, message_deliveries, messaging_referrals, message_echoes, feed`).
- **FR-1.3** Hệ thống phải cung cấp webhook `GET /webhooks/facebook` để Meta xác minh (`hub.mode`, `hub.verify_token`, `hub.challenge`).
- **FR-1.4** Với mọi `POST /webhooks/facebook`, hệ thống phải xác thực chữ ký `X-Hub-Signature-256` bằng App Secret; sai chữ ký → trả 403 và không xử lý.
- **FR-1.5** Webhook phải trả `200` trong < 2 giây; xử lý sự kiện chạy bất đồng bộ.
- **FR-1.6** Hệ thống phải bỏ qua sự kiện trùng lặp (cùng `mid`) — idempotent.
- **FR-1.7** Đồng bộ định kỳ: mỗi phút đọc lại các hội thoại mới cập nhật của từng trang qua Graph API (Conversations) và nạp các tin chưa có (lỡ webhook, tin AI Meta/Business Suite trả lời) qua cùng luồng inbound, chống trùng theo `mid`. Admin có nút "Đồng bộ ngay".
- **FR-1.8** **Bình luận Facebook** (webhook `feed`, xử lý ngay khi có bình luận; cứ 2 phút đọc lại bình luận của các bài mới / bài quảng cáo gần đây để bắt bình luận bị lỡ). Mỗi người bình luận × bài viết = 1 hội thoại loại COMMENT, **được chia cho sale như tin nhắn** (cùng cách chia, hàng đợi; sale chỉ thấy bình luận được giao cho mình; admin chuyển được cho sale khác ngay trong khung bài viết) — kể cả khi tắt tự động xử lý, không bình luận nào nằm không người phụ trách, kèm bài viết (chữ, ảnh, link, là quảng cáo hay không). Tự động (Cài đặt → Bình luận Facebook, chỉ với bình luận mới trong `maxAgeMinutes`): nhắn riêng vào Messenger (1 lần / người / bài; Meta: 1 lần / bình luận, trong 7 ngày) → hội thoại Messenger của khách được nối với bình luận gốc và bài viết / quảng cáo (ghi chú trong chat, nhãn "Trả lời quảng cáo" nếu là quảng cáo) và **giao luôn cho sale đang giữ bình luận** (không chia lần hai; bình luận chưa có sale → vào hàng đợi rồi chia; khách đã có sale phụ trách tin nhắn → mở lại cho sale đó); trả lời công khai (1 lần / người / bài); ẩn bình luận có SĐT hoặc từ khoá tiêu cực. Thủ công: Ẩn / Hiện lại, Nhắn riêng, ô soạn tin trả lời công khai dưới bình luận mới nhất. SĐT trong bình luận được ghi nhận khách tiềm năng. Cần quyền `pages_read_user_content`, `pages_manage_engagement`.
  - **Xem theo bài viết** (tab *Bình luận trên Facebook*, giống Meta Business Suite): danh sách mỗi bài 1 dòng (ảnh, dòng đầu bài, người/nội dung mới nhất, số người bình luận, số người chờ trả lời, chấm chưa đọc; lọc Chưa đọc / Chưa trả lời / Bài quảng cáo; tìm theo chữ bài, tên khách, nội dung, không dấu). Mở bài: ảnh + nội dung bài, số cảm xúc / bình luận / ngày đăng (Graph, có thể trống), bình luận mới nhất trước, trả lời của trang lồng dưới bình luận gốc (2 cấp như Facebook; bình luận mới có viền "Mới"). Mỗi bình luận: Trả lời (công khai, đúng bình luận đó), Nhắn riêng / Xem chat, Ẩn / Hiện lại. Ô dưới cùng: bình luận mới dưới tên Trang. Mở bài = đã đọc mọi bình luận của bài. Trả lời lưu `parentExternalId`; bình luận cấp 1 của trang nằm trong 1 hội thoại COMMENT ARCHIVED có contact là chính trang (`p:<pageId>`), không hiện trong danh sách.
- **FR-1.7** Hỗ trợ nhiều fanpage; mỗi hội thoại thuộc đúng 1 page.
- **FR-1.8** Token page được lưu mã hoá (AES-256-GCM) trong DB.

### FR-2 Hộp thư (tương đương Hộp thư Meta)
- **FR-2.1** Danh sách hội thoại: avatar, tên khách, đoạn trích tin cuối (“Bạn: …” nếu là tin của page), thời gian, nhãn, chấm chưa đọc, sắp xếp theo tin mới nhất.
  - *Chưa đọc* = nhân viên phụ trách chưa xem: mở hội thoại chỉ đánh dấu đã đọc khi người mở là người phụ trách (hội thoại bình luận: ai mở cũng tính). Admin/nhân viên khác xem, hoặc page trả lời từ Meta, không làm mất chưa đọc; hội thoại được giao (tự động / chuyển) cho sale mới luôn thành chưa đọc với sale đó, kể cả khi trước đó đã có người đọc; nút phong bì vẫn đánh dấu tay được.
- **FR-2.2** Tab kênh: *Tất cả tin nhắn* (chỉ tin nhắn riêng của mọi kênh, không gồm bình luận — bình luận nằm ở tab bình luận), *Messenger*, *Zalo* (Zalo cá nhân: số công ty và số riêng của sale, FR-9.4; mỗi dòng có nhãn tên số Zalo khách nhắn tới), *TikTok*, *Bình luận Facebook*, *Bình luận TikTok*, *Telegram* (FR-9.5 — tin Telegram không phải khách hàng nên **không** nằm trong *Tất cả tin nhắn* và không tính vào badge của tab đó; badge menu *Hộp thư* = Tất cả + Telegram) — mỗi tab hiển thị số chưa đọc. Doanh nghiệp không dùng Instagram nên ẩn các tab Instagram (kênh vẫn còn trong code). Tab TikTok báo "Chưa kết nối TikTok" cho tới khi nối tài khoản TikTok doanh nghiệp (FR-9.3). (Phase 1 triển khai Messenger; các kênh khác dùng chung giao diện, xem FR-9.)
  - Nhãn trong danh sách hội thoại gọn, chữ nhỏ: không hiện "Chờ giao"; người phụ trách hiện **Tên** (không họ); "Khách mới" → **New**, "Trả lời quảng cáo" → **QC** (chip quảng cáo cũng là QC, tên QC ở tooltip), "Đủ thông tin" → **Đủ TT**; hội thoại bình luận → **cmt** / **cmt QC**, DM mở từ bình luận → **từ cmt**.
  - Bình luận đã được nhắn riêng (đã chuyển thành tin nhắn Messenger) không còn hiện trong hộp thư (tab Tất cả / Messenger, không tính vào số chưa đọc) — xử lý ở cuộc trò chuyện Messenger; vẫn xem được trong tab Bình luận (theo bài viết).
  - Tin nhắn riêng tự động bị Meta từ chối vì lý do tạm thời (#10: ứng dụng khác như Meta AI đang giữ đoạn chat Messenger của khách; Meta quá tải / giới hạn) thì tự gửi lại sau 2, 5, 15, 30, 60, 120, 240 phút (gửi vào bình luận mới nhất còn nhắn riêng được, trong 7 ngày); gửi được thì nối với cuộc Messenger như bình thường. Ghi chú hệ thống chỉ khi lỗi lần đầu và khi bỏ cuộc. Meta báo #10900 (ứng dụng khác như Meta AI / Business Suite đã nhắn riêng) → coi như đã nhắn riêng, bình luận rời hộp thư như trên.
- **FR-2.3** Bộ lọc: *Chưa đọc*, *Ưu tiên (gắn sao)*, *Tin trả lời quảng cáo*, *Của tôi*, *Chưa giao*, *Đã xong*, theo nhãn, theo nhân viên (admin).
  - Tìm không phân biệt hoa/thường và dấu tiếng Việt ("vu" ra "Vũ", "gia" ra "giá") trên tên khách, SĐT và nội dung tin; tìm bằng số thì bỏ qua dấu chấm/cách/+84 ("0968 664 747" ra "0968.664.747"). Nhân viên chỉ tìm thấy hội thoại mình được xem.
  - Khi đang tìm, danh sách kết quả đứng yên: hội thoại đã hiện được cập nhật tại chỗ (không nhảy thứ tự), hội thoại mới có tin không được chèn vào. Khi không tìm, hội thoại mới chỉ được chèn nếu thuộc tab / bộ lọc / nhãn / nhân viên đang xem.
- **FR-2.4** Tìm kiếm theo tên khách, SĐT, nội dung tin nhắn.
- **FR-2.5** Khung chat: hiển thị tin theo thời gian, phân biệt khách / nhân viên / bot / sự kiện hệ thống (vd “Đã giao cho Lan”), trạng thái đã gửi / đã nhận / đã xem.
- **FR-2.6** Gửi & nhận: văn bản, emoji, ảnh, video, âm thanh (voice), file; xem ảnh phóng to, phát video/audio ngay trong khung chat, tải file.
- **FR-2.7** Media nhận từ Facebook phải được **tải về lưu trữ của hệ thống** (URL CDN của Meta hết hạn).
- **FR-2.8** Thao tác hội thoại: gắn sao (ưu tiên), đánh dấu chưa đọc, đánh dấu xong / mở lại, lưu trữ (ẩn), đánh dấu spam, chuyển giao cho nhân viên khác, gắn/bỏ nhãn.
- **FR-2.9** Banner quảng cáo: nếu hội thoại bắt đầu từ quảng cáo (`referral.source = ADS`), hiển thị `ad_id`, tiêu đề quảng cáo và gắn nhãn `ad_reply`.
- **FR-2.9b** Tin từ quảng cáo (Click-to-Messenger: `message.referral`/`postback.referral`/`messaging_referrals`, `source=ADS`): lưu ad_id, tiêu đề, ảnh (sao về kho media), bài viết; hiện khung "Đoạn chat này chứa tin trả lời quảng cáo của bạn" (ảnh, tên quảng cáo, nút Xem quảng cáo → bài viết hoặc Ads Manager), nhãn quảng cáo trong danh sách hội thoại, và ghi chú hệ thống trong chat mỗi khi khách đến từ một quảng cáo mới. Thiếu tiêu đề thì thử lấy tên quảng cáo qua Graph (cần quyền ads_read). Nhãn `ad_id.…` của Meta Business Suite không đọc được qua API.
- **FR-2.17** **Khách có thái độ tiêu cực**: danh sách từ khoá trong Cài đặt (`chat.negativeKeywords`, không dấu, so khớp nguyên cụm). Tin khách có từ khoá → 1 dòng cảnh báo nền đỏ nhạt ngay trên ô nhập tin (dưới tin gợi ý), liệt kê các từ khoá dồn lại, luôn hiển thị (không có nút "Đã xem"); danh sách hội thoại có nhãn "⚠️ Tiêu cực".
- **FR-2.10** Câu trả lời mẫu (saved replies) có phím tắt `/`; admin quản lý danh sách.
- **FR-2.10b** Tin nhắn mẫu có 2 loại: **mẫu chung** (cả đội dùng; chỉ admin thêm/sửa/xoá) và **mẫu của tôi** (mỗi người tự thêm/sửa/xoá, chỉ mình thấy). Trang "Tin nhắn mẫu" cho mọi người; trong ô chat gõ /phím tắt, mẫu của mình ưu tiên khi trùng.
- **FR-2.11** Gợi ý trả lời: hiển thị 1 gợi ý dựa trên quy tắc (vd khách hỏi giá mà chưa có SĐT → gợi ý xin SĐT/Zalo). Bấm để chèn.
- **FR-2.12** Ghi chú nội bộ trên hội thoại (khách không thấy).
- **FR-2.13** Panel khách hàng: avatar, tên, page, thời gian bắt đầu, nhân viên phụ trách, nhãn, lead hiện có, ghi chú.
  - Tên khách lấy từ User Profile API (cần tính năng *Business Asset User Profile Access*, quyền nâng cao sau App Review); khi bị từ chối, lấy tên từ danh sách hội thoại của page (`{page}/conversations?user_id=…&fields=participants`, chỉ cần `pages_messaging`) — không có ảnh. Khách lưu khi chưa có tên được tra lại một lần. Bổ sung tên cho khách cũ: `scripts/backfill-names.cjs`.
- **FR-2.14** Cửa sổ 24h: nếu tin cuối của khách > 24h, gửi kèm tag `HUMAN_AGENT` (≤ 7 ngày) khi được bật trong cấu hình; quá 7 ngày → chặn gửi và báo lý do; ô soạn tin khoá sẵn với lời nhắc chờ khách nhắn lại (kèm SĐT khách nếu có) thay vì để sale gõ rồi gửi lỗi.
- **FR-2.15** Cập nhật thời gian thực (WebSocket): tin mới, giao việc, trạng thái đọc, đang gõ (typing của nhân viên gửi sang Facebook `typing_on`).
- **FR-2.18** **Xoá dữ liệu khách** theo yêu cầu của khách (chính sách quyền riêng tư §5, quy định xoá dữ liệu của Meta): admin bấm "Xoá toàn bộ dữ liệu khách này" ở panel khách hàng, xác nhận → xoá vĩnh viễn liên hệ, mọi hội thoại của khách và hội thoại bình luận / Messenger nối với nhau, tin nhắn + ảnh/tệp đã lưu, ghi chú, nhãn, trích xuất và khách tiềm năng, cảnh báo; hội thoại biến mất khỏi mọi hộp thư đang mở. Khách tiềm năng đã gửi CRM / Google Sheet được báo lại để xoá tay ở đó. Nhật ký chỉ ghi số lượng.
- **FR-2.16** Thông báo trình duyệt + âm thanh khi nhân viên được giao hội thoại mới hoặc có tin mới.

### FR-3 Nhân viên & trạng thái
- **FR-3.1** Đăng nhập bằng email/mật khẩu (bcrypt), phiên bằng JWT.
- **FR-3.2** Trạng thái: `ONLINE` (sẵn sàng), `BUSY` (đang online nhưng không nhận thêm), `AWAY`, `OFFLINE`.
- **FR-3.3** Agent được tính là *online* khi có ≥ 1 kết nối WebSocket đang sống **và** trạng thái chọn là `ONLINE`. Mất hết kết nối quá `PRESENCE_GRACE_SECONDS` (mặc định 60s) → `OFFLINE`.
- **FR-3.4** Mỗi agent có `maxConcurrent` (mặc định 5) — số hội thoại *đang mở* tối đa.
- **FR-3.5** Agent “không bận” ⇔ `status = ONLINE` **và** `openConversations < maxConcurrent`.

### FR-4 Chia hội thoại tự động (Routing)
- **FR-4.1** Khi có tin nhắn khách thuộc hội thoại *chưa giao* hoặc *đã xong*, hệ thống phải chọn 1 agent rảnh và giao.
  - Cuộc trò chuyện **mở đầu bằng tin của page** (lời chào tự động, Meta AI, Business Suite, hoặc tin cũ kéo về khi mới kết nối page) không có khách đang chờ: tạo ở trạng thái DONE, không vào hàng đợi, không chia; tin đầu tiên của khách mới đưa nó vào chia như thường. Tự động giao chỉ đánh dấu *chờ sale trả lời* (`salePending`) khi khách đã nhắn mà chưa sale nào trả lời.
- **FR-4.2** Ưu tiên giữ khách quen (*sticky*): nếu agent đã phụ trách khách này còn rảnh → giao lại cho người đó.
- **FR-4.3** Nếu không sticky: chọn agent rảnh có **ít hội thoại mở nhất**; hoà → người được giao **lâu nhất** trước đó (công bằng).
- **FR-4.4** Không có ai rảnh → hội thoại vào **hàng đợi** (FIFO theo thời gian tin đầu). Khi có agent rảnh (online, đổi trạng thái, đóng hội thoại), hệ thống phải lấy hội thoại đầu hàng đợi giao ngay.
- **FR-4.5** Agent chuyển `OFFLINE` / `AWAY`: các hội thoại đang mở của họ **có tin khách chưa trả lời** được trả về hàng đợi sau `REASSIGN_AFTER_SECONDS` (mặc định 120s); hội thoại không có tin chờ thì giữ nguyên.
- **FR-4.6** Chỉ **admin / super admin** chuyển giao thủ công (nhận/giao bất kỳ hội thoại); nhân viên **không chuyển** khách cho người khác (không có ô chỉ định, kể cả hội thoại bình luận). Nhân viên **không tự nhận** khách đang chờ giao (không có nút nhận, không trả lời được hội thoại chưa giao) — chỉ hệ thống chia hoặc admin giao.
- **FR-4.7** Mọi lần giao được ghi sự kiện hệ thống vào hội thoại và audit log.
- **FR-4.8** Thuật toán chia việc là **strategy có thể thay thế** (least-load mặc định; round-robin, theo kỹ năng/page để mở rộng).
- **FR-4.9** Agent chỉ thấy hội thoại được giao cho mình + hàng đợi (nếu cấu hình `AGENT_CAN_SEE_QUEUE`); admin thấy tất cả.

- **FR-4.10** Chiến lược **Theo điểm** (`score`): trong các agent rảnh (online, `ONLINE`, chưa đủ `maxConcurrent`), ưu tiên agent có **điểm hệ thống** cao nhất; người đó nhận đến khi đủ `maxConcurrent` thì mới chia cho người điểm kế tiếp. Hoà điểm → ít việc hơn → lâu chưa được giao hơn. Sticky (FR-4.2) vẫn được ưu tiên trước.

- **FR-4.11** Mỗi tài khoản có cờ **Nhận khách tự động** (mặc định: Nhân viên = có, Admin = không). Chỉ người có cờ này mới được hệ thống tự chia/giữ khách quen; Admin vẫn xem mọi hội thoại và có thể tự nhận hoặc chuyển giao thủ công.
- **FR-4.12** Chiến lược **Theo vòng** (`tiered`, mặc định khuyên dùng): đếm số hội thoại OPEN của mỗi sale *chưa được sale trả lời* (`salePending` — đặt khi giao/khi khách nhắn, xoá khi sale gửi tin từ hệ thống; tin AI Meta/Business Suite không xoá). Các vòng `routing.tiers` (mặc định 5, 10, 15, 20): trong mỗi vòng giao cho sale ONLINE trước, rồi BUSY, rồi AWAY (đang kết nối; không bao giờ OFFLINE), trong nhóm thì điểm Chấm điểm cao trước; sale đủ số của vòng thì sang người kế tiếp; cả đội đủ thì sang vòng sau. Quá vòng cuối: không giao, khách ở hàng đợi cho AI Meta Business trả lời; mỗi lần sale trả lời thì chia lại hàng đợi. Ở chế độ này `maxConcurrent` không áp dụng; khách chỉ bị trả về hàng đợi khi sale OFFLINE. Khách cũ quay lại sale cũ nếu sale đó ONLINE và chưa đủ vòng cuối.
- **FR-4.13** **Giờ làm việc** (`routing.workHours`: bật/tắt, giờ bắt đầu–kết thúc theo giờ Việt Nam, các ngày trong tuần; ca qua đêm thuộc ngày bắt đầu). Ngoài giờ không tự động giao — khách chờ ở hàng đợi; đầu ca hàng đợi được chia lại (≤30 giây).
- **FR-4.14** **Chia công bằng theo điểm** (chế độ Theo vòng, `routing.fairWindow`, mặc định 50 khách/đợt, 0 = tắt): trong mỗi nhóm trạng thái của một vòng, khách giao cho sale đang thấp nhất so với phần của mình (`(đã nhận+1)/điểm` nhỏ nhất — xen kẽ, không dồn khối), phần = điểm / tổng điểm các sale đang kết nối (100 & 50 điểm → ~33 & ~17 / 50). Không ai được tụt sau nhịp của người dẫn đầu quá 3 khách (sale vào giữa đợt không bị dồn khách bù). Giới hạn vòng (FR-4.12) vẫn ưu tiên. Hết đợt đếm lại từ 0; trạng thái đợt lưu trong `settings` (`routing.batchState`). Admin xem bảng Đã nhận / Mục tiêu và có thể bắt đầu đợt mới.
- **FR-4.13b** Giờ làm việc có **giờ nghỉ** (`routing.workHours.breaks`, mặc định nghỉ trưa 12:00–13:00, tối đa 5 khoảng): trong giờ nghỉ không chia khách, không gửi cảnh báo, lượt khách nhắn bắt đầu trong giờ nghỉ không tính vào trả lời trễ.
- **FR-4.15** Hai **module chia khách** để chọn: Module 1 = Theo vòng + tỉ lệ điểm (`tiered`, FR-4.12/4.14); Module 2 = **Rải đều** (`spread`): mỗi khách giao cho sale có ít khách nhất hôm nay (ONLINE → BUSY → AWAY; bằng nhau thì điểm cao trước), tối đa `routing.spreadCap` (mặc định 20) khách chưa trả lời mỗi sale; quá thì chờ hàng đợi cho AI Meta; đếm lại mỗi ngày; sale vào muộn không bị dồn khách bù.
- **FR-4.16** **Cảnh báo gấp** (cả 2 module, trong giờ làm việc, `alerts`): hàng đợi > 50 khách → báo mọi admin (≤30 phút/lần); sale có > 10 khách chưa trả lời → báo sale đó (≤15 phút/lần); khách chờ > 5 phút chưa được sale trả lời → báo sale đó (mỗi tin khách một lần). Hiện trong app (popup, chuông 🔔, âm báo, thông báo hệ thống) — popup và chuông ghi giờ phát cảnh báo ("14:05", khác ngày thì kèm ngày); tối đa 3 popup cùng lúc (mới nhất ở trên), bấm × để tắt hoặc tự ẩn sau 3 phút — vẫn xem lại được trong chuông; gửi Telegram đã nối sẵn, bật bằng `alerts.telegram` khi có bot.

### FR-10 Điểm hệ thống nhân viên (module `scoring`)
- **FR-10.1** Hệ thống tự ghi theo ngày cho mỗi nhân viên: **thời gian online** (trạng thái `ONLINE`/`BUSY` và đang kết nối, lấy mẫu mỗi phút) và **thời gian phản hồi** (từ tin khách đầu tiên chưa được trả lời đến khi nhân viên đó gửi trả lời).
- **FR-10.2** Điểm 0–100 tính trên 7 ngày gần nhất = điểm online (0–50, đủ 40 giờ = 50) + điểm tốc độ (0–50: trung bình ≤ 1 phút = 50, ≥ 30 phút = 0, tuyến tính ở giữa; chưa có dữ liệu = 25).
- **FR-10.3** Admin xem điểm và các chỉ số thành phần ở trang Nhân viên. Công thức nằm gọn trong module `scoring` để thay đổi sau mà không đụng routing.

### FR-5 Khách hàng tiềm năng (Lead)
- **FR-5.1** Mỗi tin văn bản của khách được đưa qua **bộ trích xuất** để tìm: SĐT, địa chỉ, nhu cầu. Kết quả cộng dồn theo hội thoại.
- **FR-5.2** SĐT: chuẩn hoá số Việt Nam (`0xxxxxxxxx`, `+84`, `84`, có dấu chấm/cách), chỉ chấp nhận đầu số di động hợp lệ (03, 05, 07, 08, 09) và cố định 02x.
- **FR-5.3** Địa chỉ: nhận diện theo từ khoá hành chính (số nhà, thôn, xóm, đường, phường/xã, quận/huyện, tỉnh/TP) và danh sách 63 tỉnh thành (+ tên mới sau sáp nhập). Trường **địa chỉ chỉ lưu tên tỉnh/thành chuẩn** (vd. "Bình Dương", "TP. Hồ Chí Minh") để thống kê theo địa phương; phần chi tiết (số nhà, thôn, xã, huyện…) đã bỏ SĐT và từ đệm như "sdt", "địa chỉ:" được lưu riêng và đưa vào **ghi chú** của khách tiềm năng ("Địa chỉ chi tiết: …").
- **FR-5.4** Nhu cầu: khớp từ khoá cấu hình được (vd “pin lưu trữ”, “inverter”, “lắp”, “báo giá”, “16kWh”, “hòa lưới”) hoặc câu hỏi đầu tiên có ý mua; lưu câu gốc.
- **FR-5.5** Khi hội thoại có đủ **SĐT + địa chỉ + nhu cầu**, hệ thống phải tạo Lead `source=AUTO`, gắn nhãn `Qualified` và **đẩy sang Internal Lead API**.
- **FR-5.6** Agent/Admin có thể tạo lead thủ công từ panel hội thoại (form điền sẵn giá trị đã trích xuất, cho sửa) → `source=MANUAL`; được phép thiếu trường (bắt buộc tối thiểu SĐT).
- **FR-5.7** Chống trùng: cùng SĐT trong `LEAD_DEDUP_DAYS` (mặc định 30) → cập nhật lead cũ thay vì tạo mới.
- **FR-5.8** Đẩy lead dùng **outbox + retry** (backoff mũ, tối đa 8 lần); trạng thái `PENDING → SENT | FAILED`; admin có thể gửi lại thủ công.
- **FR-5.9** Trang Lead: danh sách, lọc theo trạng thái/nguồn/nhân viên/ngày, xem hội thoại gốc, xuất CSV.
- **FR-5.10** Bộ trích xuất là **plugin** (`LeadExtractor` interface): mặc định rule-based; có thể thêm extractor dùng AI mà không sửa luồng.

### FR-6 Quản trị
- **FR-6.1** CRUD nhân viên (**Họ** và **Tên** tách riêng — tên đầy đủ = Họ + Tên, tài khoản cũ được tách ở từ cuối; email, mật khẩu, vai trò, `maxConcurrent`, khoá/mở).
- **FR-6.2** CRUD nhãn (tên, màu), câu trả lời mẫu, từ khoá nhu cầu.
- **FR-6.3** Cấu hình trên giao diện: bật/tắt tự chia, chiến lược chia việc, cho agent xem hàng đợi, bật `HUMAN_AGENT` tag, tự tạo lead, từ khoá nhu cầu. Thông tin bí mật (Internal API URL/key, thời gian chờ) đặt qua biến môi trường.
- **FR-6.4** Dashboard: số hội thoại mới/đang mở/hàng đợi, thời gian phản hồi đầu trung bình, số lead theo nhân viên, nhân viên online.
- **FR-6.5** Khu quản trị có **thanh menu bên trái** (Tổng quan, Hội thoại, Thống kê, Khách tiềm năng, Nhân viên, Fanpage, Nhãn, Câu trả lời mẫu, Cài đặt, hồ sơ + đăng xuất). Trang Hộp thư giữ bố cục riêng (thanh trên). Trên mobile menu trái thu thành ngăn kéo.
- **FR-6.6** **Thống kê & Báo cáo** theo kỳ Ngày / Tuần / Tháng / Năm (giờ VN, kỳ hiện tại): thẻ tổng (hội thoại mới, khách mới, khách tiềm năng, đã xong, cần xử lý, phản hồi đầu TB); xu hướng theo giờ/ngày/tháng (hội thoại mới, khách tiềm năng); phân loại hội thoại theo trạng thái và theo nguồn (quảng cáo / tự nhiên); nhãn được gắn nhiều nhất; hiệu suất từng nhân viên (hội thoại phụ trách, đã xong, lead, phản hồi đầu TB, điểm). Hội thoại lưu `closedAt`, `closedById` khi đánh dấu xong.
- **FR-6.7** Các tab báo cáo lọc theo **từ ngày – đến ngày** và **nhân viên**: (a) Hiệu suất nhân viên — tin nhắn nhân viên gửi, hội thoại được giao (audit `auto_assign`/`transfer`), đã giải quyết, tỷ lệ xử lý, phản hồi TB, bảng ngày × nhân viên; (b) Khách có SĐT theo ngày — lần đầu khách để lại SĐT (`phoneAt`, `phoneAgentId`); (c) Thời lượng online — tổng, số ngày hoạt động, TB/ngày, khung giờ chính (giây online theo giờ trong ngày).

### FR-9 Mở rộng kênh (Phase 2+)
- **FR-9.1** Kênh được trừu tượng qua `ChannelAdapter` (`parseWebhook`, `sendMessage`, `getProfile`); thêm Instagram DM, bình luận FB/IG, Zalo OA chỉ cần thêm adapter + đăng ký.
- **FR-9.3** TikTok (kênh `TIKTOK`, TikTok API for Business — TikTok accounts): super admin nhập App ID, Secret (mã hoá) và *TikTok account holder authorization URL* ở Quản trị → Fanpage → TikTok, bấm "Kết nối TikTok" để chủ tài khoản TikTok Business cho phép; token ngắn hạn (1 ngày) tự gia hạn bằng refresh token (1 năm), hết hạn thì kết nối lại. Bình luận video được kéo về mỗi 2 phút (luôn chạy, không phụ thuộc công tắc tự động hoá Bình luận; tài khoản mới kết nối lấy bình luận 7 ngày gần nhất) (10 video mới nhất + video có bình luận hoạt động trong 3 ngày, 30 bình luận mới nhất mỗi video kèm trả lời), kèm tên, ảnh đại diện người bình luận, chú thích + ảnh bìa + link video; chia cho sale như bình luận Facebook; trả lời công khai (dưới bình luận gốc — TikTok chỉ có 1 cấp trả lời), ẩn / hiện bình luận, tự trả lời / tự ẩn theo cài đặt Bình luận. Không có nhắn riêng từ bình luận. Tin nhắn riêng TikTok cần TikTok duyệt riêng (bảo mật dữ liệu) — chưa dùng: gửi tin báo "Tin nhắn riêng TikTok chưa được TikTok cấp quyền".
- **FR-9.4** Zalo cá nhân (kênh `ZALO`): gắn Zalo **cá nhân** bằng cách quét mã QR (phiên Zalo Web, thư viện không chính thức `zca-js` — có rủi ro Zalo khoá tài khoản; doanh nghiệp đã chấp nhận, không dùng Zalo OA vì OA ít tin).
  - Hai loại số: (a) **số Zalo công ty** — admin quét mã ở Quản trị → *Fanpage & Zalo*; tin khách được **chia cho sale như Messenger** (cùng cách chia, hàng đợi, trả về hàng đợi khi sale offline). (b) **Zalo riêng của sale** — sale tự quét ở *Hồ sơ → Zalo của tôi* (hoặc admin chọn "Chỉ giao cho" một sale): mỗi hội thoại thuộc sale đó ngay từ đầu, không vào hàng đợi, không chia cho người khác, không trả về hàng đợi khi sale offline; khách nhắn lại thì hội thoại mở lại và về đúng sale đó.
  - Mọi số Zalo gắn vào bot đều là **SIM công ty cấp**. Mất SIM: cấp SIM mới, tạo Zalo, quét mã (ở Hồ sơ hoặc Quản trị), rồi admin chọn **"Thay bằng số mới…"** ở số cũ → toàn bộ khách và tin cũ của số cũ chuyển sang số mới (khách đã nhắn số mới thì gộp vào cuộc trò chuyện cũ), số mới giữ chế độ chia của số cũ, số cũ bị ngắt. Không hoàn tác.
  - Chỉ tin nhắn 1-1 (bỏ qua nhóm). Sale chỉ thấy và ngắt được số của mình; admin thấy tất cả, đổi được chế độ chia (chia tự động ⇄ chỉ giao cho 1 sale).
  - Không có khung 24 giờ. Tin sale gửi từ điện thoại cũng hiện trong hộp thư ("… (điện thoại)"); tin gửi từ hộp thư không bị nhân đôi khi Zalo báo lại.
  - An toàn: trước mỗi tin gửi đi chờ ngẫu nhiên 2–5 giây kèm trạng thái "đang soạn tin"; chỉ trả lời người đã nhắn — không gửi hàng loạt, không kết bạn tự động; không gửi "đã xem".
  - Phiên bị văng (mở Zalo Web nơi khác, Zalo ngắt, dịch vụ Zalo không chạy) → báo ngay cho admin và sale sở hữu số (chuông + Telegram nếu bật), danh sách Zalo hiện "Mất kết nối" với lý do và nút *Kết nối lại*.
  - Phiên đăng nhập (cookie) lưu mã hoá AES-GCM bằng `ENCRYPTION_KEY`, không bao giờ ghi log; hệ thống không biết mật khẩu Zalo.
- **FR-9.5** Telegram cá nhân (kênh `TELEGRAM`, MTProto user API qua thư viện GramJS `telegram`): mỗi nhân viên tự gắn **tài khoản Telegram của mình** ở Hồ sơ → *Telegram của tôi* (số điện thoại → mã Telegram gửi vào ứng dụng → mật khẩu xác minh 2 bước nếu có; hệ thống không lưu mật khẩu) rồi **tích chọn các nhóm nội bộ** đưa vào hộp thư. Tin các nhóm đó hiện ở tab *Telegram*; nhân viên trả lời ngay trong hộp thư, tin gửi đi bằng chính tài khoản của họ (chữ, ảnh, video, âm thanh, tệp).
  - Chỉ các nhóm đã chọn; **chat riêng 1-1 và nhóm không chọn không vào hệ thống**. Mỗi nhóm là 1 hội thoại (tên + ảnh nhóm từ Telegram), mỗi tin hiện tên người viết; tin nhân viên tự gửi từ điện thoại cũng hiện ("… (điện thoại)").
  - **Tele của ai thì người đó trả lời**: hội thoại Telegram chỉ **chủ tài khoản** thấy và trả lời — không chia, không vào hàng đợi, giữ cả khi offline; **quản trị viên cũng không xem được** (không có trong danh sách, badge, realtime, API). Admin chỉ thấy danh sách ai đã gắn tài khoản nào, trạng thái, số nhóm. Tab *Telegram* chỉ hiện với người đã gắn tài khoản.
  - Tin Telegram **không có khách hàng**: không vào *Tất cả tin nhắn* (FR-2.2), không tạo lead / không đẩy CRM, không tính điểm tốc độ trả lời (FR-10), không bật "chờ trả lời" / cảnh báo chờ, không tính vào số liệu khách của báo cáo, không gửi "Thông báo Telegram" (FR-6.12); không hiện khung *Khách hàng tiềm năng* và gợi ý trả lời.
  - Super Admin cài **Telegram API ID / API hash** một lần (my.telegram.org → API development tools) ở Quản trị → *Fanpage & Zalo* → Telegram cá nhân; lưu mã hoá. Phiên đăng nhập (session string) lưu mã hoá AES-GCM bằng `ENCRYPTION_KEY`, không bao giờ ghi log hay trả về API.
  - Phiên bị đăng xuất từ điện thoại (Cài đặt → Thiết bị) → trạng thái "Mất kết nối", nút *Kết nối lại* / gắn lại. *Gỡ* (chủ tài khoản, hoặc Super Admin khi nhân viên nghỉ) đăng xuất phiên khỏi Telegram; tin cũ vẫn giữ.
  - Tệp > 50 MB không tải về hộp thư (tin ghi chú xem trên Telegram). Không có khung 24 giờ.
- **FR-9.2** Bình luận FB (webhook `feed`): mỗi bài viết + người bình luận là 1 hội thoại kiểu `COMMENT`; trả lời công khai hoặc nhắn riêng (private reply).

## 4. Yêu cầu phi chức năng

| Mã | Yêu cầu |
|---|---|
| NFR-1 | Chạy 1 VPS (2 vCPU / 4GB) cho ≤ 50 agent đồng thời, ≤ 20 tin/giây đỉnh. |
| NFR-2 | Kiến trúc module/service (NestJS modules), giao tiếp chéo module qua **event bus**, không import chéo vòng. |
| NFR-3 | DB: PostgreSQL ở production; SQLite cho dev. Chuyển bằng biến môi trường. |
| NFR-4 | Bảo mật: HTTPS (reverse proxy), JWT, RBAC, chữ ký webhook, mã hoá token, rate limit đăng nhập, file upload ≤ 25MB + kiểm tra MIME. |
| NFR-5 | Log có cấu trúc; audit log cho giao việc, tạo/đẩy lead, thao tác admin. |
| NFR-6 | Triển khai bằng Docker Compose (app + postgres + nginx) hoặc PM2. |
| NFR-7 | Unit test cho phần lõi: chữ ký webhook, trích xuất lead, thuật toán chia việc. |
| NFR-8 | Giao diện tiếng Việt, bố cục 3 cột giống Hộp thư Meta, dùng tốt trên màn hình ≥ 1280px. |

## 5. Ngoài phạm vi (Phase 1)
- Chatbot AI tự trả lời khách (thiết kế chừa chỗ: `BotResponder` module).
- Instagram / bình luận / WhatsApp (có adapter interface, chưa triển khai).
- Ghi âm giọng nói trực tiếp trên trình duyệt (gửi file audio thì có).
- Tạo đơn hàng.

## 6. Câu hỏi mở (cần chủ dự án xác nhận)
1. **Định dạng Internal Lead API**: URL, phương thức xác thực (API key header? Bearer?), schema JSON. Hiện dùng mặc định ở `02-design.md §7` và cấu hình được qua `LEAD_API_*`.
2. App Meta đã được duyệt quyền `pages_messaging` và tính năng `Human Agent` chưa?
3. Số fanpage cần kết nối? Có cần chia việc theo page (nhóm nhân viên riêng từng page) không?
4. `maxConcurrent` mặc định 5 có phù hợp?

### Bổ sung (12/2026)
- **FR-5.8b** Đẩy khách tiềm năng sang CRM (endpoint, header, key mã hoá, phương thức, tên trường tuỳ chỉnh) và Google Sheet (Apps Script); chống trùng theo SĐT: kiểm tra trước khi gửi (kể cả khi CRM đang tắt), CRM trả lời “đã tồn tại / trùng” hoặc HTTP 409 → huỷ lệnh, trạng thái `SKIPPED` (Trùng SĐT) không thử lại; admin đánh dấu “Đã có trên CRM” cho số đã có từ nguồn khác; lead chờ khi CRM tắt hiển thị “CRM đang tắt”; nút gửi thử; tự gửi lại khi lỗi.
- **FR-6.8** Chấm điểm nhân viên theo tháng từ tiêu chí quản trị tự nhập: *Tự đo* (giờ online, ngày làm việc, tốc độ trả lời, tin nhắn, hội thoại được giao/xử lý xong, tỉ lệ xử lý, SĐT xin được, khách tiềm năng, tỉ lệ xin được SĐT trên số khách được giao, tỉ lệ khách tiềm năng đủ SĐT + địa chỉ + nhu cầu — điểm tuyến tính từ "mức 0 điểm" đến "mức điểm tối đa") và *Quản lý chấm* (0…điểm tối đa + nhận xét). Bảng điểm có hạng, %, xếp loại, xuất CSV; nhân viên chỉ xem điểm của mình.
- **FR-3.6** Hồ sơ cá nhân: sửa tên/email, Telegram Group ID + bật thông báo khi khách mình phụ trách nhắn, liên kết Facebook để đăng nhập bằng Facebook, đổi mật khẩu.
- **FR-6.9** Quản trị sửa tên/email nhân viên, đặt trạng thái hộ, khoá tài khoản (đăng xuất ngay mọi thiết bị, token cũ bị từ chối).
- **FR-6.10** **Báo cáo cuối ngày** (cả 2 module, `report.daily`): lúc giờ đặt, mặc định 5 phút sau hết giờ làm việc (không có thì 23:00), gửi admin (trong app; Telegram khi bật). Mỗi sale: số khách nhận / mục tiêu (Module 1 theo tỉ lệ điểm, Module 2 chia đều) kèm lý do lệch; tốc độ trả lời (Nhanh/Bình thường/Chậm, % trả lời trong số phút cảnh báo, số lần trễ, số khách AI Meta trả lời trước, chưa trả lời); số lần bị nhắc; điểm tháng và lý do từng tiêu chí (tự động: số đo + mức chuẩn + còn thiếu; quản lý chấm: điểm + nhận xét). Sale chỉ xem phần của mình. Thêm chỉ số chấm điểm `on_time_rate`, `late_replies`, `ai_first` (FR-6.8b).
- **FR-6.12** **Ba vai trò** `SUPER_ADMIN` / `ADMIN` / `AGENT`. Super Admin qua mọi kiểm tra quyền. Chỉ Super Admin: trang Fanpage (kết nối, đăng ký webhook, ngắt, đăng nhập Facebook lấy trang, Meta App), Kết nối CRM & Google Sheet, Telegram bot, tạo/sửa/khoá/đổi mật khẩu tài khoản Admin & Super Admin và cấp vai trò Admin/Super Admin. Admin chỉ tạo/sửa tài khoản nhân viên (vai trò Nhân viên). Luôn còn ít nhất một Super Admin đang hoạt động. Đổi vai trò có hiệu lực ngay với token đang dùng (phiên realtime bị ngắt, đăng nhập lại). Admin đầu tiên được seed là Super Admin.
- **FR-6.11** Trang **Chính sách quyền riêng tư** công khai tại `/privacy` (HTML tĩnh `apps/web/public/privacy.html`, không cần đăng nhập, đọc được khi không chạy JavaScript) để khai báo trong Meta App; mục `#xoa-du-lieu` là hướng dẫn xoá dữ liệu người dùng.
- **FR-6.13** Trang **Cài đặt** cá nhân (`/settings`, mục "Cài đặt" trong menu trái cho mọi vai trò; cài đặt chung của hệ thống đổi tên thành "Cài đặt hệ thống"). Mỗi người tự chỉnh, lưu theo tài khoản (trên máy + đồng bộ lên server để theo người dùng sang thiết bị khác). Bốn tab: (a) **Giao diện** — ngôn ngữ (hiện chỉ Tiếng Việt), phông chữ (Mặc định SF Pro/hệ thống, Be Vietnam Pro, Inter, Roboto, Nunito, Open Sans, Arial, Georgia), công tắc Chế độ tối, cỡ chữ tin nhắn Nhỏ/Vừa/Lớn/Rất lớn (bong bóng chat + bình luận), công tắc lời chào và thành tích hôm nay ở màn hình chính (Hộp thư khi chưa mở hội thoại: số khách đã trả lời, tin đã gửi, khách tiềm năng của chính mình), lưới theme màu 4 nhóm Mặc định / Sáng (10) / Tối (10) / Kiểu Bootswatch (26), thẻ đang chọn viền nổi bật và tên hiện cạnh tiêu đề; theme tối luôn nền tối, theme sáng + Chế độ tối = nền tối giữ màu nhấn. (b) **Menu** — ẩn/hiện và sắp xếp (kéo thả hoặc mũi tên) các mục menu trái mà người đó có quyền thấy; quyền vẫn lọc trước (không lộ mục vượt quyền), mục "Cài đặt" luôn hiện; nút khôi phục mặc định. (c) **Thông báo** — âm báo khi có tin mới, thông báo trên máy tính (xin quyền trình duyệt khi bật). Cảnh báo khẩn FR-4.16 không bị tắt theo. (d) **Soạn tin** — phím gửi (Enter gửi / Shift+Enter xuống dòng, hoặc Ctrl/⌘+Enter gửi / Enter xuống dòng; áp dụng cả ô trả lời bình luận), nút 👍 gửi nhanh khi ô trống, kiểm tra chính tả.
- **FR-6.14** **Ảnh đại diện nhân viên.** Mọi vai trò tự đổi ảnh của mình ở trang Hồ sơ cá nhân: bấm vào avatar → chọn ảnh (chỉ tệp ảnh, ≤ 15 MB khi chọn); trình duyệt cắt vuông giữa ảnh và thu về 256×256 JPEG trước khi tải lên (server chỉ nhận JPG/PNG/WEBP/GIF ≤ 2 MB). Lưu theo tài khoản (cột `avatarUrl`, file qua cơ chế media sẵn có, ảnh cũ bị xoá khi thay). Có nút **Gỡ ảnh** (quay về avatar chữ cái). Ảnh hiện ở mọi chỗ có avatar/tên nhân viên: menu trái, thanh trên Hộp thư, bảng Nhân viên (Quản trị), người phụ trách hội thoại (đầu chat, thẻ trong danh sách, thông tin khách), Tổng quan, Thống kê, Chấm điểm, Chat nội bộ. Đổi ảnh/tên cập nhật realtime cho mọi người đang mở web.
- **FR-6.15** **Chat nội bộ** (`/team-chat`, mục "Chat nội bộ" trong menu trái và thanh trên Hộp thư, mọi vai trò; ẩn/sắp xếp được như FR-6.13). Cột trái: **Kênh chung** (cả nhóm) và danh sách nhân viên đang hoạt động kèm trạng thái Đang có mặt / Bận / Vắng mặt / Ngoại tuyến (theo presence FR-3.x), người online lên đầu, ô tìm tên, tin cuối và số chưa đọc từng kênh. Cột phải: chat 1-1 hoặc kênh chung, gửi chữ + ảnh/tệp (cùng giới hạn upload), dán ảnh, phím gửi theo Cài đặt › Soạn tin, xem tin cũ hơn (50 tin/lần). Realtime qua Socket.IO; lịch sử lưu DB. Số chưa đọc tổng hiện ở mục menu; tin mới (không phải của mình, không phải chat đang mở) kêu âm báo / thông báo máy tính theo Cài đặt › Thông báo (FR-6.13). Mở chat = đã đọc (đồng bộ giữa các tab). Chat 1-1 chỉ hai người trong cuộc đọc được (admin cũng không xem chat 1-1 của người khác).
