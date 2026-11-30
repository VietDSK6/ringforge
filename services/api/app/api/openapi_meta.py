"""Siêu dữ liệu OpenAPI cho trang tài liệu /docs: nhóm endpoint, phần giới thiệu, lỗi chung, ví dụ response thật.

Ví dụ response (openapi_examples.json) chụp từ chính API trên dữ liệu seed rồi cắt bớt danh sách cho gọn;
test_docs.py kiểm mọi khóa trong ví dụ vẫn có trong response thật để tài liệu không lệch khỏi mã.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

PROD_API_URL = "https://api-ringforge.ai2p.id.vn"

# Tên nhóm (tag) — dùng chung cho router và trang tài liệu.
TAG_PUBLIC = "API công khai"
TAG_SYSTEM = "Hệ thống"
TAG_SESSIONS = "Phiên & luật"
TAG_PACK = "Policy Pack"
TAG_APPROVALS = "Change set & phê duyệt"
TAG_REDTEAM = "Red team"
TAG_DATASET = "Dữ liệu của bạn"
TAG_IO = "Nhập / xuất"

TAGS: list[dict[str, str]] = [
    {
        "name": TAG_PUBLIC,
        "description": "Gọi thẳng, **không cần phiên**: đọc danh mục trường, kiểm chứng và backtest một bộ luật bạn gửi lên. "
        "Không lưu gì trên máy chủ. Đây là cách nhanh nhất để tích hợp RingForge vào CI của bạn.",
    },
    {"name": TAG_SYSTEM, "description": "Tình trạng dịch vụ: phiên bản Z3, LLM sẵn sàng hay đang chạy chế độ dự phòng."},
    {
        "name": TAG_SESSIONS,
        "description": "Phiên sandbox lưu trạng thái (bộ luật, Policy Pack, audit) trong 3 ngày. "
        "Biên dịch tiếng Việt → DSL, kiểm chứng toàn bộ bộ luật, đề xuất bản sửa và backtest theo phiên.",
    },
    {
        "name": TAG_PACK,
        "description": "Policy Pack là các tham số pháp lý/nghiệp vụ (ngưỡng sinh trắc học, hạn mức…). "
        "Phân tích tác động trước khi đổi, áp dụng khi người dùng đã xác nhận; AI chỉ **đề xuất** bản vá.",
    },
    {
        "name": TAG_APPROVALS,
        "description": "Gói thay đổi thành change set: kiểm chứng + backtest trước/sau + semantic diff, "
        "chạy shadow, rồi phê duyệt hoặc từ chối. Không thể phê duyệt khi kiểm chứng FAIL.",
    },
    {"name": TAG_REDTEAM, "description": "Mô phỏng thủ đoạn né luật (thư viện có sẵn + AI đề xuất) và đo bộ luật chặn được bao nhiêu."},
    {"name": TAG_DATASET, "description": "Tải CSV giao dịch của bạn (≤ 2 MB, ≤ 30.000 dòng) để chạy bộ luật trong phiên. Dữ liệu chỉ nằm trong RAM."},
    {"name": TAG_IO, "description": "Xuất/nhập bộ luật và Policy Pack dạng JSON — nhập xong được kiểm chứng ngay."},
]

TAG_GROUPS: list[dict[str, Any]] = [
    {"name": "Bắt đầu", "tags": [TAG_PUBLIC, TAG_SYSTEM]},
    {"name": "Sandbox theo phiên", "tags": [TAG_SESSIONS, TAG_PACK, TAG_APPROVALS, TAG_REDTEAM, TAG_DATASET, TAG_IO]},
]

SERVERS = [
    {"url": PROD_API_URL, "description": "Production (Singapore)"},
    {"url": "http://localhost:8000", "description": "Máy dev"},
]

DESCRIPTION = """
**Kiểm chứng luật chống gian lận trước khi bật.** RingForge là CI/CD cho chính sách rủi ro: bộ luật được \
kiểm chứng hình thức bằng Z3 (có phản ví dụ là một giao dịch cụ thể) và backtest tài chính trên dữ liệu tổng hợp.

