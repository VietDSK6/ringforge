"""Red team theo phiên (FR-S7): chạy thư viện thủ đoạn né luật + thủ đoạn do AI đề xuất trên bộ luật hiện hành."""

from __future__ import annotations

import time
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.openapi_meta import TAG_PUBLIC, TAG_REDTEAM
from app.ai.client import LLMError, get_client
from app.ai.redteam_task import AITactic, active_ids, cache_key, from_cache, propose_tactics
from app.backtest.metrics import Assumptions
from app.backtest.redteam import LIBRARY, TacticParams, run_tactic
from app.config import settings
from app.store import repo
from app.store.db import get_db

router = APIRouter(prefix="/sessions", tags=[TAG_REDTEAM])
Db = Annotated[Session, Depends(get_db)]

AI_STATUS_VI = {
    "off": "Chưa dùng AI cho lần chạy này.",
    "unavailable": "AI tạm thời không khả dụng; vẫn chạy đủ thư viện thủ đoạn có sẵn.",
    "quota": "Đã hết lượt gọi AI hôm nay cho phiên này; vẫn chạy đủ thư viện thủ đoạn có sẵn.",
    "error": "Gọi AI lỗi; vẫn chạy đủ thư viện thủ đoạn có sẵn.",
    "invalid": "AI trả đề xuất không hợp lệ hai lần nên bị loại; không đoán thay.",
}


class RedteamRequest(BaseModel):
    use_ai: bool = Field(True, description="Cho AI đề xuất thêm tối đa 3 thủ đoạn mới (dùng 1 lượt AI nếu chưa có kết quả đã lưu)")
    assumptions: Assumptions = Field(default_factory=Assumptions)


def _tactic(tid: str, source: str, name: str, rationale: str, counter: str | None, params: TacticParams,
            rules: list[dict[str, Any]], pack: dict[str, Any], a: Assumptions) -> dict[str, Any]:
    return {"id": tid, "source": source, "name": name, "rationale_vi": rationale, "counter_rule_vi": counter,
            "params": params.model_dump(), "result": run_tactic(params, rules, pack, a)}


def _ai(db: Session, sid: str, rules, pack, library) -> tuple[str, list[AITactic], dict[str, Any]]:
    key = cache_key(rules, pack)
    if (hit := from_cache(db, sid, key, active_ids(rules))) is not None:
        return "cache", hit[0], {"ai_call_id": hit[1], "model": "cache"}
    client = get_client()
    if not client.available:
        return "unavailable", [], {}
    if not repo.use_llm_quota(db, sid, settings.llm_session_daily_cap, settings.llm_daily_call_cap):
        return "quota", [], {}
    try:
        tactics, call_id, model, errors = propose_tactics(db, sid, rules, pack, library, client)
    except LLMError:
        return "error", [], {}
    if errors:
        return "invalid", [], {"ai_call_id": call_id, "model": model, "errors": errors}
    return "used", tactics, {"ai_call_id": call_id, "model": model}


@router.post("/{sid}/redteam", summary="Chạy red team", description="Red team: mô phỏng thủ đoạn né luật (thư viện + AI đề xuất) và đo bộ luật chặn được gì.")
def redteam_session(sid: str, req: RedteamRequest, db: Db) -> dict[str, Any]:
    started = time.perf_counter_ns()
    repo.get_session(db, sid)
    pack = repo.current_pack(db, sid)
    rules = repo.current_rules(db, sid)
    a = req.assumptions

    library = [_tactic(t["id"], "library", t["name"], t["rationale_vi"], None, TacticParams(**t["params"]), rules, pack, a)
               for t in LIBRARY]
    status, ai_tactics, info = _ai(db, sid, rules, pack, library) if req.use_ai else ("off", [], {})
    ai = [_tactic(f"AI-{i + 1}", "ai", t.name, t.rationale_vi, t.counter_rule_vi, t.params, rules, pack, a)
          for i, t in enumerate(ai_tactics)]

    tactics = library + ai
    evaded = [t["id"] for t in tactics if t["result"]["verdict"] == "EVADED"]
    repo.audit(db, sid, "ai" if ai else "system", "redteam.run", {
        "ai_status": status, "ai_call_id": info.get("ai_call_id"), "model": info.get("model"),
        "tactics": len(tactics), "evaded": evaded,
    })
    db.commit()
    return {
        "tactics": tactics,
        "ai": {"status": status, "message_vi": AI_STATUS_VI.get(status), **info},
        "summary": {
            "tactics": len(tactics),
            "evaded": len(evaded),
            "partial": sum(t["result"]["verdict"] == "PARTIAL" for t in tactics),
            "caught": sum(t["result"]["verdict"] == "CAUGHT" for t in tactics),
            "fn_loss_total": sum(t["result"]["fn_loss"] for t in tactics),
            "loss_total": sum(t["result"]["loss_total"] for t in tactics),
        },
        "rules_active": sum(r["status"] in ("ACTIVE", "CANDIDATE") for r in rules),
        "ms": (time.perf_counter_ns() - started) // 1_000_000,
    }


# ---------- công khai, không cần phiên (dùng cho CI) ----------

public_router = APIRouter(tags=[TAG_PUBLIC])


class PublicRedteamRequest(BaseModel):
    rules: list[dict[str, Any]] = Field(default_factory=list, max_length=50, description="Luật theo rf-dsl/0.1")
    include_seed_rules: bool = Field(default=True, description="Gộp bộ luật seed; luật gửi lên cùng id sẽ thay luật seed.")
    policy_pack: dict[str, Any] | None = Field(default=None, description="Bỏ trống để dùng Policy Pack seed.")
    assumptions: Assumptions = Field(default_factory=Assumptions)


@public_router.post("/redteam", summary="Red team", description="Red team không cần phiên: chạy thư viện thủ đoạn né luật trên bộ luật gửi lên (không gọi AI).")
def post_redteam(req: PublicRedteamRequest) -> dict[str, Any]:
    from app.data.loader import seed_pack, seed_rules
    from app.dsl.validator import check_pack, check_rules

    started = time.perf_counter_ns()
    pack = seed_pack()
    if req.policy_pack is not None:
        pack, issues = check_pack(req.policy_pack)
        if pack is None:
            return {"error": {"verdict": "FAIL", "checks": [i.to_dict() for i in issues]}}
    rules, issues = check_rules(req.rules, pack)
    if issues:
        return {"error": {"verdict": "FAIL", "checks": [i.to_dict() for i in issues]}}
    if req.include_seed_rules:
        own = {r["id"] for r in rules}
        rules = [r for r in seed_rules() if r["id"] not in own] + rules
    tactics = [_tactic(t["id"], "library", t["name"], t["rationale_vi"], None, TacticParams(**t["params"]), rules, pack, req.assumptions)
               for t in LIBRARY]
    return {
        "tactics": tactics,
        "summary": {
            "tactics": len(tactics),
            "evaded": sum(t["result"]["verdict"] == "EVADED" for t in tactics),
            "partial": sum(t["result"]["verdict"] == "PARTIAL" for t in tactics),
            "caught": sum(t["result"]["verdict"] == "CAUGHT" for t in tactics),
            "fn_loss_total": sum(t["result"]["fn_loss"] for t in tactics),
            "loss_total": sum(t["result"]["loss_total"] for t in tactics),
        },
        "ms": (time.perf_counter_ns() - started) // 1_000_000,
    }
