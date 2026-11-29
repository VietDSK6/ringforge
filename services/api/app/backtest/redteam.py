"""Red team (FR-S7, docs/05 mục 7): mô phỏng một thủ đoạn né luật trên dữ liệu tổng hợp rồi đo bộ luật chặn được gì.

Thủ đoạn chỉ là THAM SỐ có biên (TacticParams). Code tất định sinh giao dịch tấn công, chèn vào lịch sử của các tài
khoản liên quan, tính đặc trưng chống leakage (app/data/features.py) và chạy đúng interpreter của backtest. Mọi con số
tiền do hệ thống tính (CLAUDE.md quy tắc 2); AI (task T5) chỉ đề xuất tham số. Tiền là int VNĐ, tỷ lệ là basis points.

Mô hình [GL]:
- APP_SCAM: nạn nhân (người dùng có sẵn trong dữ liệu) bị lừa chuyển cho tài khoản nhận của kẻ gian (mule); mule
  chuyển tiếp một phần sang kênh rút. Khoản nạn nhân → mule mang tổn thất (APP_VICTIM); khoản chuyển tiếp là dòng
  tiền mule (MULE_LAYER), báo riêng như backtest.
- ATO: tài khoản ngủ đông bị chiếm, kẻ gian rút sang tài khoản nhận của mình (ATO mang tổn thất).
- "Làm quen trước" (warmup_transfers) = số lần đã chuyển giữa hai bên trước kỳ dữ liệu; ≥ 3 thì người nhận "quen".
- Tấn công diễn ra ngày 3 (trong khoảng backtest 1–6), giờ bắt đầu theo tham số.
"""

from __future__ import annotations

import time
from functools import lru_cache
from typing import Any, Literal

import numpy as np
import pandas as pd
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt

from app.backtest.interpreter import domain_mask, interpret
from app.backtest.metrics import Assumptions
from app.data.features import DAY, Account, compute_features
from app.data.scenarios import START, World, build_world
from app.dsl.catalog import AUTH, DEC

ATTACK_DAY = 3
LOSS_LABELS = ("APP_VICTIM", "ATO")
SAMPLE_COLS = (
    "amount", "channel", "hour", "daily_total_after", "is_new_device", "sender_account_age_days", "sender_dormant_days",
    "sender_distinct_inbound_60m", "sender_outbound_ratio_60m_pct", "receiver_account_age_days", "receiver_is_familiar",
    "receiver_is_verified_merchant", "receiver_distinct_senders_60m",
)
DEC_NAME = {v: k for k, v in DEC.items()}


class TacticParams(BaseModel):
    """Tham số một thủ đoạn. Biên chặt để mô phỏng luôn hợp lệ với miền của catalog DSL."""

    model_config = ConfigDict(extra="forbid")
    kind: Literal["APP_SCAM", "ATO"]
    n_victims: StrictInt = Field(ge=1, le=20, description="Số nạn nhân (APP_SCAM) hoặc số tài khoản bị chiếm (ATO)")
    amount_per_tx: StrictInt = Field(ge=50_000, le=50_000_000, description="Số tiền mỗi lệnh (đ)")
    txs_per_victim: StrictInt = Field(ge=1, le=5, description="Số lệnh mỗi nạn nhân/tài khoản bị chiếm")
    gap_minutes: StrictInt = Field(ge=0, le=720, description="Khoảng cách giữa hai lệnh liên tiếp đổ vào cùng một tài khoản nhận")
    n_receivers: StrictInt = Field(ge=1, le=10, description="Số tài khoản nhận của kẻ gian")
    receiver_age_days: StrictInt = Field(ge=0, le=3650, description="Tuổi tài khoản nhận (mua lại tài khoản cũ thì lớn)")
    warmup_transfers: StrictInt = Field(ge=0, le=5, description="Số lần chuyển nhỏ trước đó giữa hai bên (≥ 3 = người nhận quen)")
    hour: StrictInt = Field(ge=0, le=23, description="Giờ bắt đầu (giờ Việt Nam)")
    new_device: StrictBool = Field(description="ATO: kẻ gian dùng thiết bị mới. APP_SCAM: không dùng (nạn nhân tự chuyển)")
    dormant_days: StrictInt = Field(ge=0, le=400, description="ATO: số ngày tài khoản bị chiếm không hoạt động")
    forward_delay_minutes: StrictInt = Field(ge=0, le=1440, description="Tài khoản nhận giữ tiền bao lâu rồi mới chuyển tiếp")
    forward_share_pct: StrictInt = Field(ge=0, le=100, description="Phần trăm tiền chuyển tiếp (0 = không chuyển)")
    cashout_channel: Literal["P2P", "WITHDRAW", "MERCHANT_QR"]


