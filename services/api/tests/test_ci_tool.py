"""tools/ringforge_check.py — CLI cho CI: đọc luật, gọi API công khai, báo cáo Markdown, mã thoát."""

from __future__ import annotations

import importlib.util
import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

ROOT = Path(__file__).resolve().parents[3]
EXAMPLE = ROOT / "examples" / "policy-repo"
FAST_PATH = {"id": "FP-01", "name": "Fast-path", "kind": "FRICTION", "status": "ACTIVE",
             "when": {"all": [{"field": "sender_account_age_days", "op": ">", "value": 365},
                              {"field": "receiver_is_familiar", "op": "==", "value": True}]},
             "then": {"exempt_auth": True}}


@pytest.fixture
def cli(monkeypatch):
    spec = importlib.util.spec_from_file_location("ringforge_check", ROOT / "tools" / "ringforge_check.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    http = TestClient(app)
    monkeypatch.setattr(mod, "call", lambda api, path, body, retries=4: http.post(path, json=body).json())
    return mod


def test_example_repo_matches_seed():
    seed = json.loads((ROOT / "data" / "seed" / "rules.json").read_text(encoding="utf-8"))
    files = sorted(p.stem for p in (EXAMPLE / "rules").glob("*.json"))
    assert files == sorted(r["id"] for r in seed)


def test_load_rules_dir_file_and_export(cli, tmp_path):
    assert len(cli.load_rules(str(EXAMPLE / "rules"))) == 9
    (tmp_path / "a.json").write_text(json.dumps([FAST_PATH]), encoding="utf-8")
    assert cli.load_rules(str(tmp_path / "a.json")) == [FAST_PATH]
    (tmp_path / "b.json").write_text(json.dumps({"format": "ringforge-export/1", "rules": [FAST_PATH], "policy_pack": {}}), encoding="utf-8")
    assert cli.load_rules(str(tmp_path / "b.json")) == [FAST_PATH]


def test_base_rules_pass_exit_0(cli, tmp_path):
    report = tmp_path / "r.md"
    code = cli.main(["--api", "x", "--rules", str(EXAMPLE / "rules"), "--pack", str(EXAMPLE / "policy_pack.json"),
                     "--report", str(report), "--no-redteam"])
    assert code == 0 and "ĐẠT" in report.read_text(encoding="utf-8")


def test_fast_path_pr_fails_with_counterexample(cli, tmp_path):
    pr = tmp_path / "rules"
    shutil.copytree(EXAMPLE / "rules", pr)
    (pr / "FP-01.json").write_text(json.dumps(FAST_PATH), encoding="utf-8")
    report = tmp_path / "r.md"
    code = cli.main(["--api", "x", "--rules", str(pr), "--pack", str(EXAMPLE / "policy_pack.json"),
                     "--base-rules", str(EXAMPLE / "rules"), "--report", str(report)])
    text = report.read_text(encoding="utf-8")
    assert code == 1
    assert "KHÔNG ĐẠT" in text and "INV-AUTH-01" in text and "10.000.001 đ" in text
    assert "| Giao dịch thật phải sinh trắc học | 204 | 112 | −92 |" in text
    assert "Thủ đoạn lọt hoàn toàn" in text


def test_invalid_rule_reports_without_backtest(cli, tmp_path):
    (tmp_path / "bad.json").write_text(json.dumps([{"id": "X-1", "name": "x", "kind": "FRAUD", "status": "ACTIVE",
                                                    "when": {"field": "khong_co", "op": "==", "value": 1}, "then": {"decision": "HOLD"}}]),
                                       encoding="utf-8")
    report = tmp_path / "r.md"
    code = cli.main(["--api", "x", "--rules", str(tmp_path / "bad.json"), "--report", str(report)])
    text = report.read_text(encoding="utf-8")
    assert code == 1 and "VC-01" in text and "Tác động" not in text
