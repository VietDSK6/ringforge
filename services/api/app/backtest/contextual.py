"""Chọn một điều kiện trên ngày 1–4, đánh giá một lần trên ngày 5–6."""
from hashlib import sha256

import pandas as pd

from app.backtest.interpreter import ACTIVE_STATUSES, condition_mask, interpret
from app.backtest.metrics import compute_metrics
from app.dsl.catalog import CHANNELS
from app.dsl.render_vi import render_condition
from app.dsl.validator import check_rules
from app.verify.checks import verify_rules
from app.verify.relations import equivalent, selection_equivalent

PASSING = {"PASS", "PASS_WITH_WARNINGS"}
MIN_DISAGREE = 5


def conditions():
    for field, op, values in (
        ("channel", "==", CHANNELS),
        ("receiver_account_age_days", "<", (7, 14, 30, 90)),
        ("amount", ">=", (500_000, 2_000_000, 5_000_000)),
        ("receiver_is_familiar", "==", (True,)),
        ("is_new_device", "==", (True,)),
        ("hour", "between", ([0, 5],)),
    ):
        for value in values:
            yield {"field": field, "op": op, "value": value}


def compile_pair(base, first, second, gate, pack):
    """Xuất cả bộ và delta có thể áp dụng lên đúng bộ gốc."""
    original = {r["id"]: r for r in base}
    sides = [{r["id"]: r for r in rules if r["status"] in ACTIVE_STATUSES} for rules in (first, second)]
    used = set(original) | set(sides[0]) | set(sides[1])
    compiled = {}
    origins = {}
    for rid in sorted(set(sides[0]) | set(sides[1])):
        left, right = (side.get(rid) for side in sides)
        if left and right and left["when"] == right["when"] and left["then"] == right["then"]:
            compiled[rid] = left
            continue
        for index, rule in enumerate((left, right)):
            if rule is None:
                continue
            when = {"all": [gate if index == 0 else {"not": gate}, rule["when"]]}
            empty = equivalent(when, {"const": False}, pack["params"])
            if empty == "UNKNOWN":
                raise ValueError("Z3 chưa kết luận được phạm vi của nhánh.")
            if empty == "YES":
                continue
            target = rid
            if rid in compiled:
                salt = 0
                while target in used:
                    digest = sha256(f"{rid}/{salt}".encode()).hexdigest()[:16]
                    target = f"CTX-{digest}"
                    salt += 1
                used.add(target)
            compiled[target] = rule | {"id": target, "when": when}
            origins[target] = {"source_id": rid, "branch": index}

    items = [{"op": "retire", "rule_id": rid} for rid, r in original.items()
             if r["status"] in ACTIVE_STATUSES and rid not in compiled]
    for rid, rule in compiled.items():
        if original.get(rid) != rule:
            items.append({"op": "replace" if rid in original else "add", "rule": rule})
    if not 1 <= len(items) <= 10:
        raise ValueError("Đề xuất phải có từ 1 đến 10 mục thay đổi.")
    clean, issues = check_rules(list(compiled.values()), pack)
    if issues:
        raise ValueError(issues[0].message_vi)
    return clean, items, origins


