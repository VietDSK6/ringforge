import pandas as pd
import pytest
import z3
from fastapi.testclient import TestClient

from app.api import sessions
from app.api import approvals
from app.backtest.contextual import compile_pair
from app.backtest import contextual
from app.data.loader import seed_pack, seed_rules
from app.main import app
from app.verify.encoder import domain, enc, make_vars, outcome


def rule(action):
    then = {"decision": action}
    if action == "HOLD":
        then["hold_seconds"] = 120
    return {"id": "FR-05", "name": action, "kind": "FRAUD", "status": "CANDIDATE",
            "when": {"field": "channel", "op": "==", "value": "P2P"}, "then": then}


def request_body():
    return {"variants": [{"name": action, "rule_changes": [{"op": "add", "rule": rule(action)}]}
                         for action in ("HOLD", "BLOCK")]}


@pytest.fixture
def example(seed_df, monkeypatch):
    row = seed_df[(seed_df.channel == "P2P") & (seed_df.label == "LEGIT")].iloc[[0]]
    df = pd.concat([row] * 20, ignore_index=True)
    df["day"] = [1] * 10 + [5] * 10
    df["amount"] = ([3000000] * 5 + [1000000] * 5) * 2
    df["daily_total_after"] = df.amount
    df["label"] = (["APP_VICTIM"] * 5 + ["LEGIT"] * 5) * 2
    monkeypatch.setattr(sessions, "transactions", lambda: df)
    return df


def test_compiler_symbolic_equivalence():
    pack, base = seed_pack(), seed_rules()
    gate = {"field": "amount", "op": ">=", "value": 2000000}
    left = base + [rule("BLOCK")]
    right = [r for r in base if r["id"] != "FR-02"] + [rule("HOLD")]
    compiled, items, origins = compile_pair(base, left, right, gate, pack)
    assert len(items) == 3 and len(origins) == 3
    ctx = z3.Context()
    variables = make_vars(ctx)
    args = (variables, pack["params"], ctx)
    guard = enc(gate, *args)
    solver = z3.Solver(ctx=ctx)
    solver.add(domain(variables, ctx))
    solver.add(z3.Or([actual != z3.If(guard, a, b) for actual, a, b in
                      zip(outcome(compiled, *args), outcome(left, *args), outcome(right, *args))]))
    assert solver.check() == z3.unsat


def test_proposal_review_and_approval(example):
    with TestClient(app) as client:
        sid = client.post("/sessions").json()["session_id"]
        url = f"/sessions/{sid}"
        result = client.post(url + "/backtest/contextual", json=request_body()).json()
        assert result["status"] == "recommended", result
        assert result["stages"]["validation"]["gain"] == 156250
        assert len(result["items"]) == 2
        body = {"items": result["items"], "source_backtest_run_id": result["backtest_run_id"]}
        assert client.post(url + "/change-sets", json=body | {"items": body["items"][:1]}).status_code == 409
        cs = client.post(url + "/change-sets", json=body)
        assert cs.status_code == 200, cs.text
        decision = url + "/change-sets/" + cs.json()["id"] + "/decision"
        assert client.post(decision, json={"decision": "approve"}).status_code == 200
        assert client.post(decision, json={"decision": "approve"}).status_code == 409
        assert client.post(url + "/change-sets", json=body).status_code == 409


def test_holdout_and_identical_variants(example):
    with TestClient(app) as client:
        sid = client.post("/sessions").json()["session_id"]
        url = f"/sessions/{sid}/backtest/contextual"
        body = request_body()
        example.loc[example.day == 5, "label"] = "LEGIT"
        result = client.post(url, json=body).json()
        assert result["status"] == "keep_single" and result["stages"]["validation"]["gain"] < 0
        example.loc[example.index[-1], "day"] = 7
        result = client.post(url, json=body).json()
        assert result["status"] == "keep_single" and "ít" in result["reason_vi"]
        body["variants"][1] = body["variants"][0]
        result = client.post(url, json=body).json()
        assert result["status"] == "keep_single" and result["best"] == ["A", "B"]


def test_approval_rolls_back_and_rechecks_source(example, monkeypatch):
    with TestClient(app, raise_server_exceptions=False) as client:
        url = "/sessions/" + client.post("/sessions").json()["session_id"]
        result = client.post(url + "/backtest/contextual", json=request_body()).json()
        cs = client.post(url + "/change-sets", json={
            "source_backtest_run_id": result["backtest_run_id"], "items": result["items"],
        }).json()
        decision = url + "/change-sets/" + cs["id"] + "/decision"
        save = approvals.repo.save_rule
        count = 0

        def fail_second(*args, **kwargs):
            nonlocal count
            count += 1
            if count == 2:
                raise RuntimeError("simulated storage failure")
            return save(*args, **kwargs)

        before = client.get(url + "/rules").json()
        with monkeypatch.context() as patch:
            patch.setattr(approvals.repo, "save_rule", fail_second)
            assert client.post(decision, json={"decision": "approve"}).status_code == 500
        assert count == 2 and client.get(url + "/rules").json() == before
        assert client.get(url + "/change-sets/" + cs["id"]).json()["state"] == "VERIFIED"
        assert client.put(url + "/rules/NEW-01", json=rule("HOLD")).json()["saved"]
        assert client.post(decision, json={"decision": "approve"}).json()["error_code"] == "STALE_PROPOSAL"


def test_unknown_cannot_be_proposed(example, monkeypatch):
    monkeypatch.setattr(contextual, "selection_equivalent", lambda *args: "UNKNOWN")
    with TestClient(app) as client:
        sid = client.post("/sessions").json()["session_id"]
        result = client.post(f"/sessions/{sid}/backtest/contextual", json=request_body()).json()
        assert result["status"] == "ineligible" and "items" not in result
        assert "UNKNOWN" in result["reason_vi"]
