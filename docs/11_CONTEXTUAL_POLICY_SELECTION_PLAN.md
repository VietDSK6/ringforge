# 11 — Kế hoạch triển khai chọn bộ luật theo ngữ cảnh

Từ màn **So sánh**, chuyên viên chọn hai bộ luật A và B. RingForge tìm một điều kiện có thể đọc được dưới dạng “nếu điều kiện đúng thì dùng B, còn lại dùng A”. Mỗi giao dịch nhận toàn bộ kết quả của đúng một bộ luật. Chuyên viên xem số tiền, số giao dịch chịu ảnh hưởng và kết quả kiểm chứng trước khi gửi đề xuất sang màn **Duyệt**.

MVP dùng hai phương án trên cùng bộ luật gốc, Policy Pack và giả định tài chính của một phiên. Mục tiêu là giảm tổn thất ròng so với **bộ đơn tốt nhất trong A và B** trên dữ liệu giữ riêng. [Đặc tả DSL](02_POLICY_DSL_SPEC.md) · [Cách tính tổn thất ròng](04_DATA_AND_BACKTEST_SPEC.md)

## Khi nào nên đề xuất điều phối?

Thử nghiệm thăm dò trên seed `20261203` dùng hai phương án cửa sổ 60 phút của Demo 3. A giữ giao dịch khi tài khoản nhận còn mới, B chặn và áp dụng cho mọi tuổi tài khoản. Bật cả hai cho kết quả trùng B trên 19.706 giao dịch. Sau khi thử 10 điều kiện trên ngày 1–4, phương án “từ 2 triệu đồng dùng B, còn lại dùng A” giảm 94.770 đ so với bộ đơn tốt nhất. Mức giảm trên ngày 5–6 và ngày 7 đều là 0 đ. Đây là ca nghiệm thu cho kết quả **giữ một bộ**. Thử nghiệm trước mới đối chiếu đầu ra của interpreter, phần kiểm chứng Z3 cho bộ điều phối nằm trong kế hoạch dưới đây. [Phương án Demo 3](../services/api/tests/test_compare.py)

| Dữ liệu | Việc thực hiện | Quyết định |
|---|---|---|
| Ngày 1–4 | Chạy A và B trên cùng các giao dịch. Với mỗi điều kiện, thử cả hai cách gán A/B vào hai nhánh. | Xét các ứng viên đủ mẫu theo `L_net` tăng dần. Chốt ứng viên đầu tiên giảm tổn thất và qua kiểm chứng trước khi mở dữ liệu ngày 5–6. |
| Ngày 5–6 | Đo lại A, B và đúng ứng viên đã chọn với cùng giả định. | Chỉ đề xuất điều phối khi đủ mẫu và `gain = min(L_net_A, L_net_B) - L_net_điều_phối` dương trên cả hai giai đoạn. |
| Ngày 7 | Phát lại qua luồng shadow của change set. | Báo cáo tác động của phương án đã chốt. |

Các điều kiện thử ban đầu gồm kênh giao dịch trong catalog, tuổi tài khoản nhận dưới 7/14/30/90 ngày, số tiền từ 0,5/2/5 triệu đồng, người nhận quen, thiết bị mới và giờ từ 0 đến 5. Dùng các trường có sẵn tại thời điểm quyết định. `label` và `scenario` chỉ dùng để chấm và phân tích kết quả.

Mức hỗ trợ đề xuất cho MVP là **ít nhất 5 giao dịch mà A và B cho `decision` khác nhau ở mỗi nhánh**, xét riêng trên ngày 1–4 và 5–6. Đây là tham số thí điểm để tránh chọn nhánh chỉ có một vài ví dụ. Khi nhiều điều kiện hòa ở ngày 1–4, dùng thứ tự cố định trong danh sách. Nếu hòa với bộ đơn, thiếu mẫu hoặc kết quả xấu đi trên ngày 5–6, trả tên bộ đơn tốt nhất trên ngày 5–6 cùng lý do. Khi A và B hòa nhau, hiển thị cả hai đồng hạng.

## Các bước triển khai

### 1. Viết phép chọn và fixture tính tay

