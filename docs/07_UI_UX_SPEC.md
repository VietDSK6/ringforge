# 07 — Đặc tả UI/UX

Ngôn ngữ giao diện: tiếng Việt. Định dạng tiền `10.000.000 đ` (Intl `vi-VN`). Mục tiêu: giám khảo hiểu giá trị trong 2 phút mà không đọc tài liệu.

## 1. Nguyên tắc
- **Một câu chuyện mỗi màn hình**: luật → kiểm chứng → sửa → so sánh → duyệt.
- **Bằng chứng trước, kết luận sau**: phản ví dụ là một giao dịch cụ thể, kèm "trong dữ liệu có bao nhiêu".
- **Phân biệt rõ nguồn**: biểu tượng/nhãn cho nội dung do AI đề xuất, do người viết, do hệ thống tính. Số liệu luôn là "do hệ thống tính".
- **Không chặn người dùng bằng thông báo dài**; dùng badge và tooltip.
- **Mỗi trạng thái một nút chính**: sau mỗi bước luôn nói rõ "bước tiếp theo"; nút phụ nhỏ hơn và có một câu giải thích.
- **Việc chạy lâu báo ngay cạnh nút vừa bấm** (vòng quay + việc đang làm + thời gian thường mất + số giây đã chờ). Máy chủ miễn phí chậm hơn máy dev nhiều lần.
- **Ít chữ trên màn hình**: mỗi trang chỉ một câu mở đầu (≤ 15 từ); giải thích dài để trong "Xem thêm". Trang nhiều phần thì chia **tab con** (màn con), chỉ hiện một phần mỗi lúc. Menu chỉ có tên mục, không có dòng giải thích.
- **Lời thường trước, mã kỹ thuật sau**: tên quy định, tên lỗi viết bằng tiếng Việt thường; mã (INV-…, VC-…, L_net) chỉ hiện nhỏ bên cạnh hoặc trong phần chi tiết. Xem mục 8.
- Banner cố định trên cùng: "Sandbox · Dữ liệu tổng hợp · Không phải dữ liệu MoMo".

## 2. Bản đồ màn hình

```
/                     Landing: một câu giá trị + "Xem demo 60 giây" + "Tự thử, có hướng dẫn" + 3 thẻ demo
/s/[sid]/studio       "Viết & kiểm luật" (Rule Studio): nhập tiếng Việt → luật → Kiểm chứng → báo cáo + Sửa bằng AI (cùng trang)
                      ?demo=1 điền câu Demo 1 + hướng dẫn · ?auto=1 demo tự chạy · ?text= câu mang sang · ?rule=ID mở luật có sẵn
/s/[sid]/pack         "Đổi quy định" (Policy Pack): quy định bắt buộc + ngưỡng + phân tích tác động
/s/[sid]/compare      "So sánh phương án" (backtest + thanh trượt)
/s/[sid]/redteam      "Thử phá luật"
/s/[sid]/review       "Duyệt & nhật ký": change set, phê duyệt, chạy thử ngày 7, audit
/s/[sid]/policies     "Bộ luật": danh sách luật + trạng thái kiểm chứng + nhập/xuất + công cụ phụ (thu gọn)
```

Báo cáo kiểm chứng hiện ngay trong Studio (không có trang `/verify/[id]` riêng).

Điều hướng: thanh bên trái (desktop) / tab dưới (mobile), xếp theo câu chuyện: Viết & kiểm luật → Đổi quy định → So sánh phương án → Thử phá luật → Duyệt & nhật ký → Bộ luật. Tên mục chỉ dùng tiếng Việt, không kèm dòng giải thích. Dưới menu (desktop) có nhóm "Demo" (1 · Bắt lỗi bỏ sót, 2 · Quy định thay đổi, 3 · Chọn luật ít tổn thất, Demo tự chạy); mobile hiện nhóm này thành hàng chip cuộn ngang trên đầu nội dung. Bấm một demo luôn bật lại hướng dẫn và chạy lại từ bước 1. Nút "Làm lại từ đầu" (reset sandbox): cuối thanh bên (desktop) / góc trên phải (mobile), không nằm trong thanh điều hướng dưới.

## 3. Màn hình chi tiết

