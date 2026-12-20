from __future__ import annotations

from contextlib import asynccontextmanager
import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.rate_limit import SlidingWindowRateLimiter
from app.api.routes import router as api_router
from app.config import Settings, get_settings
from app.llm.client import ContractReviewService
from app.rag.corpus import load_default_corpus
from app.rag.retriever import HybridRetriever

FRONTEND_DIST_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"
logger = logging.getLogger(__name__)

NO_STORE_API_PATHS = frozenset(
    {
        "/api/parse",
        "/api/parse-images",
        "/api/review/stream",
        "/api/diff",
        "/api/followup",
        "/api/export/docx",
    }
)


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus, settings=cfg)
    review_service = ContractReviewService(corpus, retriever, settings=cfg)
    rate_limiter = SlidingWindowRateLimiter(limit_per_hour=cfg.rate_limit_per_hour)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        await review_service.aclose()

    app = FastAPI(
        title="ClauseGuard（明签）API",
        description="面向刚出社会年轻人的 AI 合同避坑审阅与现行法条溯源后端服务",
        version="1.0.0",
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def enforce_no_store_for_contract_data(request: Request, call_next):
        try:
            response = await call_next(request)
        except Exception:
            logger.exception("Unhandled exception while handling %s", request.url.path)
            response = JSONResponse(
                status_code=500,
                content={"detail": "服务内部处理异常，请稍后重试。"},
            )
        if request.url.path in NO_STORE_API_PATHS:
            response.headers["Cache-Control"] = "no-store"
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(Exception)
    async def handle_unexpected_exception(request: Request, _exc: Exception):
        headers = {"Cache-Control": "no-store"} if request.url.path in NO_STORE_API_PATHS else None
        return JSONResponse(
            status_code=500,
            content={"detail": "服务内部处理异常，请稍后重试。"},
            headers=headers,
        )

    app.state.settings = cfg
    app.state.corpus = corpus
    app.state.retriever = retriever
    app.state.review_service = review_service
    app.state.rate_limiter = rate_limiter

    app.include_router(api_router)

    if FRONTEND_DIST_DIR.exists() and (FRONTEND_DIST_DIR / "index.html").exists():
        assets_dir = FRONTEND_DIST_DIR / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        async def serve_spa(full_path: str):
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API endpoint not found")
            dist_root = FRONTEND_DIST_DIR.resolve()
            if full_path:
                try:
                    candidate = (dist_root / full_path).resolve()
                    if candidate.is_relative_to(dist_root) and candidate.exists() and candidate.is_file():
                        return FileResponse(str(candidate))
                except (ValueError, OSError):
                    pass
            return FileResponse(str(dist_root / "index.html"))

    return app


app = create_app()
