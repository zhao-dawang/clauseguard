from __future__ import annotations

import asyncio
import io
import json
import re
from collections.abc import AsyncGenerator
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from python_multipart.multipart import MultipartParser, parse_options_header

try:
    from python_multipart.exceptions import MultipartParseError
except ImportError:  # pragma: no cover
    from python_multipart.multipart import MultipartParseError

from app.eval.runner import run_local_eval
from app.llm.client import LLMServiceError
from app.llm.demo_fallback import load_samples
from app.rag.exporter import build_annotated_docx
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
    ExportDocxRequest,
    FollowUpRequest,
    FollowUpResponse,
    ParseImagesRequest,
    ParseResponse,
    ReviewStreamRequest,
)

router = APIRouter(prefix="/api")


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _client_ip(request: Request) -> str:
    settings = request.app.state.settings
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            parts = [p.strip() for p in forwarded.split(",") if p.strip()]
            if parts:
                # Rightmost proxy-appended entry resists client-spoofed prefix injection
                return parts[-1]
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


async def _read_single_upload_in_memory(
    request: Request, max_bytes: int
) -> tuple[str, bytes]:
    """Stream multipart upload strictly in memory (zero SpooledTemporaryFile disk spill)."""
    content_type = request.headers.get("content-type", "")
    ct_value, ct_params = parse_options_header(content_type.encode("latin-1"))
    boundary = ct_params.get(b"boundary")
    if ct_value != b"multipart/form-data" or not boundary:
        raise HTTPException(status_code=422, detail="请使用文件表单方式上传合同文档。")

    max_body = max_bytes + 64 * 1024
    raw_len = request.headers.get("content-length")
    if raw_len and raw_len.isdigit() and int(raw_len) > max_body:
        raise HTTPException(
            status_code=413,
            detail=f"文件大小超过限制（最大支持 {max_bytes // (1024 * 1024)} MB），请压缩后再上传或直接粘贴文本。",
        )

    filename: str | None = None
    file_buf = bytearray()
    current_headers: dict[bytes, bytes] = {}
    cur_header_name = bytearray()
    cur_header_val = bytearray()
    in_target_file = False
    found_file = False

    def on_part_begin() -> None:
        nonlocal current_headers, in_target_file
        current_headers = {}
        in_target_file = False

    def on_header_field(data: bytes, start: int, end: int) -> None:
        cur_header_name.extend(data[start:end])

    def on_header_value(data: bytes, start: int, end: int) -> None:
        cur_header_val.extend(data[start:end])

    def on_header_end() -> None:
        current_headers[bytes(cur_header_name).lower()] = bytes(cur_header_val)
        cur_header_name.clear()
        cur_header_val.clear()

    def on_headers_finished() -> None:
        nonlocal filename, in_target_file, found_file
        disp = current_headers.get(b"content-disposition", b"")
        _, params = parse_options_header(disp)
        if params.get(b"name") == b"file" or b"filename" in params:
            if not found_file:
                in_target_file = True
                found_file = True
                raw_fn = params.get(b"filename", b"contract.txt")
                filename = raw_fn.decode("utf-8", errors="replace")

    def on_part_data(data: bytes, start: int, end: int) -> None:
        if in_target_file:
            file_buf.extend(data[start:end])

    try:
        parser = MultipartParser(
            boundary,
            {
                "on_part_begin": on_part_begin,
                "on_header_field": on_header_field,
                "on_header_value": on_header_value,
                "on_header_end": on_header_end,
                "on_headers_finished": on_headers_finished,
                "on_part_data": on_part_data,
            },
        )

        total_received = 0
        async for chunk in request.stream():
            total_received += len(chunk)
            if total_received > max_body:
                raise HTTPException(
                    status_code=413,
                    detail=f"文件大小超过限制（最大支持 {max_bytes // (1024 * 1024)} MB），请压缩后再上传或直接粘贴文本。",
                )
            parser.write(chunk)
        parser.finalize()
    except MultipartParseError as exc:
        raise HTTPException(
            status_code=422,
            detail="上传表单格式异常，请重新选择文件。",
        ) from exc

    if not found_file:
        raise HTTPException(status_code=422, detail="未检测到上传的合同文件，请重新选择。")
    return filename or "contract.txt", bytes(file_buf)