def select_contextual(base, pair, pack, df, assumptions):
    part = df[df.day.isin(range(1, 7))]
    train = part.day <= 4
    validate = ~train
    if not train.any() or not validate.any():
        return {"status": "ineligible", "reason_vi": "Thiếu dữ liệu ngày 1–4 hoặc 5–6."}
    outs = [interpret(p, part, pack["params"], with_matched=False) for p in pair]

    def metrics(mask, out):
        result = compute_metrics(part[mask], out[mask], pack, assumptions)
        return {k: result[k] for k in ("l_net", "fn_loss", "fp_hold", "fp_block", "valid", "n_tx")}

    stages = {}
    for name, mask in (("train", train), ("validation", validate)):
        stages[name] = {key: metrics(mask, out) for key, out in zip(("A", "B"), outs)}
    for key, rules in zip(("A", "B"), pair):
        report = verify_rules(rules, pack)
        if report["verdict"] not in PASSING or not all(s[key]["valid"] for s in stages.values()):
            return {"status": "ineligible", "reason_vi": f"Bộ {key} chưa qua kiểm chứng hoặc có vi phạm trên dữ liệu.", "verify": report}
    best = min(stages["validation"][k]["l_net"] for k in ("A", "B"))
    result = {"status": "keep_single", "stages": stages,
              "best": [k for k in ("A", "B") if stages["validation"][k]["l_net"] == best],
              "reason_vi": "Chưa tìm thấy điều kiện đủ mẫu và giảm tổn thất trên ngày 1–4."}
    disagree = outs[0].decision != outs[1].decision

    def counts(mask, side):
        return [{"total": int((mask & leaf).sum()), "different": int((mask & leaf & disagree).sum())}
                for leaf in (side, ~side)]

    candidates = []
    train_best = min(stages["train"][k]["l_net"] for k in ("A", "B"))
    for gate in conditions():
        side = pd.Series(condition_mask(gate, part, pack["params"]), index=part.index)
        if min(c["different"] for c in counts(train, side)) < MIN_DISAGREE:
            continue
        for first in (0, 1):
            mixed = outs[first].where(side, outs[1 - first], axis=0)
            score = metrics(train, mixed)
            if score["valid"] and score["l_net"] < train_best:
                candidates.append((score["l_net"], first, gate, side))
    for _, first, gate, side in sorted(candidates, key=lambda c: c[0]):
        try:
            rules, items, origins = compile_pair(base, pair[first], pair[1 - first], gate, pack)
        except ValueError as exc:
            result.update(status="ineligible", reason_vi=str(exc))
            continue
        report = verify_rules(rules, pack)
        if report["verdict"] not in PASSING:
            result.update(status="ineligible", reason_vi="Bộ sau biên dịch chưa qua kiểm chứng.", verify=report)
            continue
        proof = selection_equivalent(rules, pair[first], pair[1 - first], gate, pack["params"])
        if proof != "YES":
            result.update(status="ineligible", reason_vi=f"Chưa chứng minh được hai nhánh tương đương với bộ DSL ({proof}).")
            continue
        routed = interpret(rules, part, pack["params"], with_matched=False)
        if not routed.equals(outs[first].where(side, outs[1 - first], axis=0)):
            return {"status": "ineligible", "reason_vi": "Kết quả DSL khác với nhánh đã chọn."}
        for name, mask in (("train", train), ("validation", validate)):
            stage = stages[name]
            stage["routed"] = metrics(mask, routed)
            stage["branches"] = counts(mask, side)
            for branch, leaf in zip(stage["branches"], (side, ~side)):
                for key, out in zip(("A", "B"), outs):
                    branch[key] = metrics(mask & leaf, out)
            stage["gain"] = min(stage[k]["l_net"] for k in ("A", "B")) - stage["routed"]["l_net"]
        result.update(status="keep_single", gate=gate, condition_vi=render_condition(gate, pack),
                      if_true="AB"[first], if_false="AB"[1 - first], verify=report)
        check = stages["validation"]
        if min(c["different"] for c in check["branches"]) < MIN_DISAGREE:
            result["reason_vi"] = "Ngày 5–6 có quá ít quyết định khác nhau ở một nhánh."
        elif check["gain"] <= 0:
            result["reason_vi"] = "Ngày 5–6 chưa giảm tổn thất so với bộ đơn tốt nhất."
        elif all(stage["routed"]["valid"] for stage in stages.values()):
            result.update(status="recommended", items=items, origins=origins,
                          reason_vi="Đủ mẫu và giảm tổn thất trên cả hai giai đoạn.")
        else:
            result.update(status="ineligible", reason_vi="Có vi phạm trên dữ liệu.")
        break
    return result
