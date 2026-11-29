#!/usr/bin/env python3
"""RingForge CI — kiểm chứng bộ luật rủi ro trong pull request (luật như code).

Gọi API công khai của RingForge (không cần phiên, không gọi AI):
  POST /verify   — Z3 kiểm bộ luật với Policy Pack, trả phản ví dụ + số giao dịch rơi vào vùng lỗi
  POST /backtest — tổn thất ròng L_net trên dữ liệu tổng hợp
  POST /redteam  — thư viện thủ đoạn né luật: bao nhiêu thủ đoạn lọt

Ghi báo cáo Markdown (dùng làm bình luận PR / job summary) và trả mã thoát:
  0 = PASS hoặc PASS_WITH_WARNINGS · 1 = FAIL hoặc UNKNOWN (Z3 hết thời gian không bao giờ coi là PASS) · 2 = lỗi gọi API/đầu vào.

Chỉ dùng thư viện chuẩn Python 3.9+. Ví dụ:
  python tools/ringforge_check.py --api https://ringforge-api.onrender.com \
      --rules examples/policy-repo/rules --pack examples/policy-repo/policy_pack.json \
      --base-rules base/examples/policy-repo/rules --report report.md
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

# Trường hiển thị trong phản ví dụ (đủ để người đọc PR hình dung giao dịch).
CX_FIELDS = {
    "amount": ("Số tiền", "vnd"),
    "daily_total_after": ("Tổng chi trong ngày", "vnd"),
    "channel": ("Kênh", "str"),
    "hour": ("Giờ", "hour"),
    "sender_account_age_days": ("Tuổi tài khoản gửi (ngày)", "int"),
    "receiver_account_age_days": ("Tuổi tài khoản nhận (ngày)", "int"),
    "receiver_is_familiar": ("Người nhận quen", "bool"),
    "receiver_is_verified_merchant": ("Merchant đã xác minh", "bool"),
}
CHANNEL_VI = {"P2P": "chuyển tiền cá nhân", "MERCHANT_QR": "thanh toán QR", "BILL": "thanh toán hóa đơn",
              "TOPUP": "nạp tiền điện thoại", "WITHDRAW": "rút tiền"}
VERDICT_VI = {"PASS": "✅ ĐẠT", "PASS_WITH_WARNINGS": "✅ ĐẠT (có cảnh báo)", "FAIL": "❌ KHÔNG ĐẠT", "UNKNOWN": "⚠️ CHƯA KẾT LUẬN ĐƯỢC"}


def vnd(n: int) -> str:
    return f"{n:,}".replace(",", ".") + " đ"


def signed_vnd(n: int) -> str:
    return ("+" if n > 0 else "−" if n < 0 else "±") + vnd(abs(n))


def num(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def signed_int(n: int) -> str:
    return ("+" if n > 0 else "−" if n < 0 else "±") + num(abs(n))


# ---------- đầu vào ----------


def load_rules(path: str) -> list[dict[str, Any]]:
    """Một file (danh sách luật, {"rules": [...]} hoặc file xuất của RingForge) hoặc một thư mục *.json (mỗi file một luật/danh sách)."""
    p = Path(path)
    files = sorted(p.glob("*.json")) if p.is_dir() else [p]
    rules: list[dict[str, Any]] = []
    for f in files:
        data = json.loads(f.read_text(encoding="utf-8"))
        if isinstance(data, dict) and "rules" in data:
            data = data["rules"]
        rules += data if isinstance(data, list) else [data]
    return rules


def load_pack(path: str | None) -> dict[str, Any] | None:
    if not path:
        return None
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return data.get("policy_pack", data) if isinstance(data, dict) else data


def call(api: str, path: str, body: dict[str, Any], retries: int = 4) -> dict[str, Any]:
    """POST JSON; thử lại khi máy chủ đang khởi động (gói miễn phí ngủ) hoặc lỗi mạng tạm thời."""
    req = urllib.request.Request(f"{api.rstrip('/')}{path}", data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "ringforge-ci/1"})
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=120) as res:
                return json.loads(res.read().decode())
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503, 504) or attempt == retries:
                detail = e.read().decode(errors="replace")[:500]
                raise SystemExit(f"API {path} trả HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt == retries:
                raise SystemExit(f"Không gọi được API {path}: {e}") from e
        time.sleep(min(30, 5 * (attempt + 1)))
    raise SystemExit("unreachable")


# ---------- báo cáo ----------


def fmt_cx(cx: dict[str, Any]) -> str:
    parts = []
    for k, (label, kind) in CX_FIELDS.items():
        if k not in cx:
            continue
        v = cx[k]
        text = vnd(v) if kind == "vnd" else f"{v:02d}:00" if kind == "hour" else ("có" if v else "không") if kind == "bool" \
            else CHANNEL_VI.get(v, v) if kind == "str" else str(v)
        parts.append(f"{label}: **{text}**")
    return " · ".join(parts)


def verify_section(rep: dict[str, Any]) -> list[str]:
    verdict = rep.get("verdict", "UNKNOWN")
    n_rules = len(rep.get("rules_vi", {})) or len(rep.get("checked", {}).get("rules", []))
    ms = num(rep.get("ms", 0))
    lines = [f"**Kết luận kiểm chứng: {VERDICT_VI.get(verdict, verdict)}** · {n_rules} luật · Z3 {ms} ms"]
    errors = [c for c in rep.get("checks", []) if c.get("severity") == "ERROR" or c.get("status") in ("VIOLATED", "UNKNOWN")]
    warns = [c for c in rep.get("checks", []) if c.get("severity") == "WARN"]
    if errors:
        lines += ["", "### Vi phạm / lỗi chặn merge", ""]
        for c in errors:
            head = c.get("invariant") or c.get("code")
            lines.append(f"- **{head}** — {c.get('message_vi', '')}")
            if c.get("counterexample"):
                lines.append(f"  - Phản ví dụ (Z3 tìm ra): {fmt_cx(c['counterexample'])}")
            g = c.get("grounding")
            if g:
                note = g.get("note_vi") or (num(g.get("tx_count", 0)) + " giao dịch · " + vnd(g.get("amount_sum", 0)))
                lines.append(f"  - Trong dữ liệu: {note}")
    if warns:
        lines += ["", "### Cảnh báo (không chặn merge)", ""]
        lines += [f"- {c.get('code')}: {c.get('message_vi', '')}" for c in warns]
    return lines


def backtest_rows(head: dict[str, Any], base: dict[str, Any] | None) -> list[str]:
    h = head["result"]
    b = base["result"] if base else None
    label_base = "Nhánh gốc" if base else "Bộ luật seed"
    b = b or {**head.get("baseline_seed", {})}
    rows = [
        ("Tổn thất ròng L_net", "l_net", True),
        ("Tiền gian lận lọt", "fn_loss", True),
        ("Giao dịch thật bị giữ/chặn", None, False),
        ("Giao dịch thật phải sinh trắc học", "friction_biometric", False),
    ]
    lines = ["", "### Tác động trên 6 ngày dữ liệu tổng hợp (backtest)", "", f"| Chỉ số | {label_base} | PR này | Chênh |", "|---|---:|---:|---:|"]
    for name, key, money in rows:
        if key is None:
            hv = h["fp_hold"] + h["fp_block"]
            bv = b.get("fp_hold", 0) + b.get("fp_block", 0)
        else:
            hv, bv = h.get(key), b.get(key)
            if hv is None or bv is None:
                continue
        d = hv - bv
        show = vnd if money else num
        lines.append(f"| {name} | {show(bv)} | {show(hv)} | {signed_vnd(d) if money else signed_int(d)} |")
    return lines


def redteam_rows(head: dict[str, Any], base: dict[str, Any] | None) -> list[str]:
    h = head["summary"]
    lines = ["", f"### Thử phá luật ({h['tactics']} thủ đoạn né luật trong thư viện)", ""]
    if base:
        b = base["summary"]
        lines += ["| | Nhánh gốc | PR này |", "|---|---:|---:|",
                  f"| Thủ đoạn lọt hoàn toàn | {b['evaded']} | {h['evaded']} |",
                  f"| Tiền nạn nhân lọt | {vnd(b['fn_loss_total'])} | {vnd(h['fn_loss_total'])} |"]
    else:
        lines.append(f"Lọt hoàn toàn **{h['evaded']}/{h['tactics']}** thủ đoạn · tiền nạn nhân lọt **{vnd(h['fn_loss_total'])}**.")
    evaded = [t["name"] for t in head["tactics"] if t["result"]["verdict"] == "EVADED"]
    if evaded:
        lines.append("")
        lines.append("Còn lọt: " + "; ".join(evaded) + ".")
    return lines


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="RingForge CI: kiểm chứng bộ luật rủi ro trong pull request")
    ap.add_argument("--api", required=True, help="URL API RingForge, ví dụ https://ringforge-api.onrender.com")
    ap.add_argument("--rules", required=True, help="File hoặc thư mục luật (JSON) của nhánh PR")
    ap.add_argument("--pack", help="Policy Pack JSON (bỏ trống = Policy Pack seed của RingForge)")
    ap.add_argument("--base-rules", help="Luật của nhánh gốc để so sánh tác động (bỏ trống = so với bộ luật seed)")
    ap.add_argument("--report", help="Ghi báo cáo Markdown vào file này (mặc định in ra màn hình)")
    ap.add_argument("--no-redteam", action="store_true", help="Bỏ phần thử phá luật")
    args = ap.parse_args(argv)

    try:
        rules = load_rules(args.rules)
        pack = load_pack(args.pack)
        base_rules = load_rules(args.base_rules) if args.base_rules else None
    except (OSError, json.JSONDecodeError) as e:
        print(f"Không đọc được đầu vào: {e}", file=sys.stderr)
        return 2

    body = {"rules": rules, "include_seed_rules": False, "policy_pack": pack}
    rep = call(args.api, "/verify", body)
    lines = ["## RingForge — kiểm chứng bộ luật", ""] + verify_section(rep)
    verdict = rep.get("verdict", "UNKNOWN")

    if verdict != "FAIL" or rep.get("rules_vi"):  # luật hợp lệ cú pháp thì vẫn đo tác động, kể cả khi vi phạm
        bt = call(args.api, "/backtest", body)
        bt_base = call(args.api, "/backtest", {**body, "rules": base_rules}) if base_rules is not None else None
        if "result" in bt and (bt_base is None or "result" in bt_base):
            lines += backtest_rows(bt, bt_base)
        if not args.no_redteam:
            rt = call(args.api, "/redteam", body)
            rt_base = call(args.api, "/redteam", {**body, "rules": base_rules}) if base_rules is not None else None
            if "summary" in rt and (rt_base is None or "summary" in rt_base):
                lines += redteam_rows(rt, rt_base)

    lines += ["", "<sub>Dữ liệu tổng hợp · số do hệ thống tính (Z3 + backtest), không do AI · "
              "[RingForge](https://github.com/VietDSK6/ringforge)</sub>", ""]
    text = "\n".join(lines)
    if args.report:
        Path(args.report).write_text(text, encoding="utf-8")
    print(text)
    return 0 if verdict in ("PASS", "PASS_WITH_WARNINGS") else 1


if __name__ == "__main__":
    sys.exit(main())
