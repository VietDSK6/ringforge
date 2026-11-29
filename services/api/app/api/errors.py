"""Định dạng lỗi chung {error_code, message_vi, details} (docs/06 mục 4)."""

from __future__ import annotations

import re
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

MAX_BODY_BYTES = 64 * 1024  # docs/06 mục 6
UPLOAD_MAX_BYTES = 2 * 1024 * 1024  # POST /sessions/{sid}/dataset (FR-S10)
UPLOAD_PATH = re.compile(r"^/sessions/[^/]+/dataset$")


def error_body(code: str, message_vi: str, details: Any = None) -> dict[str, Any]:
    return {"error_code": code, "message_vi": message_vi, "details": details}


class AppError(Exception):
    def __init__(self, status: int, code: str, message_vi: str, details: Any = None):
        super().__init__(message_vi)
        self.status, self.code, self.message_vi, self.details = status, code, message_vi, details


def install(app: FastAPI) -> None:
    from app.store.repo import Forbidden, NotFound

    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(status_code=exc.status, content=error_body(exc.code, exc.message_vi, exc.details))

    @app.exception_handler(NotFound)
    async def _not_found(_: Request, exc: NotFound) -> JSONResponse:
        return JSONResponse(
            status_code=404,
            content=error_body("NOT_FOUND", "Không tìm thấy phiên sandbox (có thể đã hết hạn). Bấm \"Vào sandbox\" để tạo phiên mới."),
        )

    @app.exception_handler(Forbidden)
    async def _forbidden(_: Request, exc: Forbidden) -> JSONResponse:
        return JSONResponse(
            status_code=403,
            content=error_body("FORBIDDEN", f"Luật {exc} là luật pháp lý bị khóa, không sửa qua giao diện.", {"rule_id": str(exc)}),
        )

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = [{"loc": [str(p) for p in e["loc"]], "type": e["type"]} for e in exc.errors()]
        return JSONResponse(
            status_code=422,
            content=error_body("VALIDATION_ERROR", "Dữ liệu gửi lên không đúng định dạng.", details),
        )

    @app.middleware("http")
    async def _limit_body(request: Request, call_next):
        # Ngoại lệ duy nhất của trần 64 KB: tải CSV giao dịch (FR-S10, đội chốt 29/11) được 2 MB.
        upload_route = request.method == "POST" and UPLOAD_PATH.match(request.url.path) is not None
        cap = UPLOAD_MAX_BYTES if upload_route else MAX_BODY_BYTES
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > cap:
            limit = f"{cap // (1024 * 1024)} MB" if upload_route else f"{cap // 1024} KB"
            return JSONResponse(
                status_code=413,
                content=error_body("VALIDATION_ERROR", f"Dữ liệu gửi lên quá lớn (tối đa {limit})."),
            )
        return await call_next(request)