### 3.1 Landing
- Tiêu đề: "RingForge — kiểm chứng luật chống gian lận trước khi bật"
- Phụ đề: "Viết luật bằng tiếng Việt. Hệ thống chứng minh luật không phá quy định, tính tổn thất bằng VNĐ, và đề xuất bản sửa đã kiểm chứng."
- Nút chính: **Xem demo 60 giây** (tạo phiên, tự chạy Demo 1 phần 1 và phần 2 có lời dẫn; dừng được bất cứ lúc nào). Nút phụ: **Tự thử, có hướng dẫn** (tạo phiên, mở Demo 1 kèm guided tour). Thêm hai câu "vì sao cần" và khung so sánh "chạy thử trên dữ liệu cũ" với "kiểm chứng Z3".
- 3 thẻ: "Bắt lỗi chuyên viên bỏ sót" · "Quy định thay đổi" · "Chọn luật ít tổn thất nhất". Mỗi thẻ mở thẳng màn hình tương ứng với đầu vào điền sẵn.

### 3.2 Bộ luật (workspace)
- Bảng luật: ID, tên, câu tiếng Việt rút gọn, loại (Pháp lý/Gian lận/Trải nghiệm — `FRICTION` hiển thị là "Trải nghiệm"), trạng thái (Đang chạy / Nháp, chưa bật / Đang chạy thử / Đã ngừng), khóa 🔒 với luật pháp lý, nút "Kiểm lại" (mở luật ở Studio qua `?rule=ID`; luật khóa không có nút).
- Danh sách luật hiện ngay; kiểm chứng toàn bộ chạy song song rồi điền thanh trạng thái: "✅ Đạt · 1 lưu ý — Bộ luật đáp ứng cả 3 quy định bắt buộc. Lưu ý: 1 luật trùng lặp (LG-09)."
- Nút "Thêm luật bằng lời", "Xuất JSON", "Nhập JSON".
- Câu luật trong bảng thu về một dòng, có "Xem đủ".
- "Công cụ khác" (thu gọn, bấm để mở): nhập cả một quy trình viết bằng lời; chạy bộ luật trên CSV của người dùng.

### 3.3 Viết & kiểm luật — Rule Studio (Demo 1)
Bố cục 2 cột:
- **Trái:** textarea, nút "Biên dịch". Placeholder là hướng dẫn cách viết ("Mô tả điều kiện … và hành động …"), **không** phải câu mẫu (câu mẫu mờ trông như đã điền sẵn). Ô trống mà bấm Biên dịch → báo ngay dưới ô: "Nhập yêu cầu luật, hoặc bấm chọn một câu mẫu bên dưới." Bên dưới: "Câu mẫu (bấm để điền)" — Demo 1, Demo 1 phần 2; 3 câu khác trong "Thêm 3 câu mẫu".
- **Phải:** thẻ luật:
  - Câu tiếng Việt từ AST, phần "miễn xác thực" tô đỏ.
  - "AI đã hiểu câu của bạn như sau" — chip giả định ("người nhận quen = …") kèm câu "Hiểu sai thì sửa câu bên trái rồi biên dịch lại, hoặc sửa ở tab JSON" (chip chưa sửa trực tiếp được).
  - `unsupported_parts` nếu có (vàng).
  - Tab JSON.
  - Nút chính **Kiểm chứng** (to, nổi); đã có kết quả thì thành "Kiểm chứng lại".
- Trạng thái đang chạy hiện ngay cạnh nút: "AI đang biên dịch câu thành luật… thường 5–20 giây · đã N giây", "Z3 đang kiểm luật với 3 quy định bắt buộc…", "AI đang đề xuất bản sửa; hệ thống kiểm chứng lại và tính tổn thất từng bản… thường 15–40 giây". Nút đang chạy đổi chữ ("Đang biên dịch…", "Đang sửa…").

### 3.4 Báo cáo kiểm chứng
- Badge lớn: ❌ **Không đạt** / ✅ **Đạt** / ✅ **Đạt · N lưu ý** / ❔ Không kết luận được. Cảnh báo (luật trùng lặp, luật không bao giờ khớp, miễn trừ làm luật khác mất tác dụng) **không** chặn duyệt nên vẫn là "Đạt", kèm số lưu ý **liên quan luật đang kiểm**. Lưu ý sẵn có của bộ luật đang chạy (vd. LG-09 trùng lặp) gom vào một dòng thu gọn cuối báo cáo, không tính vào số trên badge.
- Câu tóm tắt bằng lời (hệ thống ghép từ số liệu), rồi khung "Chạy thử trên dữ liệu cũ so với Z3" (thấy x/y lỗ hổng). Khi dữ liệu cũ cũng thấy hết, thêm lời mời "Thử Demo 1 phần 2".
- **Bước tiếp theo** ngay dưới tóm tắt, một nút chính theo tình huống:
  - Không đạt và luật vừa viết gây lỗi → **Sửa bằng AI** (nút phụ "Vẫn gửi duyệt (sẽ không phê duyệt được)").
  - Đạt → **Gửi duyệt** (tạo change set, sang màn Duyệt); nút phụ "Chỉ lưu nháp vào Bộ luật"; một câu giải thích khác nhau.
  - Mở luật có sẵn từ Bộ luật mà chưa sửa → không có nút gửi, chỉ hướng dẫn sửa ở tab JSON.
