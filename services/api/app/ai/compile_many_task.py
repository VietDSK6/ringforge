"""FR-C6 — biên dịch MỘT ĐOẠN quy trình tiếng Việt thành nhiều luật DSL (biến thể nhiều luật của task T1).

Cùng guardrail với compile: JSON Schema strict → Pydantic → validator VC-01 từng luật → lỗi thì gọi lại 1 lần kèm danh
sách lỗi. Luật ra ở trạng thái CANDIDATE, chưa lưu: người dùng kiểm chứng cả bộ rồi mới thêm vào phiên.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from pydantic import Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.client import LLMClient, LLMError
from app.ai.schemas import Assumption, RuleOut, _M, _obj, condition_defs, strip_nulls
from app.ai.tasks import PROMPT_DIR, _catalog_brief, _prompt_files, _seed_cache, normalize_text
from app.dsl.render_vi import PARAM_LABELS_VI, render_rule
from app.dsl.validator import check_rules
from app.store import repo
from app.store.models import AICallRow, new_id

VERSION = "compile_many.v1"
MAX_TEXT = 3000
MAX_RULES = 8


class ManyItem(_M):
    rule: RuleOut
    source_text: str = Field(max_length=600)
    assumptions: list[Assumption] = Field(default_factory=list, max_length=10)


class CompileManyOutput(_M):
    status: str = Field(pattern=r"^(OK|NEEDS_CLARIFICATION|OUT_OF_SCOPE)$")
    rules: list[ManyItem] = Field(default_factory=list, max_length=MAX_RULES)
    clarifying_questions: list[str] = Field(default_factory=list, max_length=10)
    unsupported_parts: list[str] = Field(default_factory=list, max_length=10)


def schema(param_names: list[str]) -> dict[str, Any]:
    item = _obj({
        "rule": {"$ref": "#/$defs/RuleOut"},
        "source_text": {"type": "string"},
        "assumptions": {"type": "array", "items": _obj({
            "phrase": {"type": "string"}, "interpretation": {"type": "string"}, "editable": {"type": "boolean"},
        })},
    })
    root = _obj({
        "status": {"type": "string", "enum": ["OK", "NEEDS_CLARIFICATION", "OUT_OF_SCOPE"]},
        "rules": {"type": "array", "items": item},
        "clarifying_questions": {"type": "array", "items": {"type": "string"}},
        "unsupported_parts": {"type": "array", "items": {"type": "string"}},
    })
    return root | {"$defs": condition_defs(param_names)}


@lru_cache(maxsize=2)
def _template() -> str:
    return (PROMPT_DIR / f"{VERSION}.md").read_text(encoding="utf-8")


def build_system(pack: dict[str, Any], rules: list[dict[str, Any]]) -> str:
    _, examples = _prompt_files("compile.v1")
    params = [{"name": k, "value": p["value"], "unit": p["unit"], "label_vi": PARAM_LABELS_VI.get(k, k)} for k, p in pack["params"].items()]
    summary = "\n".join(f"- {r['id']}: {render_rule(r, pack)['sentence_vi']}" for r in rules if r["status"] != "RETIRED")
    shots = "\n\n".join(f"Yêu cầu: {ex['requirement']}\nOutput: {json.dumps(ex['output'], ensure_ascii=False)}" for ex in examples)
    return (_template()
            .replace("{{CATALOG}}", json.dumps(_catalog_brief(), ensure_ascii=False))
            .replace("{{PARAMS}}", json.dumps(params, ensure_ascii=False))
            .replace("{{RULES}}", summary or "(trống)")
            .replace("{{EXAMPLES}}", shots))


def build_user(text: str, errors: list[str] | None = None) -> str:
    safe = re.sub(r"</?\s*user_requirement\s*>", "[thẻ đã bị loại bỏ]", text, flags=re.IGNORECASE)
    msg = f"<user_requirement>{safe}</user_requirement>"
    if errors:
        msg += "\n\nOutput trước bị bộ kiểm tra từ chối vì các lỗi sau. Hãy sửa và trả lại JSON đúng:\n" + "\n".join(f"- {e}" for e in errors)
    return msg


def cache_key(text: str, pack: dict[str, Any], rules: list[dict[str, Any]]) -> str:
    return repo.stable_hash({"task": "compile_many", "prompt_version": VERSION, "text": normalize_text(text).lower(),
                             "pack_version": pack["version"], "ruleset": repo.stable_hash(rules)})


def _first_draft_number(db: Session, sid: str) -> int:
    return int(repo.next_draft_id(db, sid).split("-")[1])


def evaluate(data: dict[str, Any], pack: dict[str, Any], start: int, call_id: str) -> tuple[CompileManyOutput | None, list[dict[str, Any]], list[str]]:
    try:
        out = CompileManyOutput.model_validate(data)
    except ValidationError as e:
        return None, [], [f"Sai schema tại {'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()[:10]]
    if out.status != "OK":
        return out, [], []
    if not out.rules:
        return out, [], ["status = OK nhưng 'rules' rỗng."]
    raw = []
    for i, item in enumerate(out.rules):
        r = item.rule
        raw.append({
            "id": f"DRAFT-{start + i:04d}", "version": 1, "name": r.name[:200] or "Luật mới", "description": r.description,
            "kind": r.kind, "status": "CANDIDATE", "locked": False, "when": strip_nulls(r.when), "then": strip_nulls(r.then),
            "assumptions": [f"'{a.phrase}' = {a.interpretation}" for a in item.assumptions],
            "provenance": {"created_by": "ai_compile", "parent": None, "ai_call_id": call_id},
        })
    clean, issues = check_rules(raw, pack)
    return out, clean, [i.message_vi for i in issues]


@dataclass
class ManyResult:
    status: str
    rules: list[dict[str, Any]] = field(default_factory=list)
    items: list[dict[str, Any]] = field(default_factory=list)  # source_text + assumptions theo từng luật
    clarifying_questions: list[str] = field(default_factory=list)
    unsupported_parts: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    source: str = "ai"
    model: str = ""
    ai_call_id: str | None = None

    def to_dict(self, pack: dict[str, Any]) -> dict[str, Any]:
        d = self.__dict__.copy()
        d["rules"] = [r | {"render": render_rule(r, pack)} | self.items[i] for i, r in enumerate(self.rules)]
        d.pop("items")
        return d


def _result(out: CompileManyOutput, clean: list[dict[str, Any]], **kw: Any) -> ManyResult:
    items = [{"source_text": it.source_text, "assumption_items": [a.model_dump() for a in it.assumptions]} for it in out.rules]
    return ManyResult(out.status, clean, items, out.clarifying_questions, out.unsupported_parts, **kw)


def lookup_cache(db: Session, key: str) -> dict[str, Any] | None:
    seeded = _seed_cache().get(key)
    if seeded is not None:
        return seeded
    row = db.scalars(
        select(AICallRow)
        .where(AICallRow.task == "compile_many", AICallRow.input_hash == key, AICallRow.semantic_valid.is_(True))
        .order_by(AICallRow.created_at.desc())
    ).first()
    return row.output if row else None


def compile_many(db: Session, sid: str, text: str, pack: dict[str, Any], rules: list[dict[str, Any]], client: LLMClient) -> ManyResult:
    key = cache_key(text, pack, rules)
    start = _first_draft_number(db, sid)
    if (cached := lookup_cache(db, key)) is not None:
        call_id = repo.add_ai_call(db, sid, task="compile_many", model="cache", prompt_version=VERSION, prompt_hash="",
                                   input_hash=key, output=cached, schema_valid=True, semantic_valid=True, from_cache=True)
        out, clean, errors = evaluate(cached, pack, start, call_id)
        if out is not None and not errors:
            return _result(out, clean, source="cache", model="cache", ai_call_id=call_id)

    system = build_system(pack, rules)
    prompt_hash = repo.stable_hash(system)
    sch = schema(list(pack["params"]))
    errors: list[str] = []
    call_id = new_id()
    for _attempt in range(2):
        call_id = new_id()
        try:
            res = client.complete_json(system, build_user(text, errors or None), sch, "rf_compile_many")
        except LLMError as e:
            repo.add_ai_call(db, sid, id=call_id, task="compile_many", model=client.model, prompt_version=VERSION,
                             prompt_hash=prompt_hash, input_hash=key, error=f"{e.code}: {e}")
            db.commit()
            raise
        out, clean, errors = evaluate(res.data, pack, start, call_id)
        repo.add_ai_call(db, sid, id=call_id, task="compile_many", model=res.model, prompt_version=VERSION, prompt_hash=prompt_hash,
                         input_hash=key, output=res.data, schema_valid=out is not None, semantic_valid=out is not None and not errors,
                         tokens_in=res.tokens_in, tokens_out=res.tokens_out, latency_ms=res.latency_ms,
                         error="; ".join(errors)[:2000] if errors else None)
        if out is not None and not errors:
            return _result(out, clean, model=res.model, ai_call_id=call_id)
    return ManyResult("INVALID", errors=errors, model=client.model, ai_call_id=call_id)