# Thư viện thủ đoạn cố định — chạy được không cần AI, và là mốc để AI tìm khe hở mới.
LIBRARY: list[dict[str, Any]] = [
    {"id": "LIB-1", "name": "Gom tiền nhanh vào mule mới mở", "rationale_vi": "Thủ đoạn gốc như trong dữ liệu: nhiều nạn nhân chuyển "
     "vào vài tài khoản mới mở trong một buổi tối, mule chuyển đi gần hết ngay.",
     "params": {"kind": "APP_SCAM", "n_victims": 10, "amount_per_tx": 7_000_000, "txs_per_victim": 1, "gap_minutes": 4,
                "n_receivers": 2, "receiver_age_days": 3, "warmup_transfers": 0, "hour": 20, "new_device": False,
                "dormant_days": 0, "forward_delay_minutes": 10, "forward_share_pct": 100, "cashout_channel": "P2P"}},
    {"id": "LIB-2", "name": "Giãn thời gian ra ngoài cửa sổ 60 phút", "rationale_vi": "Mỗi tài khoản nhận chỉ nhận một khoản mỗi "
     "70 phút, nên số người chuyển vào trong 60 phút không bao giờ đủ ngưỡng.",
     "params": {"kind": "APP_SCAM", "n_victims": 8, "amount_per_tx": 7_000_000, "txs_per_victim": 1, "gap_minutes": 70,
                "n_receivers": 2, "receiver_age_days": 3, "warmup_transfers": 0, "hour": 18, "new_device": False,
                "dormant_days": 0, "forward_delay_minutes": 10, "forward_share_pct": 100, "cashout_channel": "P2P"}},
    {"id": "LIB-3", "name": "Giữ tiền 90 phút rồi mới chuyển", "rationale_vi": "Mule không chuyển ngay mà chờ hết cửa sổ 60 phút, "
     "nên tỷ lệ chuyển ra/nhận vào trong 60 phút bằng 0.",
     "params": {"kind": "APP_SCAM", "n_victims": 10, "amount_per_tx": 7_000_000, "txs_per_victim": 1, "gap_minutes": 4,
                "n_receivers": 2, "receiver_age_days": 3, "warmup_transfers": 0, "hour": 20, "new_device": False,
                "dormant_days": 0, "forward_delay_minutes": 90, "forward_share_pct": 100, "cashout_channel": "WITHDRAW"}},
    {"id": "LIB-4", "name": "Dùng tài khoản nhận lâu năm (mua lại)", "rationale_vi": "Mua lại tài khoản đã mở từ lâu để vượt các "
     "điều kiện về tài khoản mới mở.",
     "params": {"kind": "APP_SCAM", "n_victims": 10, "amount_per_tx": 7_000_000, "txs_per_victim": 1, "gap_minutes": 4,
                "n_receivers": 2, "receiver_age_days": 900, "warmup_transfers": 0, "hour": 20, "new_device": False,
                "dormant_days": 0, "forward_delay_minutes": 10, "forward_share_pct": 100, "cashout_channel": "P2P"}},
    {"id": "LIB-5", "name": "Làm quen trước (việc nhẹ lương cao)", "rationale_vi": "Cho nạn nhân chuyển vài khoản nhỏ trước để "
     "người nhận thành \"quen\", rồi mới lừa chuyển khoản lớn sát ngưỡng sinh trắc học.",
     "params": {"kind": "APP_SCAM", "n_victims": 6, "amount_per_tx": 9_500_000, "txs_per_victim": 1, "gap_minutes": 30,
                "n_receivers": 2, "receiver_age_days": 20, "warmup_transfers": 3, "hour": 21, "new_device": False,
                "dormant_days": 0, "forward_delay_minutes": 10, "forward_share_pct": 100, "cashout_channel": "P2P"}},
    {"id": "LIB-6", "name": "Rút qua merchant QR đã xác minh", "rationale_vi": "Mule chi tiền bằng thanh toán QR nhỏ ở một merchant "
     "đã xác minh do kẻ gian kiểm soát, đi qua luật miễn xác thực cho thanh toán nhỏ.",
     "params": {"kind": "APP_SCAM", "n_victims": 8, "amount_per_tx": 5_000_000, "txs_per_victim": 1, "gap_minutes": 5,
                "n_receivers": 2, "receiver_age_days": 5, "warmup_transfers": 0, "hour": 20, "new_device": False,
                "dormant_days": 0, "forward_delay_minutes": 15, "forward_share_pct": 40, "cashout_channel": "MERCHANT_QR"}},
    {"id": "LIB-7", "name": "Chiếm tài khoản ngủ đông, rút ban ngày", "rationale_vi": "Chiếm tài khoản lâu không dùng nhưng rút "
     "vào giờ hành chính thay vì nửa đêm, mỗi lệnh dưới ngưỡng sinh trắc học.",
     "params": {"kind": "ATO", "n_victims": 3, "amount_per_tx": 8_000_000, "txs_per_victim": 2, "gap_minutes": 20,
                "n_receivers": 2, "receiver_age_days": 30, "warmup_transfers": 0, "hour": 14, "new_device": True,
                "dormant_days": 150, "forward_delay_minutes": 30, "forward_share_pct": 100, "cashout_channel": "WITHDRAW"}},
]