- Mỗi lỗi/lưu ý một thẻ thu gọn được; **chỉ thẻ đầu mở sẵn**:
  - Tiêu đề lời thường ("Vi phạm quy định bắt buộc", "Luật X trùng lặp: …", "Luật X làm Y mất tác dụng ở một số giao dịch") + mã nhỏ (INV-AUTH-01) + nội dung quy định + nguồn "QĐ 2345/QĐ-NHNN (giả lập)". Không lặp lại cùng một ý ở dòng thông báo.
  - **Thẻ "Giao dịch cụ thể do Z3 tìm ra"** (phản ví dụ): trông như một giao dịch trong app (số tiền to, người gửi "tài khoản 400 ngày", người nhận "quen", giờ 10:00) → kết quả "Cho qua · không xác thực thêm" màu đỏ.
  - Dòng grounding: "Trong 6 ngày dữ liệu: **X giao dịch · Y đ**" hoặc nổi bật "**0 giao dịch — chạy thử trên dữ liệu cũ sẽ không thấy lỗi này; chỉ Z3 bắt được**".
  - Luật gây lỗi: DRAFT-0001.
- Danh sách bản sửa (candidate):
  - Mỗi bản: chiến lược, "Khác luật gốc ở điều kiện" (dòng thêm xanh), "Kiểm chứng lại ✅ Đạt", "Còn giữ ý định ban đầu" (%), "Tổn thất ròng trên 6 ngày", "So với bộ luật hiện hành", "Giao dịch thật phải sinh trắc học", nhãn nguồn "AI đề xuất" hoặc "Sửa tự động (không dùng AI)". Lý do sửa (giữ/bỏ gì) trong "Vì sao sửa như vậy"; nghĩa các chỉ số trong "Các chỉ số nghĩa là gì?" ở đầu danh sách.
  - Dòng nhỏ: "2 đề xuất khác bị loại vì không qua kiểm chứng" (bấm xem lý do).
  - Nút "Dùng bản này" → kiểm chứng lại, cuộn tới báo cáo mới; trên báo cáo hiện "Đang dùng bản sửa #1 · …" và bước tiếp theo; thẻ bản đó ghi "Đang dùng bản này".

### 3.5 So sánh phương án (Demo 3)
- Luật gốc (chốt 27/11): luật mới FR-05 phía người nhận — giữ/chặn khoản chuyển cá nhân vào tài khoản nhận mới mở đang gom tiền từ nhiều người (nạn nhân → mule lớp 1), vì L_net chỉ tính tổn thất trên APP_VICTIM/ATO còn FR-01 chỉ chạm giao dịch MULE_LAYER. 2–4 biến thể điền sẵn: cửa sổ 15/30/60 phút, HOLD/BLOCK, có/không xét tuổi tài khoản nhận; giám khảo sửa được ngưỡng.
- Đầu trang: một câu + "Xem thêm" (giải thích luật FR-05 và định nghĩa tổn thất ròng). Thẻ "Ít tổn thất nhất" + nút gửi duyệt. Phần kết quả chia tab con: **Bảng** · Biểu đồ · Theo kịch bản · Chỉnh phương án · Nâng cao. Panel giả định (thanh trượt) luôn hiện dưới các tab để kéo là thấy bảng đổi.
- Bảng: tổn thất ròng · lọt gian lận · giao dịch thật bị giữ/chặn nhầm · chi phí duyệt · mất do khách bỏ · tiền vào tài khoản mule bị giữ/chặn · cột "Quy định bắt buộc" (✅ Đạt, hoặc "Không hợp lệ · N giao dịch phạm tuân thủ"). Hàng tốt nhất in đậm. Trên bảng có một câu định nghĩa tổn thất ròng bằng lời thường ("càng thấp càng tốt"); không dùng ký hiệu L_net trong giao diện.
- Biểu đồ cột chồng (Recharts) thành phần L_net theo phương án.
- Bảng phân rã theo kịch bản (mule, chiếm tài khoản, flash-sale, khách thân thiết).
- Panel thanh trượt giả định (có tag "giả định — không phải số thật"): hiệu quả khoảng dừng, chi phí duyệt, tỷ lệ bỏ giao dịch, biên lợi nhuận. Kéo → tính lại (debounce 300 ms).
- Tab "Nâng cao": "Kết hợp hai phương án theo điều kiện" ([docs/11](11_CONTEXTUAL_POLICY_SELECTION_PLAN.md)). Chọn phương án A, B (hoặc tự nhập thay đổi luật dạng JSON) → "Tìm điều kiện kết hợp" → khung kết luận: "Nên kết hợp hai phương án" / "Nên giữ một phương án: …" / "Chưa dùng được cách kết hợp này", câu điều kiện ("nếu số tiền từ 2.000.000 đ trở lên thì dùng B (…), còn lại dùng A (…)"), badge kiểm chứng, bảng ngày 5–6 (Chỉ dùng A / Chỉ dùng B / Kết hợp theo điều kiện), số liệu ngày 1–4 thu gọn. Chỉ khi "Nên kết hợp" mới có nút "Gửi phương án kết hợp để duyệt". Đổi phương án hoặc giả định thì kết quả cũ bị ẩn, phải tìm lại. Trên dữ liệu seed các cặp của Demo 3 đều ra "giữ một phương án".

