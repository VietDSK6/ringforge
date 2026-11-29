# Repo luật mẫu — luật rủi ro như code

Thư mục này mô phỏng repo luật của một đội rủi ro: mỗi luật là một file JSON theo Policy DSL (`rules/`), quy định
bắt buộc nằm trong `policy_pack.json`. Đổi luật = mở pull request.

Mỗi pull request sửa thư mục này được GitHub Action [`ringforge-policy-check`](../../.github/workflows/ringforge-policy-check.yml) kiểm tra:

1. **Kiểm chứng (Z3):** bộ luật mới có phá quy định bắt buộc không (ví dụ xác thực sinh trắc học với giao dịch trên 10 triệu theo QĐ 2345 — giả lập). Có thì trả **phản ví dụ** là một giao dịch cụ thể và số giao dịch trong dữ liệu rơi vào vùng lỗi; job đỏ, chặn merge.
2. **Tác động (backtest):** L_net, tiền gian lận lọt, giao dịch thật bị giữ/chặn, số giao dịch phải sinh trắc học — so với nhánh gốc.
3. **Thử phá luật:** 7 thủ đoạn né luật có sẵn; bao nhiêu thủ đoạn còn lọt so với nhánh gốc.

Kết quả được bình luận vào PR và ghi vào job summary. Mọi con số do hệ thống tính trên dữ liệu tổng hợp; CI không gọi AI.

Chạy tại máy (cần API RingForge đang chạy):

```bash
python tools/ringforge_check.py --api http://localhost:8000 \
  --rules examples/policy-repo/rules --pack examples/policy-repo/policy_pack.json
```

Dùng cho repo luật của riêng bạn: chép [`.github/workflows/ringforge.yml`](.github/workflows/ringforge.yml) và đặt biến `RINGFORGE_API_URL`.