Tạo `services/api/app/backtest/contextual.py`. Nhận hai bộ luật đã chuẩn hóa, Policy Pack, bảng giao dịch và `Assumptions`. Tái sử dụng `interpret` để tính đầu ra A/B một lần cho mỗi giao dịch và `condition_mask` để chọn các dòng theo từng điều kiện. Ghép các dòng đúng theo index gốc, rồi gọi `compute_metrics` trên **toàn bộ giai đoạn**. Cách này giữ đúng quy tắc làm tròn trên tổng của RingForge. Báo cáo riêng số giao dịch mỗi nhánh, số quyết định khác nhau, `fn_loss`, `fp_hold`, `fp_block` và `l_net`. [Interpreter](../services/api/app/backtest/interpreter.py) · [Metrics](../services/api/app/backtest/metrics.py)

**Ca dương tính tay.** Tạo hai giai đoạn, mỗi giai đoạn có 5 khoản P2P gian lận trị giá 3 triệu đồng/khoản và 5 khoản P2P hợp lệ trị giá 1 triệu đồng/khoản. A giữ 120 giây và B chặn trên cả 10 khoản. Với giả định mặc định, `L_net` mỗi giai đoạn là **7.501.250 đ** cho A và **157.500 đ** cho B. Dùng B từ 2 triệu đồng và A dưới mốc đó cho **1.250 đ**, giảm **156.250 đ** so với B. Thêm ca hai bộ giống nhau, một nhánh thiếu mẫu và ca thắng ngày 1–4 nhưng thua ngày 5–6. Thay dữ liệu ngày 7 phải giữ nguyên đề xuất.

### 2. Biên dịch hai nhánh thành DSL và kiểm chứng

Dựng hai bộ luật đầy đủ bằng cách áp `Variant.rule_changes` của từng bên lên cùng một bản chụp của phiên. Hỗ trợ `add`, `replace`, `retire` và nhiều luật trong mỗi phương án. Chỉ dùng hai bộ qua VC-01, có verdict `PASS` hoặc `PASS_WITH_WARNINGS` và có số vi phạm invariant quan sát được bằng 0. [Luồng so sánh hiện hành](../services/api/app/api/sessions.py)

- Giả sử điều kiện chọn A là `G`. Với cùng một ID, giữ một bản nếu cả hai bên cùng thực thi luật với `when` và `then` giống nhau sau chuẩn hóa. Luật riêng của A nhận điều kiện `G AND when_A`, luật riêng của B nhận `NOT G AND when_B`. Chỉ các luật `ACTIVE` và `CANDIDATE` tham gia thực thi. Nếu phương án sửa hoặc ngừng luật khóa của phiên, báo lỗi tại mục thay đổi đó.
- Hai phiên bản khác nhau của cùng ID, kể cả `FR-05`, cần hai ID phân biệt trong bộ kết quả. Sinh ID ổn định, kiểm tra va chạm với luật trong phiên và lưu ánh xạ về ID gốc. Tính danh sách thay đổi so với bộ gốc, gồm cả việc thay hoặc ngừng luật gốc vốn có thể tiếp tục khớp ngoài nhánh. Một nhánh đã ngừng luật chỉ nhận tác động từ những luật còn hiệu lực ở nhánh đó.
- Nếu giao của hai điều kiện là rỗng, chỉ lược luật khi Z3 chứng minh được điều đó trên miền của DSL. Kiểm tra lại toàn bộ bộ đã biên dịch bằng `check_rules`, `verify_rules` và backtest. Báo lý do khi gặp `FAIL`, `UNKNOWN`, vượt độ sâu 6, vượt 20 lá hoặc vượt giới hạn 10 mục của change set. [Validator](../services/api/app/dsl/validator.py) · [Quan hệ logic](../services/api/app/verify/relations.py) · [Bộ kiểm chứng](../services/api/app/verify/checks.py)

**Nghiệm thu.** Trên các giao dịch sát ngưỡng và fixture nhiều luật, interpreter của bộ đã biên dịch phải trùng cách chọn A/B trực tiếp ở `decision`, `auth`, `hold_seconds` và `exempt`. Với Z3, kiểm tra trên toàn miền rằng không tồn tại giao dịch có `decision`, `auth` hoặc `exempt` khác với nhánh được chọn. Bao phủ luật trùng ID, thay/ngừng luật đang có, miễn xác thực và trường hợp solver trả `UNKNOWN`. [Test tương đương hiện có](../services/api/tests/test_equivalence.py)

### 3. Nối API với màn So sánh