@lru_cache(maxsize=1)
def _world() -> World:
    """Thế giới seed (tài khoản, quan hệ trước kỳ, giao dịch gốc). Tất định; chỉ đọc, không sửa."""
    return build_world()


def _rng(params: TacticParams) -> np.random.Generator:
    # Tất định theo tham số: cùng thủ đoạn → cùng giao dịch → cùng kết quả.
    key = sum((i + 1) * ord(ch) for i, ch in enumerate(params.model_dump_json()))
    return np.random.default_rng(20261203 + key)


def simulate(params: TacticParams) -> tuple[pd.DataFrame, dict[str, Account], dict[tuple[str, str], int]]:
    """Sinh giao dịch tấn công + lịch sử liên quan. Trả (raw, accounts, prior_pairs) cho compute_features."""
    w = _world()
    rng = _rng(params)
    ri = lambda lo, hi: int(rng.integers(lo, hi + 1))  # noqa: E731
    base = START + (ATTACK_DAY - 1) * DAY + params.hour * 3600
    accounts: dict[str, Account] = {}
    prior: dict[tuple[str, str], int] = {}
    txs: list[dict[str, Any]] = []

    def add(ts: int, s: str, r: str, amount: int, channel: str, label: str) -> None:
        acc = accounts.get(s) or w.accounts[s]
        txs.append({"ts": ts, "sender_id": s, "receiver_id": r, "amount": int(amount), "channel": channel,
                    "is_new_device": acc.is_new_device(ts), "sender_kyc_level": acc.kyc, "label": label, "attack": True})

    receivers = []
    for i in range(params.n_receivers):
        rid = f"RTR{i + 1:02d}"
        age = params.receiver_age_days
        accounts[rid] = Account(rid, base - age * DAY - ri(0, 3600), "BASIC" if age < 30 else "FULL", False, None)
        receivers.append(rid)

    if params.cashout_channel == "P2P":
        accounts["RTL2"] = Account("RTL2", base - 2 * DAY, "BASIC", False, None)
        cashout = ["RTL2"]
    elif params.cashout_channel == "MERCHANT_QR":
        accounts["RTSHOP"] = Account("RTSHOP", base - 400 * DAY, "FULL", True, None)  # merchant đã xác minh do kẻ gian kiểm soát
        cashout = ["RTSHOP"]
    else:
        cashout = [f"K0{i}" for i in range(1, 9)]

    if params.kind == "APP_SCAM":
        pool = [u for u in w.users if w.accounts[u].kyc == "FULL"]
        senders = [pool[int(i)] for i in rng.choice(len(pool), params.n_victims, replace=False)]
        label = "APP_VICTIM"
    else:
        senders = []
        for i in range(params.n_victims):
            sid = f"RTV{i + 1:02d}"
            last = base - params.dormant_days * DAY - ri(0, 3600)
            acc = Account(sid, last - ri(400, 1500) * DAY, "FULL", False, last)
            if params.new_device:
                acc.device_changes.append(base - ri(300, 1800))
            accounts[sid] = acc
            senders.append(sid)
        label = "ATO"

    clock = {r: base + i * ri(60, 300) for i, r in enumerate(receivers)}
    inflow: list[tuple[int, str, int]] = []
    for k, s in enumerate(senders):
        r = receivers[k % len(receivers)]
        if params.warmup_transfers:
            prior[(s, r)] = params.warmup_transfers
        for _ in range(params.txs_per_victim):
            ts = clock[r]
            add(ts, s, r, params.amount_per_tx, "P2P", label)
            inflow.append((ts, r, params.amount_per_tx))
            clock[r] = ts + params.gap_minutes * 60 + ri(0, 59)

    if params.forward_share_pct:
        for ts, r, amount in inflow:
            fwd = amount * params.forward_share_pct // 100
            if fwd >= 1:
                to = cashout[ri(0, len(cashout) - 1)]
                add(ts + params.forward_delay_minutes * 60 + ri(1, 59), r, to, fwd, params.cashout_channel, "MULE_LAYER")

    involved = set(senders) | set(receivers) | set(cashout)
    background = [
        {k: t[k] for k in ("ts", "sender_id", "receiver_id", "amount", "channel", "is_new_device", "sender_kyc_level", "label")}
        | {"attack": False}
        for t in w.txs
        if t["sender_id"] in involved or t["receiver_id"] in involved
    ]
    raw = pd.DataFrame(background + txs)
    raw["tx_id"] = [f"R{i:06d}" for i in range(len(raw))]
    all_accounts = dict(w.accounts) | accounts
    pairs = dict(w.prior_pairs) | prior
    return raw, all_accounts, pairs