@router.post("/parse", response_model=ParseResponse, dependencies=[Depends(_set_no_store)])
async def parse_document(request: Request) -> ParseResponse:
    settings = request.app.state.settings
    filename, data = await _read_single_upload_in_memory(request, settings.max_upload_bytes)
    try:
        text = await asyncio.to_thread(
            extract_text_from_bytes,
            filename=filename,
            data=data,
            max_bytes=settings.max_upload_bytes,
            max_chars=settings.max_text_chars,
        )
        clauses = split_clauses(text, max_chars=settings.max_text_chars)
        category, role, auto_intern = infer_contract_context(text)
    except DocumentParseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return ParseResponse(
        filename=filename,
        text=text,
        char_count=len(text),
        clause_count=len(clauses),
        inferred_category=category,
        inferred_role=role,
        intern_auto_detected=auto_intern,
    )


@router.post("/parse-images", response_model=ParseResponse, dependencies=[Depends(_set_no_store)])
async def parse_images(request: Request, body: ParseImagesRequest) -> ParseResponse:
    settings = request.app.state.settings
    if body.demo_mode or not settings.online_ready:
        raise HTTPException(
            status_code=422,
            detail="拍照/相册识字（OCR）需要配置支持识图的在线 AI 模型（AI_API_KEY / AI_VISION_MODEL）。当前免 Key 演示模式下可直接粘贴文字、上传 PDF/Word 文档，或点击下方样例一键体验。",
        )

    total_chars = sum(len(img) for img in body.images)
    # ~7MB base64 ceiling (~5MB raw images total)
    if total_chars > 7 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="上传的合同照片总体积过大，请减少页数（最多 6 页）后重试。",
        )
    for img in body.images:
        if not img.startswith("data:image/"):
            raise HTTPException(status_code=422, detail="仅支持 JPG / PNG / WebP 格式的合同照片。")

    _enforce_online_rate_limit(request, demo_mode=False)
    service = request.app.state.review_service
    try:
        extracted = await service.extract_text_from_images(body.images)
        clauses = split_clauses(extracted, max_chars=settings.max_text_chars)
        category, role, auto_intern = infer_contract_context(extracted)
    except DocumentParseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except LLMServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return ParseResponse(
        filename=f"拍照合同（{len(body.images)}页）",
        text=extracted,
        char_count=len(extracted),
        clause_count=len(clauses),
        inferred_category=category,
        inferred_role=role,
        intern_auto_detected=auto_intern,
    )


def _sse_pack(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


@router.post("/review/stream")
async def review_stream(request: Request, body: ReviewStreamRequest) -> StreamingResponse:
    settings = request.app.state.settings
    if len(body.text) > settings.max_text_chars:
        raise HTTPException(
            status_code=422,
            detail=f"合同正文共 {len(body.text)} 字，超过单次最大限制（{settings.max_text_chars} 字）。",
        )
    _enforce_online_rate_limit(request, body.demo_mode)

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
            "Cache-Control": "no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/diff", response_model=DiffResult, dependencies=[Depends(_set_no_store)])
async def diff_contracts(request: Request, body: DiffRequest) -> DiffResult:
    settings = request.app.state.settings
    if len(body.old_text) > settings.max_text_chars or len(body.new_text) > settings.max_text_chars:
        raise HTTPException(
            status_code=422,
            detail=f"单份对比合同正文超过最大限制（{settings.max_text_chars} 字）。",
        )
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


@router.post("/followup", response_model=FollowUpResponse, dependencies=[Depends(_set_no_store)])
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


@router.post("/export/docx")
async def export_docx(body: ExportDocxRequest) -> StreamingResponse:
    result = body.result
    if len(result.clauses) > 200 or len(result.risks) > 200:
        raise HTTPException(status_code=422, detail="导出条款数量超出单次处理上限。")
    docx_bytes = await asyncio.to_thread(build_annotated_docx, result)
    safe_stem = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]+', "_", result.contract_title).strip("_")[:40] or "合同审阅报告"
    filename = f"{safe_stem}_明签批注版.docx"
    encoded_name = quote(filename)
    return StreamingResponse(
        io.BytesIO(docx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={
            "Content-Disposition": f"attachment; filename=\"clauseguard_review.docx\"; filename*=UTF-8''{encoded_name}",
            "Cache-Control": "no-store",
        },
    )