### 3.6 Đổi quy định — Policy Pack (Demo 2)
- Đầu trang: một câu ("Đổi một ngưỡng, hệ thống chỉ ra luật nào cần sửa") + "Xem thêm" (Policy Pack là gì, phiên bản, lưu ý giả lập). Tab con: **Đổi ngưỡng** · Quy định bắt buộc (N) · Dán văn bản mới. Hướng dẫn Demo 2 tự quay về tab "Đổi ngưỡng".
- Tab "Đổi ngưỡng": tên, giá trị, nguồn, ô sửa. Sửa `biometric_per_tx_threshold` → nút **Phân tích tác động** → ngay dưới nút:
  - "Quy định bắt buộc với ngưỡng mới: ✅ Đạt" + câu "Bộ luật vẫn đạt quy định, nhưng có luật không còn chạy đúng ý định ban đầu" khi có luật cần sửa.
  - 4 ô đếm: luật **cần sửa** · luật nên xem lại · luật tự cập nhật theo ngưỡng · luật không bị ảnh hưởng.
  - "Khách phải xác thực thêm: +N giao dịch hợp lệ phải sinh trắc học (trên dữ liệu 6 ngày)".
  - Thẻ luật **cần sửa** (ví dụ LG-07 ghi cứng 10.000.000): một câu ngắn theo loại lý do; lời giải thích đầy đủ của hệ thống trong "Giải thích chi tiết" (thu gọn); thẻ giao dịch cụ thể do Z3 tìm ra (trước/sau thay đổi); bản sửa tự động + nút "Lưu bản sửa và áp dụng ngưỡng mới"; "Sửa bằng AI" (P1).
  - Luật bị ảnh hưởng chia tab con: **Cần sửa (N)** · Tự cập nhật (N) · Giao dịch đổi kết quả · Không ảnh hưởng (N).
  - Nút "Áp dụng ngưỡng mới" ("Chỉ áp dụng ngưỡng mới" + cảnh báo khi còn luật cần sửa chưa lưu bản sửa).
- (P1) Tab "Dán văn bản mới": "Có văn bản quy định mới? Dán vào để AI đề xuất thay đổi" → AI đề xuất đổi ngưỡng/thêm quy định → dùng thay đổi đó để phân tích tác động.

### 3.6b Thử phá luật
- Một câu mở đầu + "Xem thêm". Ba thủ đoạn nguy hiểm nhất hiện thẻ gọn (tên, nhận định, "Tiền nạn nhân lọt … / … · ngăn được x%", luật gợi ý để chặn); tham số, số liệu chi tiết và luật đã khớp trong "Chi tiết thủ đoạn". Các thủ đoạn còn lại trong "Xem thêm N thủ đoạn".

### 3.7 Duyệt & nhật ký (Review)
- Thứ tự để người duyệt không phải cuộn hết trang mới quyết định được: 3 con số chính (Quy định bắt buộc: badge · Tổn thất ròng trên 6 ngày + chênh so với hiện hành · Giao dịch được xử lý khác đi) → danh sách thay đổi → tóm tắt AI (P1, có nhãn) → **Quyết định của người duyệt** → "Bằng chứng" chia tab con: Kiểm chứng · Tổn thất · Giao dịch đổi kết quả · Chạy thử ngày 7.
- Hai nút theo vai: "Phê duyệt" / "Từ chối" + ô lý do. Nút phê duyệt **vô hiệu** khi kiểm chứng FAIL, kèm giải thích và link về màn Viết & kiểm luật.
- Phần kiểm chứng tách lưu ý của đề xuất với lưu ý sẵn có của bộ luật đang chạy (thu gọn).
- "Chạy thử trên ngày dữ liệu mới (ngày 7)" (P1) → bảng khác biệt.
- Timeline audit: người/AI/hệ thống, thời gian, hành động, phiên bản model.