> Dữ liệu 100% tổng hợp, không phải dữ liệu thật. API công khai, không cần khóa.

## Bắt đầu trong 60 giây

Ba lệnh dưới đây chạy được ngay, không cần tạo tài khoản hay phiên.

```bash
API=https://api-ringforge.ai2p.id.vn   # hoặc http://localhost:8000

# 1) Kiểm chứng: luật miễn xác thực cho khách thân thiết → FAIL, phản ví dụ 10.000.001 đ
curl -s -X POST "$API/verify" -H 'Content-Type: application/json' -d '{
  "include_seed_rules": true,
  "rules": [{"id": "MY-01", "name": "Fast-path khách thân thiết", "kind": "FRICTION", "status": "CANDIDATE",
             "when": {"all": [{"field": "sender_account_age_days", "op": ">", "value": 365},
                              {"field": "receiver_is_familiar", "op": "==", "value": true}]},
             "then": {"exempt_auth": true}}]
}'

# 2) Backtest: luật chặn khoản nạn nhân → mule; trả L_net (đ) và chênh lệch so với bộ luật seed
curl -s -X POST "$API/backtest" -H 'Content-Type: application/json' -d '{
  "rules": [{"id": "FR-05", "name": "Tài khoản nhận mới gom tiền", "kind": "FRAUD", "status": "CANDIDATE",
             "when": {"all": [{"field": "receiver_account_age_days", "op": "<", "value": 14},
                              {"field": "receiver_distinct_senders_60m", "op": ">=", "value": 2},
                              {"field": "channel", "op": "==", "value": "P2P"}]},
             "then": {"decision": "HOLD", "hold_seconds": 120}}]
}'

# 3) Danh mục trường, toán tử, quyết định dùng được trong luật
curl -s "$API/catalog"
```

Muốn lưu trạng thái (Policy Pack, change set, audit): gọi `POST /sessions` để nhận `session_id`, \
rồi dùng các endpoint `/sessions/{sid}/…`.

## Khái niệm

| Khái niệm | Ý nghĩa |
|---|---|
| **Luật** (`rf-dsl/0.1`) | JSON gồm `when` (cây điều kiện `all`/`any`/`not` trên các trường của catalog) và `then` (quyết định, xác thực, miễn trừ). `kind`: `REGULATORY`, `FRAUD`, `FRICTION`. |
| **Policy Pack** | Tham số pháp lý/nghiệp vụ có phiên bản, ví dụ ngưỡng sinh trắc học 10.000.000 đ/lần. Luật tham chiếu bằng `{"param": "…"}`. |
| **Invariant** | Điều phải luôn đúng với mọi giao dịch, ví dụ `INV-AUTH-01`: giao dịch vượt ngưỡng phải có sinh trắc học. Z3 chứng minh hoặc trả phản ví dụ. |
| **Kiểm chứng** (VC-01…07) | Schema, luật chết, vi phạm invariant, luật thừa, xung đột, semantic diff. Kết luận `PASS` / `FAIL` / `UNKNOWN`. |
| **L_net** | Tổn thất ròng (đ) = gian lận lọt + chi phí xét duyệt + tổn thất do làm phiền khách hợp lệ. Càng thấp càng tốt. |
| **Phiên sandbox** | Không gian làm việc riêng, tự xóa sau 3 ngày không hoạt động. `session_id` đóng vai trò khóa truy cập. |

## Quy ước dữ liệu

- **Tiền là số nguyên VNĐ** (`int`), không có phần thập phân. Ví dụ `10000001` = 10.000.001 đ.
- **Tỷ lệ là basis point** (`int`, 10.000 bp = 100%), đặt tên đuôi `_bp`. Ví dụ `recall_amount_bp: 1996` = 19,96%.
- **Thông điệp cho người dùng** nằm ở các trường `message_vi`, `note_vi`, `sentence_vi` — tiếng Việt, hiển thị được ngay.
- **Z3 hết thời gian** cho kết luận `UNKNOWN`, không bao giờ được coi là `PASS`.
- **AI không tính tiền, không đếm giao dịch, không kết luận PASS/FAIL.** Mọi con số do interpreter và Z3 tính; \
output AI luôn qua JSON Schema và kiểm chứng lại.

