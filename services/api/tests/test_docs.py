"""Trang tài liệu /docs (Scalar) và siêu dữ liệu OpenAPI: nhóm endpoint, lỗi chung, ví dụ response không lệch mã."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api.docs import SCALAR_SRI, SCALAR_VERSION
from app.api.openapi_meta import TAGS, example
from app.api.verify import BACKTEST_EXAMPLES, EXAMPLES
from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def spec(client):
    return client.get("/openapi.json").json()


def test_docs_page_is_scalar_pinned(client):
    res = client.get("/docs")
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/html")
    page = res.text
    assert f"@scalar/api-reference@{SCALAR_VERSION}/" in page and f'integrity="{SCALAR_SRI}"' in page
    assert "./openapi.json" in page and 'lang="vi"' in page
    assert "__" + "VERSION__" not in page and "__WEB_URL__" not in page  # mọi chỗ giữ chỗ đã được thay


def test_swagger_kept_and_redoc_removed(client):
    assert client.get("/swagger").status_code == 200
    assert client.get("/redoc").status_code == 404


def test_every_operation_in_a_documented_tag_group(spec):
    names = {t["name"] for t in TAGS}
    assert {t["name"] for t in spec["tags"]} == names
    grouped = [t for g in spec["x-tagGroups"] for t in g["tags"]]
    assert sorted(grouped) == sorted(names)  # mỗi nhóm đúng một lần
    for path, ops in spec["paths"].items():
        for method, op in ops.items():
            assert op.get("tags") and set(op["tags"]) <= names, (method, path)
            assert op.get("summary"), (method, path)


def test_errors_use_common_error_schema(spec):
    assert "ErrorResponse" in spec["components"]["schemas"]
    assert "HTTPValidationError" not in spec["components"]["schemas"]  # 422 mặc định của FastAPI không đúng dạng lỗi thật
    verify = spec["paths"]["/verify"]["post"]["responses"]
    assert verify["422"]["content"]["application/json"]["schema"]["$ref"].endswith("/ErrorResponse")
    assert "404" in spec["paths"]["/sessions/{sid}/verify"]["post"]["responses"]


def _keys_subset(sample: Any, real: Any, path: str = "$") -> list[str]:
    """Khóa có trong ví dụ tài liệu nhưng không có trong response thật (ví dụ đã cắt bớt nên chỉ xét chiều này)."""
    missing: list[str] = []
    if isinstance(sample, dict) and isinstance(real, dict):
        for k, v in sample.items():
            if k not in real:
                missing.append(f"{path}.{k}")
            else:
                missing += _keys_subset(v, real[k], f"{path}.{k}")
    elif isinstance(sample, list) and isinstance(real, list) and sample and real:
        missing += _keys_subset(sample[0], real[0], f"{path}[0]")
    return missing


def test_response_examples_match_real_responses(client, spec):
    real = {
        "catalog": client.get("/catalog").json(),
        "verify": client.post("/verify", json=EXAMPLES["demo1"]["value"]).json(),
        "backtest": client.post("/backtest", json=BACKTEST_EXAMPLES["demo3"]["value"]).json(),
        "create_session": client.post("/sessions").json(),
    }
    for name, body in real.items():
        assert _keys_subset(example(name), body) == [], name
    assert real["verify"]["verdict"] == example("verify")["verdict"] == "FAIL"
    assert real["backtest"]["result"]["l_net"] == example("backtest")["result"]["l_net"]  # seed cố định → số khớp
    shown = spec["paths"]["/backtest"]["post"]["responses"]["200"]["content"]["application/json"]["example"]
    assert shown["delta_vs_seed"] == example("backtest")["delta_vs_seed"]  # (FastAPI bỏ giá trị null khi xuất OpenAPI)
