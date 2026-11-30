"""FR-S10 — backtest trên CSV giao dịch của người dùng, trong phiên, không lưu lâu (app/data/upload.py)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.openapi_meta import TAG_DATASET
from app.api.errors import AppError
from app.backtest.metrics import Assumptions
from app.data import upload
from app.data.loader import transactions
from app.store import repo
from app.store.db import get_db

router = APIRouter(tags=[TAG_DATASET])
Db = Annotated[Session, Depends(get_db)]
NO_DATA_VI = "Phiên này chưa có dữ liệu tải lên (hoặc máy chủ vừa khởi động lại — dữ liệu không lưu lâu). Tải lại file CSV."


@router.get("/dataset/template.csv", summary="Tải file CSV mẫu", description="File CSV mẫu: đủ cột bắt buộc, vài dòng dữ liệu tổng hợp.", response_class=Response)
def template() -> Response:
    df = transactions()
    sample = df.groupby("label", group_keys=False).head(5).sort_values("ts").head(20)
    return Response(upload.template_csv(sample), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="ringforge-giao-dich-mau.csv"'})


@router.post("/sessions/{sid}/dataset", summary="Tải CSV và chạy bộ luật", description="Tải CSV giao dịch (≤ 2 MB, ≤ 30.000 dòng) rồi chạy bộ luật hiện hành trên đó.")
async def upload_dataset(sid: str, request: Request, db: Db) -> dict[str, Any]:
    repo.get_session(db, sid)
    body = await request.body()
    try:
        df, meta = upload.parse_csv(body)
    except upload.UploadError as e:
        raise AppError(422, "VALIDATION_ERROR", e.message_vi, {"errors": e.errors}) from e
    upload.put(sid, df, meta)
    result = upload.analyze(df, repo.current_rules(db, sid), repo.current_pack(db, sid), Assumptions())
    repo.audit(db, sid, "user:proposer", "dataset.upload", {"rows": meta["rows"], "labeled": meta["labeled"]})
    db.commit()
    return {"dataset": meta, "result": result}


class RunRequest(BaseModel):
    assumptions: Assumptions = Field(default_factory=Assumptions)


@router.post("/sessions/{sid}/dataset/run", summary="Chạy lại trên CSV đã tải", description="Chạy lại bộ luật hiện hành trên dữ liệu đã tải lên.")
def run_dataset(sid: str, req: RunRequest, db: Db) -> dict[str, Any]:
    repo.get_session(db, sid)
    got = upload.get(sid)
    if got is None:
        raise AppError(404, "NO_DATASET", NO_DATA_VI)
    df, meta = got
    return {"dataset": meta, "result": upload.analyze(df, repo.current_rules(db, sid), repo.current_pack(db, sid), req.assumptions)}


@router.delete("/sessions/{sid}/dataset", summary="Xóa dữ liệu đã tải", description="Xóa dữ liệu đã tải lên khỏi bộ nhớ.")
def delete_dataset(sid: str, db: Db) -> dict[str, Any]:
    repo.get_session(db, sid)
    removed = upload.drop(sid)
    if removed:
        repo.audit(db, sid, "user:proposer", "dataset.delete", None)
        db.commit()
    return {"deleted": removed}