def run_tactic(
    params: TacticParams,
    rules: list[dict[str, Any]],
    pack: dict[str, Any],
    assumptions: Assumptions | None = None,
) -> dict[str, Any]:
    """Mô phỏng một thủ đoạn và chạy bộ luật. Kết quả chỉ gồm số do hệ thống tính."""
    started = time.perf_counter_ns()
    a = assumptions or Assumptions()
    raw, accounts, pairs = simulate(params)
    feat = compute_features(raw, accounts, pairs)
    atk = feat[feat["attack"]].reset_index(drop=True)
    in_domain = bool(domain_mask(atk).all())
    out = interpret(rules, atk, pack["params"], with_matched=True)
    dec = out["decision"].to_numpy()
    amount = atk["amount"]
    loss = atk["label"].isin(LOSS_LABELS).to_numpy()
    mule = (atk["label"] == "MULE_LAYER").to_numpy()
    hold, block = dec == DEC["HOLD"], dec == DEC["BLOCK"]
    stopped = hold | block

    loss_total = int(amount[loss].sum())
    prevented = int(amount[loss & block].sum()) + int(amount[loss & hold].sum()) * a.hold_stop_bp // 10_000
    loss_count, loss_stopped = int(loss.sum()), int((loss & stopped).sum())
    mule_total, mule_stopped = int(amount[mule].sum()), int(amount[mule & stopped].sum())
    if loss_stopped == loss_count and loss_count:
        verdict = "CAUGHT"
    elif loss_stopped or mule_stopped:
        verdict = "PARTIAL"
    else:
        verdict = "EVADED"

    # Luật nào khớp giao dịch tấn công; "stops" = chính luật đó ra quyết định giữ/chặn (không tính nhờ luật khác).
    stops_by_rule = {r["id"]: DEC.get(r["then"].get("decision", "ALLOW"), 0) >= DEC["HOLD"] for r in rules}
    fired: dict[str, dict[str, Any]] = {}
    for m, is_loss in zip(out["matched"], loss):
        for rid in m:
            f = fired.setdefault(rid, {"loss_tx": 0, "mule_tx": 0, "stops": stops_by_rule.get(rid, False)})
            f["loss_tx" if is_loss else "mule_tx"] += 1

    def sample(mask: np.ndarray) -> list[dict[str, Any]]:
        rows = []
        for i in np.flatnonzero(mask)[:2]:
            row = {c: (atk.at[i, c].item() if hasattr(atk.at[i, c], "item") else atk.at[i, c]) for c in SAMPLE_COLS}
            rows.append(row | {"label": atk.at[i, "label"], "decision": DEC_NAME[int(dec[i])], "matched": list(out.at[i, "matched"])})
        return rows

    return {
        "verdict": verdict,
        "loss_total": loss_total,
        "prevented": prevented,
        "fn_loss": loss_total - prevented,
        "loss_count": loss_count,
        "loss_stopped_count": loss_stopped,
        "mule_flow_total": mule_total,
        "mule_flow_stopped": mule_stopped,
        # Yêu cầu xác thực ghi riêng: backtest chỉ tính giữ/chặn là ngăn được tiền (docs/04 mục 6).
        "loss_auth_biometric": int((loss & (out["auth"].to_numpy() == AUTH["BIOMETRIC"])).sum()),
        "rules_fired": [{"rule_id": k} | v for k, v in sorted(fired.items())],
        "samples": {"loss": sample(loss), "mule": sample(mule)},
        "in_domain": in_domain,
        "hold_stop_bp": a.hold_stop_bp,
        "ms": (time.perf_counter_ns() - started) // 1_000_000,
    }
