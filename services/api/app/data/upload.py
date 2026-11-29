"""FR-S10 — tải CSV giao dịch của người dùng để backtest trong phiên (không lưu lâu).

Định dạng: CSV UTF-8 có đủ các cột đặc trưng của catalog DSL (bảng giao dịch docs/04 mục 3 sau bước features), cộng
tùy chọn `tx_id`, `label` (LEGIT · APP_VICTIM · MULE_LAYER · ATO) và `group` (nhóm tự đặt để phân rã). Kiểm từng ô
theo kiểu/miền của catalog và ràng buộc miền phụ thuộc; sai thì từ chối cả file kèm danh sách lỗi, không đoán.
Tiền là số nguyên VNĐ (chỉ chữ số). Dữ liệu chỉ giữ trong bộ nhớ của tiến trình, tối đa MAX_SESSIONS phiên gần nhất;
máy chủ khởi động lại là mất (người dùng tải lại).
"""

from __future__ import annotations

import csv
import io
import re
import threading
import time
from collections import OrderedDict
from typing import Any

import numpy as np
import pandas as pd

from app.backtest.interpreter import condition_mask, domain_mask, interpret
from app.backtest.metrics import LOSS_LABELS, Assumptions, compute_metrics
from app.dsl.catalog import AUTH, AUTH_LEVELS, CATALOG, DEC, DECISIONS, FIELD_NAMES

MAX_UPLOAD_BYTES = 2 * 1024 * 1024  # đội chốt 29/11: ngoại lệ của trần 64 KB (docs/06 mục 6), chỉ cho route tải CSV
MAX_ROWS = 30_000
MAX_ERRORS = 20
MAX_SESSIONS = 16
LABELS = ("LEGIT", "APP_VICTIM", "MULE_LAYER", "ATO")
_INT = re.compile(r"^\d+$")
_TRUE, _FALSE = {"true", "1", "có", "yes"}, {"false", "0", "không", "no"}

_store: OrderedDict[str, tuple[pd.DataFrame, dict[str, Any]]] = OrderedDict()
_lock = threading.Lock()


class UploadError(Exception):
    def __init__(self, message_vi: str, errors: list[str] | None = None):
        super().__init__(message_vi)
        self.message_vi = message_vi
        self.errors = errors or []