## 4. Guided tour
- Overlay không chặn trang, 5–8 bước mỗi demo (tự viết). Demo 1 (8 bước): ô nhập → nút Biên dịch → nút Kiểm chứng → giao dịch cụ thể do Z3 tìm ra → nút Sửa bằng AI → danh sách bản sửa ("bấm Dùng bản này") → "Thử phần 2" → khung lỗ hổng mà dữ liệu cũ không có. Phần 2 là điểm "vì sao cần Z3" nên hướng dẫn phải đi tới.
- Khung hướng dẫn không được che nút người dùng sắp bấm: đặt bên phải phần tử khi phía dưới là nút kế tiếp; phần tử cao (danh sách bản sửa, thẻ luật cần sửa) thì đặt góc dưới phải màn hình.
- Luôn có "Bỏ qua hướng dẫn".
- Mỗi bước 1 câu ≤ 15 từ.

## 5. Trạng thái lỗi và dự phòng
| Tình huống | Hiển thị |
|---|---|
| LLM lỗi/hết lượt | Banner vàng "AI tạm thời không khả dụng — đang dùng kết quả đã lưu cho câu mẫu; sửa luật bằng JSON hoặc dùng sửa tất định" |
| Câu nhập không phải luật | "Mình chưa hiểu đây là luật rủi ro. Thử: …" + 2 gợi ý |
| Cần làm rõ | Hiện câu hỏi + chip giả định để chọn |
| Z3 timeout | Badge ❔ "Không kết luận được trong 5 giây — không coi là đạt" |
| API ngủ/chậm | Skeleton + "Đang khởi động máy chủ…" (lẽ ra không xảy ra nếu NFR-2 đạt) |
| Thao tác chạy lâu (biên dịch, sửa bằng AI, so sánh, thử phá luật) | Chỉ báo ngay cạnh nút: việc đang làm + "thường X–Y giây" + "đã N giây" (không đọc lại từng giây cho trình đọc màn hình) |

## 6. Thành phần dùng lại
`RuleSentence`, `AssumptionChips`, `VerdictBadge` (nhận số lưu ý), `CounterexampleCard`, `GroundingLine`, `CandidateCard`, `DiffView`, `MetricTable`, `LnetStackedBar`, `AssumptionSliders`, `SourceTag (AI/Người/Hệ thống/Sửa tự động)`, `SandboxBanner`, `Busy` (chỉ báo đang chạy có đếm giây), `DisclosurePanel` (công cụ phụ thu gọn), `SubTabs` (tab con trong một trang), `MoreText` ("Xem thêm" dưới một câu ngắn).

## 7. Mobile
Một cột; thẻ phản ví dụ và badge kết luận giữ nguyên; bảng so sánh cuộn ngang; thanh trượt dạng sheet.

## 8. Thuật ngữ hiển thị
Giao diện dùng lời thường; thuật ngữ kỹ thuật chỉ còn trong tài liệu, API và phần "chi tiết".

| Trong đặc tả/API | Trên giao diện |
|---|---|
| invariant | quy định bắt buộc (mã INV-… chữ nhỏ) |
| counterexample, nhân chứng (witness) | giao dịch cụ thể do Z3 tìm ra |
| `PASS_WITH_WARNINGS` | ✅ Đạt · N lưu ý |
| VC-03 luật chết | luật không bao giờ khớp giao dịch nào |
| VC-05 luật thừa | luật trùng lặp |
| VC-06 xung đột miễn trừ | luật X làm Y mất tác dụng ở một số giao dịch |
| L_net | tổn thất ròng (lọt gian lận + chi phí duyệt + mất do khách bỏ) |
| backtest | chạy thử trên dữ liệu cũ / tổn thất trên 6 ngày dữ liệu |
| shadow | chạy thử trên ngày dữ liệu mới (ngày 7) |
| `CANDIDATE` / `SHADOW` | Nháp, chưa bật / Đang chạy thử |
| `FRICTION` (ma sát) | Trải nghiệm |
| không còn tương thích (pack impact) | cần sửa |
| tự thích ứng | tự cập nhật theo ngưỡng |
| Policy Pack | bộ quy định (Policy Pack) — màn "Đổi quy định" |
| Rule Studio | màn "Viết & kiểm luật" |
| sửa tất định | sửa tự động (không dùng AI) |
