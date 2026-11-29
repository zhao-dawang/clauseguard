from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.rate_limit import SlidingWindowRateLimiter
from app.api.routes import router as api_router
from app.config import Settings, get_settings
from app.llm.client import ContractReviewService
from app.rag.corpus import load_default_corpus
from app.rag.retriever import HybridRetriever

FRONTEND_DIST_DIR = Path(__file__).resolve().parents[2].parent / "frontend" / "dist"


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    app = FastAPI(
        title="ClauseGuard（明签）API",
        description="面向刚出社会年轻人的 AI 合同避坑审阅与现行法条溯源后端服务",
        version="1.0.0",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus, settings=cfg)
    review_service = ContractReviewService(corpus, retriever, settings=cfg)
    rate_limiter = SlidingWindowRateLimiter(limit_per_hour=cfg.rate_limit_per_hour)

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
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API endpoint not found")
            candidate = FRONTEND_DIST_DIR / full_path
            if full_path and candidate.exists() and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(FRONTEND_DIST_DIR / "index.html"))

    return app


app = create_app()
