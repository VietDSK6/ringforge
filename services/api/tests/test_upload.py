"""FR-S10 — CSV giao dịch của người dùng: kiểm từng ô theo catalog, giữ trong phiên, kết quả trùng backtest."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.backtest.interpreter import interpret
from app.backtest.metrics import Assumptions, compute_metrics
from app.data import upload
from app.data.loader import seed_pack, seed_rules, transactions
from app.dsl.catalog import FIELD_NAMES
from app.main import app

CSV = {"Content-Type": "text/csv"}
FAST_PATH = {"id": "FP-01", "version": 1, "name": "Fast-path", "kind": "FRICTION", "status": "CANDIDATE",
             "when": {"all": [{"field": "sender_account_age_days", "op": ">", "value": 365},
                              {"field": "receiver_is_familiar", "op": "==", "value": True}]},
             "then": {"exempt_auth": True}}


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def sid_of(c) -> str:
    return c.post("/sessions").json()["session_id"]


def rows_csv(n: int = 3000, day: int = 2) -> bytes:
    df = transactions()
    return upload.template_csv(df[df["day"] == day].head(n)).encode()


def test_template_round_trip(client):
    t = client.get("/dataset/template.csv")
    assert t.status_code == 200 and t.headers["content-type"].startswith("text/csv")
    body = client.post(f"/sessions/{sid_of(client)}/dataset", content=t.content, headers=CSV).json()
    assert body["dataset"]["rows"] == 20 and body["dataset"]["labeled"]
    assert set(body["dataset"]["label_counts"]) == {"LEGIT", "APP_VICTIM", "MULE_LAYER", "ATO"}


def test_metrics_equal_backtest_on_same_rows(client):
    sid = sid_of(client)
    body = client.post(f"/sessions/{sid}/dataset", content=rows_csv(), headers=CSV).json()
    df = transactions()
    part = df[df["day"] == 2].head(3000)
    out = interpret(seed_rules(), part, seed_pack()["params"], with_matched=False)
    m = compute_metrics(part, out, seed_pack(), Assumptions())
    got = body["result"]["metrics"]
    for k in ("l_net", "fn_loss", "prevented", "fp_hold", "fp_block", "friction_biometric", "mule_flow_stopped"):
        assert got[k] == m[k], k
    assert body["result"]["compliance_exposure"] == m["compliance_exposure"]


def test_run_reflects_new_rules_and_exposure(client):
    sid = sid_of(client)
    client.post(f"/sessions/{sid}/dataset", content=rows_csv(day=3), headers=CSV)
    assert client.put(f"/sessions/{sid}/rules/FP-01", json=FAST_PATH).status_code == 200
    res = client.post(f"/sessions/{sid}/dataset/run", json={}).json()["result"]
    exp = {e["invariant"]: e for e in res["compliance_exposure"]}
    assert not res["valid"] and exp["INV-AUTH-01"]["count"] > 0 and exp["INV-AUTH-01"]["amount_sum"] > 10_000_000
    assert any(h["rule_id"] == "FP-01" for h in res["rules_hit"])


def test_unlabeled_has_no_money_metrics(client):
    lines = rows_csv(200).decode().splitlines()
    header = lines[0].split(",")
    keep = [i for i, h in enumerate(header) if h in FIELD_NAMES]
    text = "\n".join(",".join(r.split(",")[i] for i in keep) for r in lines) + "\n"
    body = client.post(f"/sessions/{sid_of(client)}/dataset", content=text.encode(), headers=CSV).json()
    assert body["dataset"]["labeled"] is False and "metrics" not in body["result"]
    assert sum(body["result"]["decisions"].values()) == 200


@pytest.mark.parametrize("mutate, needle", [
    (lambda h, r: (h, r.replace(r.split(",")[1], "10.000.000", 1)), "không phải số nguyên"),
    (lambda h, r: (h.replace("channel", "kenh"), r), "Thiếu cột 'channel'"),
    (lambda h, r: (h, r.replace(",P2P,", ",ZALO,", 1) if ",P2P," in r else r.replace(",MERCHANT_QR,", ",ZALO,", 1)), "không thuộc"),
    (lambda h, r: (h, r.rsplit(",", 2)[0] + ",SCAM," + r.rsplit(",", 1)[1]), "cột 'label'"),
])
def test_bad_cells_rejected_with_line_numbers(client, mutate, needle):
    lines = rows_csv(5).decode().splitlines()
    h, r = mutate(lines[0], lines[1])
    res = client.post(f"/sessions/{sid_of(client)}/dataset", content=("\n".join([h, r, *lines[2:]]) + "\n").encode(), headers=CSV)
    assert res.status_code == 422
    errs = res.json()["details"]["errors"]
    assert any(needle in e for e in errs), errs


def test_domain_violation_rejected(client):
    lines = rows_csv(3).decode().splitlines()
    header = lines[0].split(",")
    cells = lines[1].split(",")
    cells[header.index("daily_total_after")] = "1"
    cells[header.index("amount")] = "500000"
    res = client.post(f"/sessions/{sid_of(client)}/dataset", content=("\n".join([lines[0], ",".join(cells)]) + "\n").encode(), headers=CSV)
    assert res.status_code == 422 and "Dòng 2" in res.json()["details"]["errors"][0]


def test_size_limits(client):
    sid = sid_of(client)
    big = b"x" * (upload.MAX_UPLOAD_BYTES + 1)
    assert client.post(f"/sessions/{sid}/dataset", content=big, headers=CSV).status_code == 413
    # Trần 64 KB vẫn giữ cho mọi route khác.
    assert client.post(f"/sessions/{sid}/compile", content=b"{" + b" " * 70_000 + b"}", headers={"Content-Type": "application/json"}).status_code == 413
    ok = rows_csv(3000)
    assert 64 * 1024 < len(ok) < upload.MAX_UPLOAD_BYTES
    assert client.post(f"/sessions/{sid}/dataset", content=ok, headers=CSV).status_code == 200


def test_run_without_upload_and_delete(client):
    sid = sid_of(client)
    res = client.post(f"/sessions/{sid}/dataset/run", json={})
    assert res.status_code == 404 and res.json()["error_code"] == "NO_DATASET"
    client.post(f"/sessions/{sid}/dataset", content=rows_csv(50), headers=CSV)
    assert client.delete(f"/sessions/{sid}/dataset").json()["deleted"] is True
    assert client.post(f"/sessions/{sid}/dataset/run", json={}).status_code == 404
