# Stage 1: Build minimalist React/Vite frontend into static dist (China mirror + fallback)
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
ENV CI=true \
    COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@11.7.0 --activate
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --registry=https://registry.npmmirror.com || pnpm install --frozen-lockfile
COPY frontend/ ./
COPY backend/data/laws.json /app/backend/data/laws.json
RUN pnpm build

# Stage 2: Single-container Python 3.13 FastAPI + Hybrid RAG server (ModelScope Studio port 7860)
FROM python:3.13-slim AS runtime
WORKDIR /app/backend

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860

RUN pip install --no-cache-dir -i https://mirrors.aliyun.com/pypi/simple/ uv || pip install --no-cache-dir uv

COPY backend/pyproject.toml backend/uv.lock ./
RUN UV_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/ uv sync --frozen --no-dev || uv sync --frozen --no-dev

COPY backend/app ./app
COPY backend/data ./data
COPY backend/scripts ./scripts
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

EXPOSE 7860

CMD ["sh", "-c", "uv run --no-sync uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
