"""Trang tài liệu API (/docs): Scalar API Reference theo màu RingForge, giao diện tiếng Việt.

Swagger UI cổ điển vẫn ở /swagger. Scalar tải từ CDN, ghim phiên bản + SRI để không tự đổi sau hạn nộp.
"""

from __future__ import annotations

import html
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.responses import HTMLResponse

from app.api.openapi_meta import TAG_GROUPS
from app.config import settings

SCALAR_VERSION = "1.79.0"  # @scalar/api-reference, MIT
SCALAR_SRI = "sha384-L1JnNDE1YhW1+DtFBec/sNUonpzUXyLvYkF21NCjmni3yu/untPXTfk5aDHn3a+h"
DOCS_PATH = "/docs"
SWAGGER_PATH = "/swagger"


def web_url() -> str:
    """Địa chỉ ứng dụng web: origin CORS đầu tiên không phải localhost (production), nếu không có thì origin đầu tiên."""
    origins = settings.cors_origins or ["http://localhost:3000"]
    return next((o for o in origins if "localhost" not in o and "127.0.0.1" not in o), origins[0])


@lru_cache(maxsize=4)
def render_docs_html(version: str, web: str) -> str:
    page = Path(__file__).with_name("docs.html").read_text(encoding="utf-8")
    for key, value in {
        "__VERSION__": version,
        "__WEB_URL__": web,
        "__SCALAR_VERSION__": SCALAR_VERSION,
        "__SCALAR_SRI__": SCALAR_SRI,
    }.items():
        page = page.replace(key, html.escape(value, quote=True))
    return page


def install(app: FastAPI) -> None:
    @app.get(DOCS_PATH, include_in_schema=False)
    def docs() -> HTMLResponse:
        return HTMLResponse(render_docs_html(app.version, web_url()))

    base_openapi = app.openapi

    def openapi() -> dict[str, Any]:
        if app.openapi_schema is None:
            schema = base_openapi()
            schema["x-tagGroups"] = TAG_GROUPS  # Scalar/Redoc: nhóm lớn ở thanh bên
            app.openapi_schema = schema
        return app.openapi_schema

    app.openapi = openapi  # type: ignore[method-assign]