## Lỗi

Mọi lỗi có cùng một dạng:

```json
{"error_code": "VALIDATION_ERROR", "message_vi": "Dữ liệu gửi lên không đúng định dạng.", "details": [...]}
```

| HTTP | `error_code` | Khi nào |
|---|---|---|
| 403 | `FORBIDDEN` | Sửa luật pháp lý bị khóa |
| 404 | `NOT_FOUND`, `NO_DATASET` | Phiên đã hết hạn / không tồn tại; chưa tải CSV |
| 409 | `APPROVAL_BLOCKED`, `ALREADY_DECIDED`, `SHADOW_NOT_ALLOWED` | Phê duyệt khi kiểm chứng FAIL; change set đã quyết định; shadow khi chưa qua kiểm chứng |
| 413 | `VALIDATION_ERROR` | Body quá 64 KB (tải CSV: 2 MB) |
| 422 | `VALIDATION_ERROR` | Sai schema; `details` chỉ ra vị trí |
| 429 | `RATE_LIMITED`, `LLM_QUOTA` | Quá 60 yêu cầu/phút/IP (xem header `Retry-After`); hết hạn mức gọi AI trong ngày |
| 503 | `LLM_UNAVAILABLE` | Dịch vụ AI tạm lỗi — các tác vụ tất định vẫn chạy |

Lưu ý: kết luận `FAIL` của kiểm chứng **không phải lỗi HTTP** — `POST /verify` vẫn trả 200 kèm `verdict: "FAIL"`.

## Giới hạn

| Giới hạn | Giá trị |
|---|---|
| Tần suất | 60 yêu cầu/phút/IP (cửa sổ trượt) |
| Kích thước body | 64 KB; riêng tải CSV 2 MB |
| Số luật mỗi yêu cầu | 50 |
| Độ sâu / số lá của điều kiện | 6 / 20 |
| Thời gian sống của phiên | 3 ngày không hoạt động |
"""


class ErrorResponse(BaseModel):
    """Dạng lỗi chung của mọi endpoint."""

    error_code: str = Field(description="Mã lỗi ổn định, dùng để xử lý trong code.", examples=["VALIDATION_ERROR"])
    message_vi: str = Field(description="Thông điệp tiếng Việt, hiển thị được cho người dùng.",
                            examples=["Dữ liệu gửi lên không đúng định dạng."])
    details: Any = Field(default=None, description="Chi tiết tùy lỗi, ví dụ vị trí trường sai schema.")


def _err(description: str, code: str, message_vi: str, details: Any = None) -> dict[str, Any]:
    return {
        "model": ErrorResponse,
        "description": description,
        "content": {"application/json": {"example": {"error_code": code, "message_vi": message_vi, "details": details}}},
    }


COMMON_ERRORS: dict[int | str, dict[str, Any]] = {
    422: _err("Dữ liệu gửi lên sai schema", "VALIDATION_ERROR", "Dữ liệu gửi lên không đúng định dạng.",
              [{"loc": ["body", "rules", "0", "when"], "type": "missing"}]),
    429: _err("Gọi quá nhanh — đọc header Retry-After", "RATE_LIMITED", "Gọi API quá nhanh. Thử lại sau 12 giây.",
              {"retry_after_s": 12}),
}

SESSION_ERRORS: dict[int | str, dict[str, Any]] = {
    404: _err("Phiên không tồn tại hoặc đã hết hạn", "NOT_FOUND",
              "Không tìm thấy phiên sandbox (có thể đã hết hạn). Bấm \"Vào sandbox\" để tạo phiên mới."),
    **COMMON_ERRORS,
}

_EXAMPLES: dict[str, Any] = json.loads((Path(__file__).with_name("openapi_examples.json")).read_text(encoding="utf-8"))


def ok(name: str, description: str) -> dict[int | str, dict[str, Any]]:
    """Response 200 kèm ví dụ thật (đã cắt gọn) cho decorator route."""
    return {200: {"description": description, "content": {"application/json": {"example": _EXAMPLES[name]}}}}


def example(name: str) -> Any:
    return _EXAMPLES[name]