def parse_csv(raw: bytes) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Bytes CSV → DataFrame đúng kiểu catalog. Ném UploadError (kèm tối đa MAX_ERRORS lỗi cụ thể) nếu sai."""
    if len(raw) > MAX_UPLOAD_BYTES:
        raise UploadError(f"File quá lớn (tối đa {MAX_UPLOAD_BYTES // (1024 * 1024)} MB).")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise UploadError("File không phải UTF-8. Lưu lại CSV với mã hóa UTF-8.") from e
    reader = csv.DictReader(io.StringIO(text))
    header = [h.strip() for h in (reader.fieldnames or [])]
    reader.fieldnames = header
    missing = [f for f in FIELD_NAMES if f not in header]
    if missing:
        raise UploadError("Thiếu cột bắt buộc.", [f"Thiếu cột '{m}'." for m in missing][:MAX_ERRORS])
    has_label, has_group, has_id = "label" in header, "group" in header, "tx_id" in header
    ignored = [h for h in header if h not in FIELD_NAMES and h not in ("label", "group", "tx_id")]

    cols: dict[str, list[Any]] = {f: [] for f in FIELD_NAMES}
    labels: list[str] = []
    groups: list[str] = []
    ids: list[str] = []
    errors: list[str] = []
    n = 0
    for n, row in enumerate(reader, start=1):
        if n > MAX_ROWS:
            raise UploadError(f"Quá {MAX_ROWS:,} dòng.".replace(",", "."))
        line = n + 1  # dòng 1 là tiêu đề
        for name in FIELD_NAMES:
            f, v = CATALOG[name], (row.get(name) or "").strip()
            if f.type == "int":
                if not _INT.match(v):
                    errors.append(f"Dòng {line}, cột '{name}': '{v}' không phải số nguyên không âm (tiền ghi chữ số, không dấu chấm).")
                    val = 0
                else:
                    val = int(v)
                    if not f.lo <= val <= f.hi:
                        errors.append(f"Dòng {line}, cột '{name}': {val} ngoài miền {f.lo}–{f.hi}.")
            elif f.type == "bool":
                low = v.lower()
                if low not in _TRUE | _FALSE:
                    errors.append(f"Dòng {line}, cột '{name}': '{v}' không phải true/false.")
                val = low in _TRUE
            else:
                if v not in f.values:
                    errors.append(f"Dòng {line}, cột '{name}': '{v}' không thuộc {', '.join(f.values)}.")
                val = v
            cols[name].append(val)
        if has_label:
            lab = (row.get("label") or "").strip()
            if lab not in LABELS:
                errors.append(f"Dòng {line}, cột 'label': '{lab}' không thuộc {', '.join(LABELS)}.")
            labels.append(lab)
        if has_group:
            groups.append((row.get("group") or "").strip()[:40] or "(trống)")
        if has_id:
            ids.append((row.get("tx_id") or "").strip()[:40])
        if len(errors) >= MAX_ERRORS:
            raise UploadError("Dữ liệu có lỗi; sửa rồi tải lại.", errors[:MAX_ERRORS])
    if n == 0:
        raise UploadError("File không có dòng dữ liệu nào.")
    if errors:
        raise UploadError("Dữ liệu có lỗi; sửa rồi tải lại.", errors)

    df = pd.DataFrame({name: pd.Series(cols[name], dtype="int64" if CATALOG[name].type == "int" else "bool" if CATALOG[name].type == "bool" else "object")
                       for name in FIELD_NAMES})
    bad = np.flatnonzero(~domain_mask(df))
    if len(bad):
        raise UploadError("Một số dòng mâu thuẫn ràng buộc miền (ví dụ tổng chi trong ngày nhỏ hơn số tiền).",
                          [f"Dòng {i + 2}: vi phạm ràng buộc miền (docs/02 mục 1)." for i in bad[:MAX_ERRORS]])
    df["tx_id"] = ids if has_id else [f"U{i + 1:06d}" for i in range(len(df))]
    df["label"] = labels if has_label else "UNLABELED"
    df["scenario"] = groups if has_group else "UPLOAD"
    df["day"] = 1
    meta = {"rows": len(df), "labeled": has_label, "grouped": has_group, "ignored_columns": ignored,
            "amount_total": int(df["amount"].sum()), "uploaded_at": int(time.time())}
    if has_label:
        meta["label_counts"] = {k: int(v) for k, v in df["label"].value_counts().items()}
    return df, meta


def put(sid: str, df: pd.DataFrame, meta: dict[str, Any]) -> None:
    with _lock:
        _store[sid] = (df, meta)
        _store.move_to_end(sid)
        while len(_store) > MAX_SESSIONS:
            _store.popitem(last=False)


def get(sid: str) -> tuple[pd.DataFrame, dict[str, Any]] | None:
    with _lock:
        return _store.get(sid)


def drop(sid: str) -> bool:
    with _lock:
        return _store.pop(sid, None) is not None


def analyze(df: pd.DataFrame, rules: list[dict[str, Any]], pack: dict[str, Any], a: Assumptions) -> dict[str, Any]:
    """Chạy bộ luật trên dữ liệu tải lên. Có nhãn → đủ chỉ số L_net; không nhãn → phân bố quyết định, xác thực, vi phạm quy định."""
    started = time.perf_counter_ns()
    out = interpret(rules, df, pack["params"], with_matched=True)
    dec, auth = out["decision"].to_numpy(), out["auth"].to_numpy()
    amount = df["amount"]

    exposure = []
    for inv in pack["invariants"]:
        scope = condition_mask(inv["when"], df, pack["params"])
        bad = scope & (auth < AUTH[inv["level"]] if inv["type"] == "AUTH_AT_LEAST" else dec > DEC[inv["level"]])
        exposure.append({"invariant": inv["id"], "count": int(bad.sum()), "amount_sum": int(amount[bad].sum())})

    hits: dict[str, int] = {}
    for m in out["matched"]:
        for rid in m:
            hits[rid] = hits.get(rid, 0) + 1

    result: dict[str, Any] = {
        "rows": len(df),
        "decisions": {name: int((dec == DEC[name]).sum()) for name in DECISIONS},
        "auth": {name: int((auth == AUTH[name]).sum()) for name in AUTH_LEVELS},
        "compliance_exposure": exposure,
        "valid": all(e["count"] == 0 for e in exposure),
        "rules_hit": [{"rule_id": k, "count": v} for k, v in sorted(hits.items(), key=lambda kv: -kv[1])],
    }
    if (df["label"] != "UNLABELED").all():
        m = compute_metrics(df, out, pack, a)
        result["metrics"] = {k: m[k] for k in ("l_net", "fn_loss", "review_cost", "churn_loss", "loss_total", "prevented",
                                               "loss_count", "loss_stopped_count", "fp_hold", "fp_block", "fp_rate_bp",
                                               "friction_biometric", "friction_otp", "mule_flow_stopped", "mule_flow_total")}
        result["by_group"] = {k: {kk: v[kk] for kk in ("count", "l_net", "fn_loss", "loss_total", "fp_hold", "fp_block")}
                              for k, v in m["by_scenario"].items()}
        result["loss_labels"] = list(LOSS_LABELS)
    result["ms"] = (time.perf_counter_ns() - started) // 1_000_000
    return result


def template_csv(sample: pd.DataFrame) -> str:
    """File mẫu: đủ cột bắt buộc + label + group, vài dòng lấy từ dữ liệu tổng hợp."""
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["tx_id", *FIELD_NAMES, "label", "group"])
    for _, r in sample.iterrows():
        w.writerow([r["tx_id"], *[str(r[f]).lower() if CATALOG[f].type == "bool" else r[f] for f in FIELD_NAMES], r["label"], r["scenario"]])
    return buf.getvalue()
