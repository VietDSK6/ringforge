from __future__ import annotations

from contextlib import asynccontextmanager

import z3
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.ai.client import get_client
from app.ai.tasks import seed_cache_size
from app.api import docs, errors, ratelimit
from app.api.approvals import router as approvals_router
from app.api.dataset import router as dataset_router
from app.api.io import router as io_router
from app.api.openapi_meta import COMMON_ERRORS, DESCRIPTION, SERVERS, SESSION_ERRORS, TAG_SYSTEM, TAGS
from app.api.pack import router as pack_router
from app.api.redteam import public_router as redteam_public_router
from app.api.redteam import router as redteam_router
from app.api.sessions import router as sessions_router
from app.api.verify import router as verify_router
from app.config import settings
from app.store import repo
from app.store.db import session_factory


@asynccontextmanager
async def lifespan(_: FastAPI):
    with session_factory()() as db:  # tạo bảng nếu chưa có + dọn phiên quá 3 ngày (docs/06 mục 3)
        repo.cleanup_stale_sessions(db)
    yield


app = FastAPI(
    lifespan=lifespan,
    title="RingForge API",
    version="0.1.0",
    summary="Kiểm chứng hình thức (Z3) và backtest tài chính cho bộ luật chống gian lận.",
    description=DESCRIPTION,
    openapi_tags=TAGS,
    servers=SERVERS,
    contact={"name": "Đội AI2P — MoMo Tech Contest 2026", "url": "https://ringforge.ai2p.id.vn"},
    docs_url=docs.SWAGGER_PATH,  # Swagger UI cổ điển; /docs là trang Scalar (app/api/docs.py)
    redoc_url=None,
    swagger_ui_parameters={"docExpansion": "none", "defaultModelsExpandDepth": 0},
)
docs.install(app)

ratelimit.install(app, ratelimit.RateLimiter(settings.rate_limit_per_min))
# errors.install trước CORS: middleware thêm sau nằm ngoài cùng, nên lỗi 413 vẫn có header CORS.
errors.install(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["GET", "POST", "PUT", "OPTIONS"],
    allow_headers=["Content-Type"],
)
app.include_router(verify_router, responses=COMMON_ERRORS)
app.include_router(sessions_router, responses=SESSION_ERRORS)
app.include_router(pack_router, responses=SESSION_ERRORS)
app.include_router(approvals_router, responses=SESSION_ERRORS)
app.include_router(io_router, responses=SESSION_ERRORS)
app.include_router(redteam_router, responses=SESSION_ERRORS)
app.include_router(redteam_public_router, responses=COMMON_ERRORS)
app.include_router(dataset_router, responses=SESSION_ERRORS)


# HEAD để dịch vụ ping giữ ấm (UptimeRobot) không nhận 405 → báo "down" sai.
@app.head("/health", include_in_schema=False)
@app.get("/health", tags=[TAG_SYSTEM], summary="Tình trạng dịch vụ", description="Tình trạng dịch vụ: Z3, LLM, bộ nhớ đệm AI.")
def health() -> dict[str, str | int]:
    return {
        "status": "ok",
        "z3_version": z3.get_version_string(),
        "app_env": settings.app_env,
        "llm": "ready" if get_client().available else "fallback",
        "ai_cache_entries": seed_cache_size(),  # câu mẫu có kết quả AI đã lưu (chế độ dự phòng)
    }
