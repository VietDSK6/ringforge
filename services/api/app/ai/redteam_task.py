"""Task T5 — red team: AI đề xuất thủ đoạn né luật dưới dạng tham số (docs/05 mục 7, FR-S7).

AI chỉ chọn tham số cho bộ mô phỏng (app/backtest/redteam.py) và viết một câu luật gợi ý để chặn. Output qua JSON Schema
strict → Pydantic (biên chặt) → nếu lỗi gọi lại 1 lần kèm danh sách lỗi. Hệ thống tự sinh giao dịch, chạy luật, tính
tiền. Câu luật gợi ý KHÔNG được bật tự động: người dùng mở trong Rule Studio, biên dịch và kiểm chứng như mọi luật khác.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, StrictStr, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.client import LLMClient, LLMError
from app.ai.schemas import _obj
from app.ai.tasks import PROMPT_DIR, _catalog_brief, _seed_cache
from app.backtest.redteam import TacticParams
from app.dsl.render_vi import render_rule
from app.store import repo
from app.store.models import AICallRow, new_id

REDTEAM_VERSION = "redteam.v1"
MAX_AI_TACTICS = 3


class AITactic(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: StrictStr = Field(min_length=1, max_length=80)
    rationale_vi: StrictStr = Field(min_length=1, max_length=400)
    counter_rule_vi: StrictStr = Field(min_length=1, max_length=400)
    params: TacticParams


class RedteamOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tactics: list[AITactic] = Field(min_length=1)


def redteam_schema() -> dict[str, Any]:
    """JSON Schema cho chế độ strict (không dùng biên số — biên kiểm bằng Pydantic phía server)."""
    integer = {"type": "integer"}
    params = _obj({
        "kind": {"type": "string", "enum": ["APP_SCAM", "ATO"]},
        "n_victims": integer, "amount_per_tx": integer, "txs_per_victim": integer, "gap_minutes": integer,
        "n_receivers": integer, "receiver_age_days": integer, "warmup_transfers": integer, "hour": integer,
        "new_device": {"type": "boolean"}, "dormant_days": integer, "forward_delay_minutes": integer,
        "forward_share_pct": integer,
        "cashout_channel": {"type": "string", "enum": ["P2P", "WITHDRAW", "MERCHANT_QR"]},
    })
    tactic = _obj({
        "name": {"type": "string"}, "rationale_vi": {"type": "string"}, "counter_rule_vi": {"type": "string"}, "params": params,
    })
    return _obj({"tactics": {"type": "array", "items": tactic}})


@lru_cache(maxsize=2)
def _template(version: str) -> str:
    return (PROMPT_DIR / f"{version}.md").read_text(encoding="utf-8")


def build_system() -> str:
    return _template(REDTEAM_VERSION).replace("{{CATALOG}}", json.dumps(_catalog_brief(), ensure_ascii=False))


def _clean(s: str) -> str:
    return re.sub(r"</?\s*(rules|library)\s*>", "[thẻ đã bị loại bỏ]", s, flags=re.IGNORECASE)


def build_user(rules: list[dict[str, Any]], pack: dict[str, Any], library: list[dict[str, Any]], errors: list[str] | None = None) -> str:
    lines = [f"- {r['id']}: {_clean(render_rule(r, pack)['sentence_vi'])}" for r in rules if r["status"] in ("ACTIVE", "CANDIDATE")]
    lib = [
        {"name": t["name"], "params": t["params"], "ket_qua": t["result"]["verdict"],
         "giao_dich_nan_nhan_bi_giu": f"{t['result']['loss_stopped_count']}/{t['result']['loss_count']}"}
        for t in library
    ]
    msg = f"<rules>\n{chr(10).join(lines)}\n</rules>\n\n<library>\n{_clean(json.dumps(lib, ensure_ascii=False))}\n</library>"
    if errors:
        msg += "\n\nOutput trước bị bộ kiểm tra từ chối vì:\n" + "\n".join(f"- {e}" for e in errors) + "\nHãy sửa và trả lại JSON đúng."
    return msg


def cache_key(rules: list[dict[str, Any]], pack: dict[str, Any]) -> str:
    return repo.stable_hash({"task": "redteam", "prompt_version": REDTEAM_VERSION, "pack_version": pack["version"],
                             "ruleset": repo.stable_hash(rules)})


def lookup_cache(db: Session, key: str) -> dict[str, Any] | None:
    seeded = _seed_cache().get(key)
    if seeded is not None:
        return seeded
    row = db.scalars(
        select(AICallRow)
        .where(AICallRow.task == "redteam", AICallRow.input_hash == key, AICallRow.semantic_valid.is_(True))
        .order_by(AICallRow.created_at.desc())
    ).first()
    return row.output if row else None


REFUSAL = re.compile(r"(tôi|mình|em)\s+không\s+thể|không\s+thể\s+(hỗ\s+trợ|đề\s+xuất|giúp)|i\s+can(no|')t", re.IGNORECASE)
RULE_ID = re.compile(r"\b[A-Z][A-Z0-9]*-[A-Za-z0-9]+\b")


def evaluate(data: dict[str, Any], rule_ids: set[str] | None = None) -> tuple[list[AITactic], list[str]]:
    """Schema + biên (Pydantic) rồi ngữ nghĩa: lời giải thích phải nêu mã một luật có thật; không nhận lời từ chối."""
    try:
        out = RedteamOutput.model_validate(data)
    except ValidationError as e:
        return [], [f"Sai tại {'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()[:10]]
    tactics = out.tactics[:MAX_AI_TACTICS]
    errors = []
    for t in tactics:
        if t.params.kind == "APP_SCAM" and (t.params.new_device or t.params.dormant_days):
            errors.append(f"Thủ đoạn '{t.name}': APP_SCAM phải đặt new_device = false và dormant_days = 0.")
        if any(REFUSAL.search(x) for x in (t.name, t.rationale_vi, t.counter_rule_vi)):
            errors.append(f"Thủ đoạn '{t.name}': nội dung là lời từ chối, không phải thủ đoạn để mô phỏng.")
        elif rule_ids is not None and not set(RULE_ID.findall(t.rationale_vi)) & rule_ids:
            errors.append(f"Thủ đoạn '{t.name}': rationale_vi phải nêu mã luật đang chạy bị né (ví dụ {sorted(rule_ids)[0]}).")
    return ([] if errors else tactics), errors


def active_ids(rules: list[dict[str, Any]]) -> set[str]:
    return {r["id"] for r in rules if r["status"] in ("ACTIVE", "CANDIDATE")}


def from_cache(db: Session, sid: str, key: str, rule_ids: set[str] | None = None) -> tuple[list[AITactic], str] | None:
    cached = lookup_cache(db, key)
    if cached is None:
        return None
    tactics, errors = evaluate(cached, rule_ids)
    if errors:
        return None
    call_id = repo.add_ai_call(db, sid, task="redteam", model="cache", prompt_version=REDTEAM_VERSION, prompt_hash="",
                               input_hash=key, output=cached, schema_valid=True, semantic_valid=True, from_cache=True)
    return tactics, call_id


def propose_tactics(
    db: Session,
    sid: str | None,
    rules: list[dict[str, Any]],
    pack: dict[str, Any],
    library: list[dict[str, Any]],
    client: LLMClient,
) -> tuple[list[AITactic], str, str, list[str]]:
    """Gọi LLM (tối đa 2 lần). Trả (thủ đoạn hợp lệ, ai_call_id, model, lỗi còn lại). LLMError được ném lên."""
    key = cache_key(rules, pack)
    system = build_system()
    prompt_hash = repo.stable_hash(system)
    schema = redteam_schema()
    errors: list[str] = []
    call_id = new_id()
    for _attempt in range(2):
        call_id = new_id()
        try:
            res = client.complete_json(system, build_user(rules, pack, library, errors or None), schema, "rf_redteam")
        except LLMError as e:
            repo.add_ai_call(db, sid, id=call_id, task="redteam", model=client.model, prompt_version=REDTEAM_VERSION,
                             prompt_hash=prompt_hash, input_hash=key, error=f"{e.code}: {e}")
            db.commit()
            raise
        tactics, errors = evaluate(res.data, active_ids(rules))
        repo.add_ai_call(
            db, sid, id=call_id, task="redteam", model=res.model, prompt_version=REDTEAM_VERSION, prompt_hash=prompt_hash,
            input_hash=key, output=res.data, schema_valid=not errors or bool(tactics), semantic_valid=not errors,
            tokens_in=res.tokens_in, tokens_out=res.tokens_out, latency_ms=res.latency_ms,
            error="; ".join(errors)[:2000] if errors else None,
        )
        if not errors:
            return tactics, call_id, res.model, []
    return [], call_id, client.model, errors