Thêm `POST /sessions/{sid}/backtest/contextual`. Request gồm `variants` có đúng hai phần tử theo thứ tự A, B và `assumptions` như endpoint backtest hiện tại. Lưu kết quả trong `BacktestRunRow` của phiên, gồm hash của bộ gốc và Pack, đầu vào A/B, giả định, điều kiện, thống kê hai giai đoạn và các mục thay đổi. Dùng lại `repo.stable_hash` và `repo.add_backtest_run`. [Kho dữ liệu](../services/api/app/store/repo.py)

| Kết quả API | Nội dung hiển thị và thao tác |
|---|---|
| `recommended` | Trả `backtest_run_id`, điều kiện và bộ được chọn cho từng nhánh, bảng A/B/điều phối, mức giảm VNĐ, số mẫu, verdict và toàn bộ `items`. Cho phép gửi sang Duyệt. |
| `keep_single` | Trả bộ đơn tốt nhất, số liệu hiện có và lý do hòa, thiếu mẫu hoặc thua trên tập kiểm tra. |
| `ineligible` | Chỉ rõ phương án, luật và lỗi kiểm chứng hoặc giới hạn khiến đề xuất không dùng được. |

Trong **So sánh**, cho chọn hai phương án có sẵn hoặc nhập mảng `rule_changes` cho từng bên khi cần so bộ nhiều luật. Bấm **Tìm điều kiện chọn bộ luật** mới chạy phép tìm. Hiển thị câu điều kiện qua `render_condition` cùng số liệu ngày 5–6. Khi đổi cặp luật hoặc giả định, hủy yêu cầu cũ và yêu cầu tính lại trước khi gửi đề xuất. [CompareView](../apps/web/components/CompareView.tsx) · [API client](../apps/web/lib/api.ts) · [Kiểu dữ liệu](../apps/web/lib/types.ts)

### 4. Gửi trọn đề xuất sang Duyệt

Màn So sánh hiện gửi `rule_changes[0]`. Với đề xuất điều phối, gửi **tất cả** `items`, giả định tài chính và ID lần backtest nguồn. Bổ sung trường nguồn tùy chọn vào request tạo change set. Backend đối chiếu với lần chạy thuộc đúng phiên, lưu thông tin nguồn trong `summary` và liên kết qua audit. Dùng đúng giả định đã lưu khi chạy shadow. Khi tạo hoặc duyệt đề xuất điều phối, nếu bộ luật gốc hoặc Pack đã đổi, trả `409` để tính lại. Lúc duyệt vẫn chạy kiểm chứng với trạng thái hiện tại. [API duyệt](../services/api/app/api/approvals.py) · [Màn Duyệt](../apps/web/components/ReviewView.tsx)

Hiện `repo.save_rule` commit từng luật trong vòng lặp phê duyệt. Dùng `flush` khi lưu từng phiên bản, rồi commit ở cuối thao tác lưu một luật, import hoặc duyệt. Khi duyệt, ghi mọi phiên bản luật, trạng thái change set và audit trong một giao dịch DB. Dùng cập nhật có điều kiện trên trạng thái còn mở và kiểm tra phiên bản nguồn trong cùng giao dịch để xử lý hai yêu cầu duyệt đồng thời. [Các nơi lưu luật](../services/api/app/store/repo.py)

**Nghiệm thu đầu cuối.** Dùng fixture dương để đi từ So sánh đến Duyệt, chạy shadow ngày 7, phê duyệt và đối chiếu bộ đang hoạt động với bản đã kiểm chứng. Thử lỗi ở mục thứ hai phải rollback cả lần duyệt. Gửi duyệt lặp lại phải chỉ tạo một lần chuyển trạng thái. Thử thay Pack, sửa bộ gốc ở tab khác và duyệt một change set thông thường đã tạo trước khi thêm tính năng.

## Kiểm tra trước khi tích hợp

- Từ `services/api`, chạy `python -m pytest -q tests/test_contextual.py tests/test_compare.py tests/test_equivalence.py tests/test_approvals.py tests/test_shadow.py tests/test_io.py` sau khi thêm fixture và test mới. Sau đó chạy toàn bộ `python -m pytest -q`.
- Từ `apps/web`, chạy `npm run lint` và `npm run build`. Trên trình duyệt, kiểm tra cả ca có đề xuất và ca hòa của Demo 3, bao gồm việc đổi thanh trượt trong khi yêu cầu còn chạy.
