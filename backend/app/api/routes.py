from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse

from app.eval.runner import run_local_eval
from app.llm.client import LLMServiceError
from app.llm.demo_fallback import load_samples
from app.rag.parser import (
    DocumentParseError,
    extract_text_from_bytes,
    infer_contract_context,
    split_clauses,
)
from app.schemas import (
    DiffRequest,
    DiffResult,
    EvalRunResult,
    FollowUpRequest,
    FollowUpResponse,
    ParseResponse,
    ReviewStreamRequest,
)

router = APIRouter(prefix="/api")


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


def _enforce_online_rate_limit(request: Request, demo_mode: bool) -> None:
    settings = request.app.state.settings
    if demo_mode or not settings.online_ready:
        return
    limiter = request.app.state.rate_limiter
    allowed, retry_after = limiter.check_and_record(_client_ip(request))
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=(
                f"当前小时在线 AI 调用次数已达上限（每小时 {settings.rate_limit_per_hour} 次），"
                f"请约 {max(1, retry_after // 60)} 分钟后再试，或直接切换「离线演示模式」继续免费体验。"
            ),
        )


@router.get("/health")
async def health(request: Request) -> dict:
    settings = request.app.state.settings
    corpus = request.app.state.corpus
    retriever = request.app.state.retriever
    return {
        "status": "ok",
        "mode": "online_ready" if settings.online_ready else "demo_only",
        "laws_count": len(corpus.all_laws()),
        "retrieval_engine": retriever.engine_label(),
        "model": settings.ai_model if settings.online_ready else None,
        "rate_limit_per_hour": settings.rate_limit_per_hour,
    }


@router.get("/samples")
async def get_samples(request: Request) -> dict:
    return load_samples(request.app.state.corpus)


@router.get("/laws")
async def list_laws(
    request: Request,
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> dict:
    laws = request.app.state.corpus.search(category=category, q=q)
    return {
        "total": len(laws),
        "laws": [law.model_dump() for law in laws],
    }


@router.post("/parse", response_model=ParseResponse)
async def parse_document(request: Request, file: UploadFile = File(...)) -> ParseResponse:
    settings = request.app.state.settings
    data = await file.read()
    try:
        text = extract_text_from_bytes(
            filename=file.filename or "contract.txt",
            data=data,
            max_bytes=settings.max_upload_bytes,
            max_chars=settings.max_text_chars,
        )
        clauses = split_clauses(text, max_chars=settings.max_text_chars)
        category, role, auto_intern = infer_contract_context(text)
    except DocumentParseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return ParseResponse(
        filename=file.filename or "contract.txt",
        text=text,
        char_count=len(text),
        clause_count=len(clauses),
        inferred_category=category,
        inferred_role=role,
        intern_auto_detected=auto_intern,
    )


def _sse_pack(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


@router.post("/review/stream")
async def review_stream(request: Request, body: ReviewStreamRequest) -> StreamingResponse:
    _enforce_online_rate_limit(request, body.demo_mode)

    settings = request.app.state.settings
    if len(body.text) > settings.max_text_chars:
        raise HTTPException(
            status_code=422,
            detail=f"合同正文共 {len(body.text)} 字，超过单次最大限制（{settings.max_text_chars} 字）。",
        )

    service = request.app.state.review_service

    async def event_generator() -> AsyncGenerator[str, None]:
        queue: asyncio.Queue[tuple[str, dict] | None] = asyncio.Queue()

        async def on_stage(stage: str, message: str) -> None:
            await queue.put(("stage", {"stage": stage, "message": message}))

        async def worker() -> None:
            try:
                result = await service.review_contract(
                    body.text,
                    title=body.title,
                    contract_type=body.contract_type,
                    user_role=body.user_role,
                    demo_mode=body.demo_mode,
                    on_stage=on_stage,
                )
                await queue.put(("result", result.model_dump()))
            except DocumentParseError as exc:
                await queue.put(("error", {"message": str(exc), "code": exc.status_code}))
            except LLMServiceError as exc:
                await queue.put(("error", {"message": str(exc), "code": exc.status_code}))
            except Exception:
                await queue.put(
                    (
                        "error",
                        {
                            "message": "合同审阅遇到意外错误，请稍后重试或切换「离线演示模式」。",
                            "code": 500,
                        },
                    )
                )
            finally:
                await queue.put(None)

        task = asyncio.create_task(worker())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                ev_name, payload = item
                yield _sse_pack(ev_name, payload)
        except asyncio.CancelledError:
            task.cancel()
            return
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/diff", response_model=DiffResult)
async def diff_contracts(request: Request, body: DiffRequest) -> DiffResult:
    _enforce_online_rate_limit(request, body.demo_mode)
    service = request.app.state.review_service
    try:
        return await service.diff_contracts(
            body.old_text,
            body.new_text,
            contract_type=body.contract_type,
            user_role=body.user_role,
            demo_mode=body.demo_mode,
        )
    except DocumentParseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except LLMServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/followup", response_model=FollowUpResponse)
async def followup(request: Request, body: FollowUpRequest) -> FollowUpResponse:
    _enforce_online_rate_limit(request, body.demo_mode)
    service = request.app.state.review_service
    try:
        return await service.answer_followup(body)
    except LLMServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/eval/run", response_model=EvalRunResult)
async def run_eval(request: Request) -> EvalRunResult:
    return run_local_eval(request.app.state.corpus, request.app.state.retriever)
