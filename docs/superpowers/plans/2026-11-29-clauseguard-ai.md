# ClauseGuard（明签） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **ClauseGuard（明签）**, a clean editorial-paper AI contract risk review web application for young people newly entering society, powered by Python FastAPI, Hybrid RAG over 40 verified current PRC statutes, deterministic law-ID whitelist hydration (0% fabricated laws), clause-level contract diffing, and a live reproducible Eval Lab.

**Architecture:** A two-layer single-container web app: `backend/` (Python 3.13 + FastAPI + `uv`) owns in-memory PDF/DOCX/TXT clause parsing, dual-channel Hybrid Retrieval (BM25 + jieba legal dictionary + pluggable/local semantic vector + RRF), closed-book law-ID whitelist verification & verbatim hydration, contract diffing, SSE streaming review, offline demo fallback, and live Eval Lab; `frontend/` (React 19 + TypeScript + Vite + Tailwind CSS v4) builds the minimalist Warm Paper & Ink ("纸墨法务书房") workbench into `frontend/dist`, which FastAPI serves directly on port `7860` inside one Docker container for ModelScope Studio.

**Tech Stack:** Python 3.13, `uv`, FastAPI, Pydantic v2, `uvicorn`, `httpx`, `openai`, `pypdf`, `python-docx`, `jieba`, `rank-bm25`, `scikit-learn` (or pure-numpy TF-IDF cosine), `pytest`; React 19, TypeScript, Vite, Tailwind CSS v4, `lucide-react`, `pnpm`, Vitest, Testing Library; Docker, GitHub Actions.

**Spec:** [2026-11-29-clauseguard-ai-design.md](file:///d:/agent.deepseek/Gemini/AI应用开发/clauseguard-ai/docs/superpowers/specs/2026-11-29-clauseguard-ai-design.md)

## Global Constraints

- Windows 11 development with Python `3.13.15` + `uv` and Node.js `v24.20.0` + `pnpm` (never `npm.ps1` in PowerShell).
- Single-container ModelScope Studio CPU Docker deployment on port `7860`, runtime RAM target `< 512MB`, zero required HuggingFace downloads at runtime.
- **100% Verified Statutory Accuracy (Red Line #1):** All 40 entries in `backend/data/laws.json` must be verbatim-verified against current PRC official texts (including 2025-09-15 `《住房租赁条例》` Art. 7/8/9/10/12 and 2025-09-01 `《劳动争议司法解释（二）》` Art. 13/14/15/19; zero abolished `《合同法》` citations). Displayed law name, article, effective date, and official text are ALWAYS hydrated deterministically from `laws.json` by `law_id` — never raw LLM text.
- **Role Boundary Isolation:** `applicable_roles` hard-excludes formal-only `《劳动合同法》` / labor judicial interpretation statutes when `user_role == "intern"` (or auto-detected student internship agreement), surfacing `《民法典》` clauses + explicit `role_notice` banner.
- **Privacy & Input Limits:** Uploaded files `<= 5 MB`, extracted/pasted text `<= 30,000` chars; all parsing strictly in-memory (never persisted to disk).
- **Security:** `AI_API_KEY` and optional `EMBEDDING_API_KEY` stay strictly in server `.env` (gitignored); online LLM endpoints enforce per-IP sliding window rate limit (`20`/hour default; demo, `/api/laws`, `/api/eval/run` exempt); errors never leak API keys or raw tracebacks.
- **Visual Differentiation (Red Line #2 & #3):** Warm Paper & Ink (`#F6F3EC` canvas, `#FFFFFF` sheet, `#163A2E` emerald rail/accents, `#B91C1C` high risk, `#B45309` caution, `#15803D` safe, serif contract headings); `64px` left icon rail on desktop / 4-tab bottom bar on mobile (`<768px`); no top 4-pill website navbar, no landing-page hero search, no cluttered `fast/deep` model toggle; instant-open preloaded sample contract; calm `12348`/`12333`/`12315` disclaimer.
- **Honest Eval Data:** Never fabricate LLM benchmark metrics; live local eval runs deterministically on real data, and optional live LLM comparison reads only timestamped snapshots produced by `backend/scripts/run_llm_eval.py`.

## Review Focus

1. **Scanned / image-only PDF upload (`< 30` extractable chars):** Must return HTTP `422` with clear Chinese instructions to paste text or convert first, rather than silently analyzing empty clauses or crashing (pinned in Task 2).
2. **Oversized uploads (`> 5MB`), giant text (`> 30,000` chars), or corrupted `.docx`/`.pdf` bytes:** Must reject cleanly (`413`/`422`) with friendly Chinese copy and zero temp files written to disk (pinned in Task 2 & Task 6).
3. **Colloquial fresh-grad wording vs. formal legal phrasing & intern role leakage:** Colloquial traps (e.g., “自愿放弃五险一金换补贴”, “阳台隔断单间出租”) must hit Top-3 in Hybrid RRF, and `user_role="intern"` must hard-exclude `《劳动合同法》` from both retrieval and verification (pinned in Task 3 & Task 4).
4. **Adversarial LLM hallucinated `law_id`s (`FAKE-999`), unretrieved IDs, or cross-role IDs:** `verifier.py` must block 100%, never leak unverified statute text, trigger at most 1 clause-targeted repair retry, and cleanly downgrade permanently unmatched risks to `general_fairness_notice` (pinned in Task 4 & Task 5).
5. **Mid-stream user contract switching, SSE client disconnect, and upstream 401/429/timeout failures:** Backend SSE stream must exit cleanly on disconnect and sanitize upstream errors without leaking keys; frontend must cancel stale streams with `AbortController` + request sequence guard and offer 1-click switch to Offline Demo Mode (pinned in Task 5, Task 6 & Task 7).

---

## File Structure Overview

- **Backend (`clauseguard-ai/backend/`):**
  - `pyproject.toml` — `uv` project config, dependencies, `pytest` config
  - `app/config.py` — `Settings` loaded from env vars
  - `app/schemas.py` — All Pydantic v2 domain, API, SSE, Diff, and Eval models
  - `data/laws.json` — 40 verified official PRC statutory entries
  - `data/samples.json` — 3 preloaded fresh-grad contracts + 1 sneaky offer diff pair
  - `data/eval_benchmark.json` — 24 golden benchmark clauses (20 risky + 4 benign controls)
  - `app/rag/corpus.py` — Corpus loader, startup integrity assertions, category/search/role filter
  - `app/rag/parser.py` — In-memory PDF/DOCX/TXT extraction, clause splitter, role/category detector
  - `app/rag/retriever.py` — BM25 (`jieba` legal dict) + Semantic Vector (pluggable API / local TF-IDF char n-gram + trap concepts) + RRF fusion
  - `app/rag/verifier.py` — Closed-book `law_id` whitelist gate, verbatim hydration, repair target detector
  - `app/rag/diff_engine.py` — Clause alignment & substantive-only diff extraction
  - `app/llm/prompts.py` — Review, clause-repair, diff, and follow-up system/user prompt builders
  - `app/llm/client.py` — OpenAI-compatible async client, `>25`-clause auto-batching, targeted 1-retry repair, error sanitizer
  - `app/llm/demo_fallback.py` — Full offline demo engine for preset samples + custom review, diff, and follow-up
  - `app/eval/runner.py` — Deterministic retrieval comparator (`BM25` vs `Hybrid`), benign false-positive check, 10-probe adversarial verifier test, optional LLM snapshot reader
  - `app/api/rate_limit.py` — Per-IP sliding window rate limiter
  - `app/api/routes.py` — 8 REST/SSE endpoints
  - `app/main.py` — FastAPI app factory, lifespan startup checks, static SPA fallback
  - `scripts/run_llm_eval.py` — Optional standalone live LLM vs RAG A/B evaluation CLI
- **Frontend (`clauseguard-ai/frontend/`):**
  - `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/index.css`
  - `src/types/api.ts` — Shared TS interfaces matching `backend/app/schemas.py`
  - `src/lib/api.ts` — Typed REST + SSE (`AbortController`) client
  - `src/lib/export-report.ts` — Clean Markdown report generator & browser download helper
  - `src/components/NavRail.tsx` — Desktop `64px` emerald rail + mobile 4-tab bottom bar
  - `src/components/ReviewWorkbench.tsx`, `ContractPaper.tsx`, `RiskInspector.tsx`, `ImportModal.tsx`, `FollowUpPanel.tsx`
  - `src/components/DiffView.tsx`, `LawsView.tsx`, `EvalView.tsx`
- **Root (`clauseguard-ai/`):**
  - `.gitignore`, `.env.example`, `.dockerignore`, `Dockerfile`, `.github/workflows/ci.yml`, `README.md`, `LEARNING_LOG.md`

---

### Task 1: Project Scaffold, Config, Schemas & 40-Article Verified Statutory Corpus

**Files:**
- Create: `clauseguard-ai/.gitignore`
- Create: `clauseguard-ai/.env.example`
- Create: `clauseguard-ai/backend/pyproject.toml`
- Create: `clauseguard-ai/backend/app/__init__.py`
- Create: `clauseguard-ai/backend/app/config.py`
- Create: `clauseguard-ai/backend/app/schemas.py`
- Create: `clauseguard-ai/backend/data/laws.json`
- Create: `clauseguard-ai/backend/app/rag/__init__.py`
- Create: `clauseguard-ai/backend/app/rag/corpus.py`
- Test: `clauseguard-ai/backend/tests/test_corpus.py`

**Interfaces:**
- Produces:
  - `Settings` in `app/config.py` (`ai_api_key`, `ai_base_url`, `ai_model`, `embedding_api_key`, `embedding_base_url`, `embedding_model`, `rate_limit_per_hour`, `max_upload_bytes=5*1024*1024`, `max_text_chars=30_000`)
  - Core Pydantic models in `app/schemas.py`: `UserRole` (`"auto"|"tenant"|"employee"|"intern"|"consumer"`), `ContractCategory` (`"auto"|"rental"|"employment"|"non_compete"|"consumer_service"|"general"`), `RiskLevel` (`"high"|"medium"|"low"`), `CitationStatus` (`"verified"|"general_fairness_notice"`), `LawEntry`, `ClauseItem`, `HydratedCitation`, `RiskItem`, `ReviewSummary`, `ReviewStats`, `ReviewResult`, `DiffChangeItem`, `DiffResult`, `FollowUpRequest`, `FollowUpResponse`, `EvalRunResult`
  - `LawCorpus` in `app/rag/corpus.py`: `load_default_corpus() -> LawCorpus`, `.all_laws() -> list[LawEntry]`, `.get(law_id: str) -> LawEntry | None`, `.filter_for_role(role: UserRole) -> list[LawEntry]`, `.search(category: str | None = None, q: str | None = None) -> list[LawEntry]`

- [ ] **Step 1: Initialize git repo, `.gitignore`, `.env.example`, and `backend/pyproject.toml` via `uv`**

Configure Python `>=3.13` and dependencies: `fastapi`, `uvicorn[standard]`, `pydantic`, `pydantic-settings`, `python-multipart`, `httpx`, `openai`, `pypdf`, `python-docx`, `jieba`, `rank-bm25`, `numpy`; dev dependencies: `pytest`, `pytest-asyncio`. Exclude `.env`, `.venv`, `__pycache__`, `node_modules`, `frontend/dist`, `.superpowers/` in `.gitignore`.

- [ ] **Step 2: Write the failing test `backend/tests/test_corpus.py`**

```python
from app.rag.corpus import load_default_corpus

def test_corpus_contains_exact_40_verified_current_laws():
    corpus = load_default_corpus()
    laws = corpus.all_laws()
    assert len(laws) == 40
    ids = [law.law_id for law in laws]
    assert len(set(ids)) == 40
    # Verify 2025 newly enacted statutes & exact corrected article numbers
    assert corpus.get("ZFLZ-2025-12") is not None
    assert "暴力" in corpus.get("ZFLZ-2025-12").official_text
    assert corpus.get("LDJS2-2025-13") is not None
    assert "商业秘密" in corpus.get("LDJS2-2025-13").official_text
    assert corpus.get("LDJS2-2025-14") is not None
    assert "在职期间" in corpus.get("LDJS2-2025-14").official_text
    assert corpus.get("LDJS2-2025-19") is not None
    assert "社会保险费" in corpus.get("LDJS2-2025-19").official_text
    # Ensure zero abolished Contract Law citations
    for law in laws:
        assert "《中华人民共和国合同法》" not in law.law_name
        assert law.status == "现行有效"
        assert len(law.official_text.strip()) >= 15

def test_intern_role_hard_excludes_formal_labor_statutes():
    corpus = load_default_corpus()
    intern_laws = corpus.filter_for_role("intern")
    assert len(intern_laws) > 0
    for law in intern_laws:
        assert "劳动合同法" not in law.law_name
        assert "劳动争议" not in law.law_name
    assert any(law.law_id == "MFD-497" for law in intern_laws)
    assert any(law.law_id == "MFD-585" for law in intern_laws)
```

- [ ] **Step 3: Run test to verify it fails**

Run: `uv run pytest tests/test_corpus.py -v` (cwd: `clauseguard-ai/backend`)
Expected: FAIL with `ModuleNotFoundError: No module named 'app'`

- [ ] **Step 4: Author `backend/data/laws.json` (all 40 officially verified statutes), `app/config.py`, `app/schemas.py`, and `app/rag/corpus.py`**

Every single `official_text` in `laws.json` uses the exact official PRC wording verified in session (`MFD-*` 10 articles [496,497,506,585,705,712,713,716,725,734], `ZFLZ-2025-*` 5 articles [7,8,9,10,12], `LDHTF-*` 16 articles [9,10,17,19,20,22,23,24,25,26,37,38,47,82,84,87], `LDJS1-*` 2 articles [36,39], `LDJS2-2025-*` 4 articles [13,14,15,19], `XBF-26` 1 article, `XBF-TL-2024-*` 2 articles [17,22] = 40 total).
Assign `applicable_roles`: `["employee"]` on all `LDHTF-*`, `LDJS1-*`, `LDJS2-2025-*`; `["all", "tenant"]` on rental-specific `ZFLZ-2025-*` & `MFD-705/712/713/716/725/734`; `["all", "consumer"]` on `XBF-*`; `["all", "tenant", "employee", "intern", "consumer"]` on `MFD-496/497/506/585`.
Implement `LawCorpus` with startup assertion verifying unique IDs and non-empty `official_text`.

- [ ] **Step 5: Run tests to verify pass**

Run: `uv run pytest tests/test_corpus.py -v`
Expected: PASS (all tests green)

- [ ] **Step 6: Commit**

```bash
git add .gitignore .env.example backend/pyproject.toml backend/app backend/data/laws.json backend/tests/test_corpus.py docs/superpowers/
git commit -m "feat: scaffold backend, schemas, and verified PRC statutory law corpus"
```

---

### Task 2: In-Memory Document Parser & Intelligent Clause Splitter

**Files:**
- Create: `clauseguard-ai/backend/app/rag/parser.py`
- Test: `clauseguard-ai/backend/tests/test_parser.py`

**Interfaces:**
- Consumes: `ClauseItem`, `ContractCategory`, `UserRole` from `app/schemas.py`; `max_upload_bytes`, `max_text_chars` from `app/config.py`
- Produces:
  - Custom exceptions: `FileTooLargeError`, `UnsupportedFileTypeError`, `ScannedPDFError`, `TextTooLongError`, `EmptyContractError`, `CorruptedDocumentError`
  - `extract_text_from_bytes(filename: str, data: bytes, max_bytes: int = 5*1024*1024, max_chars: int = 30_000) -> str`
  - `split_clauses(text: str, max_chars: int = 30_000) -> list[ClauseItem]`
  - `infer_contract_context(text: str, requested_category: ContractCategory = "auto", requested_role: UserRole = "auto") -> tuple[ContractCategory, UserRole, bool]` (returns `(effective_category, effective_role, intern_auto_detected)`)

- [ ] **Step 1: Write failing tests in `backend/tests/test_parser.py`**

Include tests for:
- `test_split_numbered_chinese_and_arabic_clauses`: splits `第一条 ... 第二条 ...` and `1. ... 2. ...` into `C01`, `C02` with accurate `start_char`/`end_char` slices matching normalized text.
- `test_split_unnumbered_paragraphs_merges_short_headings`: handles raw pasted contracts without article headings.
- `test_extract_docx_in_memory_without_disk_writes`: constructs valid `.docx` in `io.BytesIO` with `python-docx`, verifies exact extraction.
- `test_scanned_pdf_raises_friendly_error` *(Review Focus #1)*: creates blank/image-only PDF bytes via `pypdf.PdfWriter`, asserts `ScannedPDFError` with Chinese guidance.
- `test_rejects_oversized_file_and_corrupted_docx_and_giant_text` *(Review Focus #2)*: asserts `FileTooLargeError` (>5MB), `CorruptedDocumentError` (random bytes with `.docx`), and `TextTooLongError` (>30,000 chars).
- `test_auto_detects_intern_agreement_and_rental_category`: text titled `在校大学生顶岗实习协议` with `requested_role="auto"` returns `effective_role == "intern"` and `intern_auto_detected == True`.

- [ ] **Step 2: Run tests to verify failure**

Run: `uv run pytest tests/test_parser.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `backend/app/rag/parser.py`**

Implement in-memory extraction (`pypdf.PdfReader(io.BytesIO(data))`, `docx.Document(io.BytesIO(data))`, UTF-8/GB18030 text decoding fallback), strict size/char validation, `< 30` non-whitespace char scanned-PDF detection, regex clause splitter (`第[一二三四五六七八九十百零0-9]+条`, `^[0-9]{1,2}[\.、\s]`, `^[（(][一二三四五六七八九十0-9]+[）)]`) with paragraph fallback, and lightweight rule-based category/intern inference.

- [ ] **Step 4: Run tests to verify pass**

Run: `uv run pytest tests/test_parser.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/app/rag/parser.py backend/tests/test_parser.py
git commit -m "feat: add in-memory document parser and contract clause splitter"
```

---

### Task 3: Dual-Channel Hybrid RAG Retriever (BM25 + Semantic Vector + RRF)

**Files:**
- Create: `clauseguard-ai/backend/app/rag/retriever.py`
- Test: `clauseguard-ai/backend/tests/test_retriever.py`

**Interfaces:**
- Consumes: `LawCorpus` (`app/rag/corpus.py`), `LawEntry`, `ContractCategory`, `UserRole` (`app/schemas.py`), `Settings` (`app/config.py`)
- Produces:
  - `RetrievedLaw(BaseModel)` (in `schemas.py` or `retriever.py`): `law: LawEntry`, `bm25_score: float`, `vector_score: float`, `rrf_score: float`, `bm25_rank: int`, `vector_rank: int`
  - `HybridRetriever(corpus: LawCorpus, settings: Settings | None = None)`:
    - `.retrieve(query: str, *, category: ContractCategory = "auto", role: UserRole = "auto", top_k: int = 5, strategy: Literal["hybrid", "bm25", "vector"] = "hybrid") -> list[RetrievedLaw]`
    - `.engine_label() -> str` (e.g. `"BM25 + Local Semantic Vector (RRF)"` or `"BM25 + Remote Embedding API (RRF)"`)

- [ ] **Step 1: Write failing tests in `backend/tests/test_retriever.py`**

Include tests for:
- `test_hybrid_retrieves_colloquial_social_security_and_balcony_traps` *(Review Focus #3)*:
  - Query `"公司让我签承诺书，自愿放弃五险一金，每月多发300元补贴"` with `role="employee"` -> `"LDJS2-2025-19"` in Top-3.
  - Query `"房东把客厅阳台隔成单间单独租给我住"` with `role="tenant"` -> `"ZFLZ-2025-07"` in Top-3.
  - Query `"试用期六个月但合同只签了一年，工资只发一半"` with `role="employee"` -> `"LDHTF-19"` and `"LDHTF-20"` in Top-5.
- `test_intern_role_hard_excludes_labor_laws_even_on_labor_keywords` *(Review Focus #3)*:
  - Query `"实习期间提前离职须赔偿违约金两万元并扣押学生证"` with `role="intern"` -> zero `LDHTF-*` / `LDJS*` returned; `"MFD-585"` or `"MFD-497"` appears in Top-3.
- `test_returns_fixed_top_k_with_component_scores_and_remote_fallback`: asserts `len(results) == 5`, all scores finite, and when remote embedding client raises timeout, falls back cleanly to local semantic vector without crashing.

- [ ] **Step 2: Run tests to verify failure**

Run: `uv run pytest tests/test_retriever.py -v`
Expected: FAIL

- [ ] **Step 3: Implement `backend/app/rag/retriever.py`**

- Register domain custom terms in `jieba` (e.g., `竞业限制`, `试用期`, `违约金`, `非居住空间`, `社会保险费`, `服务期`, `格式条款`, `经济补偿`, `二倍工资`, `压一付三`, `无固定期限`).
- **Sparse leg**: `BM25Okapi` over tokenized `(law_name + article + official_text + plain_summary + risk_patterns)`.
- **Dense semantic leg**:
  - Local default: normalized TF-IDF matrix over **character 2–4 grams + colloquial-to-statutory concept expansion dictionary** (mapping everyday phrases like `五险一金`→`社会保险费`, `押一付三`/`找茬扣押金`→`押金扣减`, `隔断间`/`群租`→`非居住空间`, `不给退钱`/`概不退费`→`预付款退还`, `压身份证`/`交毕业证`→`扣押居民身份证`, `不干了赔钱`/`离职罚款`→`约定劳动者违约金`) with NumPy cosine similarity.
  - Optional remote provider: if `settings.embedding_api_key` is non-empty, compute embeddings via OpenAI-compatible `/embeddings` endpoint with cached law embeddings and automatic fallback to local semantic vector on network error.
- **Fusion**: RRF `1 / (60 + rank_bm25) + 1 / (60 + rank_vec)` + mild category affinity boost (`+0.0025` when `category` matches `law.categories`, never hard-dropping cross-category `民法典`), strictly filtered first by `corpus.filter_for_role(role)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `uv run pytest tests/test_retriever.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/app/rag/retriever.py backend/tests/test_retriever.py
git commit -m "feat: implement dual-channel hybrid RAG retriever with RRF and role isolation"
```

---

### Task 4: Strict Law-ID Whitelist Verifier & Deterministic Hydrator

**Files:**
- Create: `clauseguard-ai/backend/app/rag/verifier.py`
- Test: `clauseguard-ai/backend/tests/test_verifier.py`

**Interfaces:**
- Consumes: `LawCorpus`, `ClauseItem`, `RiskItem`, `HydratedCitation`, `UserRole`
- Produces:
  - `RawLLMRiskItem(BaseModel)`: `clause_id: str`, `risk_level: RiskLevel`, `title: str`, `plain_explanation: str`, `cited_law_ids: list[str]`, `suggested_revision: str`, `negotiation_script: str`
  - `VerificationReport(BaseModel)`: `verified_risks: list[RiskItem]`, `hallucinations_blocked: int`, `invalid_clause_ids_dropped: int`, `clauses_needing_repair: list[str]`, `blocked_law_ids: list[str]`
  - `verify_and_hydrate_risks(raw_risks: list[RawLLMRiskItem], clauses: list[ClauseItem], allowed_law_ids: set[str], corpus: LawCorpus, role: UserRole = "auto") -> VerificationReport`
  - `hydrate_law_ids(law_ids: list[str], allowed_law_ids: set[str], corpus: LawCorpus, role: UserRole = "auto") -> tuple[list[HydratedCitation], list[str]]` (reused by `/api/diff` and `/api/followup`)

- [ ] **Step 1: Write failing tests in `backend/tests/test_verifier.py`**

Include tests *(Review Focus #4)*:
- `test_hydrates_valid_law_ids_verbatim_from_corpus`: valid `law_id` in `allowed_law_ids` returns `citation_status="verified"` and `official_text == corpus.get(law_id).official_text`.
- `test_blocks_fabricated_and_unretrieved_law_ids_and_marks_repair`: LLM outputs `["FAKE-999"]` or an ID outside `allowed_law_ids` -> `hallucinations_blocked >= 1`, `blocked_law_ids` records it, `clauses_needing_repair` includes that `clause_id`, and the resulting `RiskItem` has `citation_status == "general_fairness_notice"` with `citations == []` (zero leaked fake text).
- `test_blocks_labor_law_id_when_role_is_intern_even_if_in_corpus`: if `role="intern"` and `LDHTF-19` slips into raw output -> blocked (`hallucinations_blocked == 1`) and stripped.
- `test_drops_nonexistent_clause_id`: risk referencing `"C99"` not in `clauses` is dropped cleanly with `invalid_clause_ids_dropped == 1`.

- [ ] **Step 2: Run tests to verify failure**

Run: `uv run pytest tests/test_verifier.py -v`
Expected: FAIL

- [ ] **Step 3: Implement `backend/app/rag/verifier.py`**

Implement strict Pydantic validation, `clause_id` membership check, closed-book intersection against `allowed_law_ids & role_allowed_ids`, deterministic verbatim hydration from `LawCorpus`, tracking of `hallucinations_blocked` and `clauses_needing_repair`, and graceful downgrade to `citation_status = "general_fairness_notice"` with clear honest copy when no verified statute remains.

- [ ] **Step 4: Run tests to verify pass**

Run: `uv run pytest tests/test_verifier.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/app/rag/verifier.py backend/tests/test_verifier.py
git commit -m "feat: add strict law-ID whitelist verifier and verbatim statutory hydrator"
```

---

### Task 5: Contract Diff Engine, LLM Client/Prompts, Preset Samples & Full Offline Demo Engine

**Files:**
- Create: `clauseguard-ai/backend/data/samples.json`
- Create: `clauseguard-ai/backend/app/rag/diff_engine.py`
- Create: `clauseguard-ai/backend/app/llm/__init__.py`
- Create: `clauseguard-ai/backend/app/llm/prompts.py`
- Create: `clauseguard-ai/backend/app/llm/client.py`
- Create: `clauseguard-ai/backend/app/llm/demo_fallback.py`
- Test: `clauseguard-ai/backend/tests/test_diff_and_llm.py`

**Interfaces:**
- Consumes: `parser`, `retriever`, `verifier`, `corpus`, `schemas`, `config`
- Produces:
  - `compute_substantive_diffs(old_text: str, new_text: str) -> list[RawDiffItem]` in `diff_engine.py` (normalizes whitespace & punctuation noise before comparing; produces inline word/char diff tokens `[{ op: "equal"|"delete"|"insert", text }]`)
  - `ContractReviewService(corpus, retriever, settings)` in `client.py`:
    - `async review_contract(text, category, role, demo_mode, on_stage=None) -> ReviewResult` (handles `> 25`-clause automatic chunk batching, 1 targeted clause-level repair retry when `clauses_needing_repair` is non-empty, `LLMServiceError` with sanitized Chinese user message)
    - `async diff_contracts(old_text, new_text, category, role, demo_mode) -> DiffResult`
    - `async answer_followup(req: FollowUpRequest) -> FollowUpResponse`
  - `load_samples(corpus: LawCorpus) -> dict` in `demo_fallback.py` (3 preset contracts: `rental_trap`, `employment_offer_trap`, `non_compete_training_trap` + 1 preset diff pair `offer_v1_vs_v2`, with all preset citations hydrated directly from `laws.json`)

- [ ] **Step 1: Write failing tests in `backend/tests/test_diff_and_llm.py`**

Include tests *(Review Focus #4 & #5)*:
- `test_diff_ignores_whitespace_and_punctuation_noise_but_catches_sneaky_edits`: only changes in punctuation/spacing yield `0` substantive diffs; changing `试用期1个月` to `试用期6个月` and adding `无经济补偿竞业限制` yields exact substantive diffs with inline tokens.
- `test_review_batches_long_contracts_over_25_clauses`: 30-clause contract triggers 2 LLM batch calls via mocked async client and merges verified risks cleanly.
- `test_targeted_single_clause_repair_retry_fixes_hallucination`: mocked LLM returns `FAKE-999` on `C02` in pass 1, then repair call receives ONLY `C02` + its whitelist and returns valid `ZFLZ-2025-10`; final result has `hallucinations_blocked >= 1`, `citation_status == "verified"`, and verbatim official text.
- `test_llm_error_sanitization_never_leaks_api_key`: mocked 401/429 exception containing fake `sk-secret-12345` produces friendly Chinese message with `"sk-secret-12345" not in message`.
- `test_offline_demo_works_for_presets_and_custom_review_diff_followup`: tests preset rental sample, custom pasted rental/intern contract (with intern boundary notice!), custom diff, and demo follow-up Q&A — all return valid `Pydantic` models with 100% corpus-verified citations.

- [ ] **Step 2: Run tests to verify failure**

Run: `uv run pytest tests/test_diff_and_llm.py -v`
Expected: FAIL

- [ ] **Step 3: Create `data/samples.json` and implement `diff_engine.py`, `prompts.py`, `client.py`, `demo_fallback.py`**

- Ensure every sample contract feels painfully realistic for fresh grads (租房: 押金不退+赔3月+维修全担+阳台隔断+随时开门查房; 入职劳动: 1年合同6个月试用期+自愿放弃社保+扣身份证+违约金5万; 竞业与培训: 基层岗位全行业3年无补偿竞业+培训贷概不退费).
- Ensure `demo_fallback.py` custom analyzer runs real `parser` + `retriever` + `risk_patterns` + classic numeric checks (probation > 6m, non-compete > 2y, liquidated damages traps) and clearly marks `analysis_source = "offline_demo"`.
- Ensure every `ReviewResult` appends `role_notice` whenever `effective_role == "intern"` and includes the calm `12348 / 12333 / 12315` public legal aid note.

- [ ] **Step 4: Run tests to verify pass**

Run: `uv run pytest tests/test_diff_and_llm.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/data/samples.json backend/app/rag/diff_engine.py backend/app/llm backend/tests/test_diff_and_llm.py
git commit -m "feat: add diff engine, LLM orchestrator with targeted repair, and full offline demo"
```

---

### Task 6: Eval Benchmark, Deterministic Eval Runner, Rate Limiter & FastAPI REST/SSE Server

**Files:**
- Create: `clauseguard-ai/backend/data/eval_benchmark.json`
- Create: `clauseguard-ai/backend/app/eval/__init__.py`
- Create: `clauseguard-ai/backend/app/eval/runner.py`
- Create: `clauseguard-ai/backend/scripts/run_llm_eval.py`
- Create: `clauseguard-ai/backend/app/api/__init__.py`
- Create: `clauseguard-ai/backend/app/api/rate_limit.py`
- Create: `clauseguard-ai/backend/app/api/routes.py`
- Create: `clauseguard-ai/backend/app/main.py`
- Test: `clauseguard-ai/backend/tests/test_api_and_eval.py`

**Interfaces:**
- Consumes: `LawCorpus`, `HybridRetriever`, `ContractReviewService`, `parser`, `verifier`, `Settings`
- Produces:
  - `run_local_eval(corpus: LawCorpus, retriever: HybridRetriever) -> EvalRunResult` in `eval/runner.py`
  - FastAPI `app` in `app/main.py` exposing: `GET /api/health`, `GET /api/samples`, `GET /api/laws`, `POST /api/parse`, `POST /api/review/stream`, `POST /api/followup`, `POST /api/diff`, `POST /api/eval/run`, plus SPA static fallback for `frontend/dist` when present.

- [ ] **Step 1: Write failing tests in `backend/tests/test_api_and_eval.py`**

Include tests *(Review Focus #1, #2, #5)*:
- `test_eval_benchmark_has_20_risky_and_4_benign_and_hybrid_beats_or_matches_bm25`: runs `POST /api/eval/run`, verifies `risky_count == 20`, `benign_count == 4`, `hybrid.recall_at_3 >= bm25.recall_at_3`, `hybrid.recall_at_3 >= 0.85`, `adversarial_verifier.total_probes == 10`, `adversarial_verifier.leaked_hallucinations == 0`, `benign_false_positive_rate <= 0.25`, and `llm_snapshot is None` when snapshot file is absent (no fabricated numbers).
- `test_all_core_rest_and_sse_endpoints`: tests `/api/health`, `/api/samples`, `/api/laws?category=rental&q=押金`, `/api/parse` (valid `.txt` + scanned PDF returning `422` + oversized `>5MB` returning `413`), `/api/review/stream` (verifies ordered SSE `stage` events `parsing`→`retrieving`→`analyzing`→`verifying`→`result`), `/api/diff`, `/api/followup`.
- `test_rate_limiter_enforces_online_limit_and_exempts_demo_and_eval`: sets limit to `2`/hour, verifies 3rd online review returns `429` with friendly Chinese message while demo review, `/api/laws`, and `/api/eval/run` still succeed with `200`.

- [ ] **Step 2: Run tests to verify failure**

Run: `uv run pytest tests/test_api_and_eval.py -v`
Expected: FAIL

- [ ] **Step 3: Create `data/eval_benchmark.json` and implement `eval/runner.py`, `scripts/run_llm_eval.py`, `api/rate_limit.py`, `api/routes.py`, `main.py`**

- Craft 24 realistic fresh-grad contract clauses in `eval_benchmark.json`: 20 risky clauses (deliberately mixing formal wording and colloquial wording so Hybrid RRF clearly beats BM25-only on colloquial queries!) + 4 clearly fair/lawful benign control clauses (e.g., standard legal 1-month probation on 1-year contract, standard mutual repair division, standard 30-day resignation notice, standard refundable deposit return within 7 days).
- In `eval/runner.py`, include 10 deterministic adversarial verifier probes (fake IDs, abolished `《合同法》`, intern-ineligible labor law, cross-clause unretrieved IDs) proving `10/10` intercepted (`0.0%` leaked).
- In `/api/review/stream`, wrap SSE generator to catch `asyncio.CancelledError` / client disconnect cleanly without unhandled error logs.

- [ ] **Step 4: Run full backend test suite**

Run: `uv run pytest -v`
Expected: PASS (100% green across all backend test files)

- [ ] **Step 5: Commit**

```bash
git add backend/data/eval_benchmark.json backend/app/eval backend/scripts backend/app/api backend/app/main.py backend/tests/test_api_and_eval.py
git commit -m "feat: add Eval Lab runner, rate limiter, and FastAPI REST/SSE endpoints"
```

---

### Task 7: Frontend Scaffold & 「纸墨法务书房」 Main Review Workbench

**Files:**
- Create: `clauseguard-ai/frontend/package.json`
- Create: `clauseguard-ai/frontend/vite.config.ts`
- Create: `clauseguard-ai/frontend/tsconfig.json`
- Create: `clauseguard-ai/frontend/vitest.config.ts`
- Create: `clauseguard-ai/frontend/index.html`
- Create: `clauseguard-ai/frontend/public/favicon.svg`
- Create: `clauseguard-ai/frontend/src/index.css`
- Create: `clauseguard-ai/frontend/src/types/api.ts`
- Create: `clauseguard-ai/frontend/src/lib/api.ts`
- Create: `clauseguard-ai/frontend/src/lib/export-report.ts`
- Create: `clauseguard-ai/frontend/src/components/NavRail.tsx`
- Create: `clauseguard-ai/frontend/src/components/ContractPaper.tsx`
- Create: `clauseguard-ai/frontend/src/components/RiskInspector.tsx`
- Create: `clauseguard-ai/frontend/src/components/ImportModal.tsx`
- Create: `clauseguard-ai/frontend/src/components/ReviewWorkbench.tsx`
- Create: `clauseguard-ai/frontend/src/App.tsx`
- Create: `clauseguard-ai/frontend/src/main.tsx`
- Test: `clauseguard-ai/frontend/tests/review-workbench.test.tsx`

**Interfaces:**
- Consumes: Backend REST & SSE APIs (`/api/health`, `/api/samples`, `/api/parse`, `/api/review/stream`, `/api/followup`) via Vite dev proxy (`/api` -> `http://127.0.0.1:8000`) and same-origin in production.
- Produces:
  - `NavTab = "review" | "diff" | "laws" | "eval"`
  - `streamReview(req, { signal, onStage })` in `src/lib/api.ts` with `AbortController` support
  - `buildMarkdownReport(contractTitle: string, result: ReviewResult) -> string` in `src/lib/export-report.ts`

- [ ] **Step 1: Scaffold `frontend/` with `pnpm` (React 19 + Vite + TypeScript + Tailwind CSS v4 + `lucide-react` + Vitest + `@testing-library/react` + `jsdom`)**

Configure `src/index.css` with Warm Paper & Ink visual tokens (`#F6F3EC`, `#FFFFFF`, `#E6E0D3`, `#163A2E`, `#1C1917`, `#B91C1C`, `#B45309`, `#15803D`, serif heading stack, `overflow-x: clip`, crisp editorial paper elevation — completely distinct from DebugMate).

- [ ] **Step 2: Write failing frontend tests in `frontend/tests/review-workbench.test.tsx`**

Include tests *(Review Focus #5)*:
- `renders preloaded sample contract immediately and syncs right inspector when clicking a risky clause`
- `aborts stale in-flight review stream when user switches sample so old result never overwrites new selection`
- `shows top error banner with 1-click switch to offline demo mode on API failure`
- `generates clean Markdown report containing official verified law citations and 12348 notice`

- [ ] **Step 3: Run tests to verify failure**

Run: `pnpm test` (cwd: `clauseguard-ai/frontend`)
Expected: FAIL

- [ ] **Step 4: Implement `NavRail`, `ContractPaper`, `RiskInspector`, `ImportModal`, `ReviewWorkbench`, `api.ts`, `export-report.ts`, and `App.tsx`**

- Desktop: `64px` fixed emerald left icon rail (`审阅` / `对比` / `法规库` / `评测`); Mobile (`<768px`): fixed bottom 4-tab bar + clean `合同原文 / 风险批注 (N)` top toggle inside ReviewWorkbench.
- Zero landing hero bloat: opens straight into preloaded high-risk rental contract with slim top bar (`样本切换` · `+ 导入合同` · `演示/在线AI` · `导出报告`).
- Clicking any underlined/highlighted clause in `ContractPaper` focuses its detail card in `RiskInspector` (plain explanation + `法条100%官方核验` badge + collapsible verbatim official law text with effective date & scope note + 1-click copy negotiation script + collapsible follow-up input + calm `12348/12333/12315` legal aid bar).
- Display prominent `role_notice` card whenever `result.role_notice` is present (student internship legal boundary).
- Wire `AbortController` + monotonic request ID guard so rapid sample switching or new import cancels previous SSE stream cleanly.

- [ ] **Step 5: Run tests & TypeScript check**

Run: `pnpm test && pnpm typecheck`
Expected: PASS (0 TS errors, all Vitest tests green)

- [ ] **Step 6: Commit**

```bash
git add frontend/
git commit -m "feat: build Warm Paper & Ink editorial contract review workbench"
```

---

### Task 8: Frontend Secondary Views — Version Diff, Verified Law Browser & Eval Lab

**Files:**
- Create: `clauseguard-ai/frontend/src/components/DiffView.tsx`
- Create: `clauseguard-ai/frontend/src/components/LawsView.tsx`
- Create: `clauseguard-ai/frontend/src/components/EvalView.tsx`
- Modify: `clauseguard-ai/frontend/src/App.tsx` (connect the 3 views cleanly)
- Test: `clauseguard-ai/frontend/tests/secondary-views.test.tsx`

**Interfaces:**
- Consumes: `fetchLaws`, `runDiff`, `runLocalEval`, `parseDocument` from `src/lib/api.ts`; `SamplePack` from `src/types/api.ts`
- Produces: Complete interactive `DiffView`, `LawsView`, and `EvalView` seamlessly matching the `#F6F3EC` paper + `#163A2E` emerald aesthetic.

- [ ] **Step 1: Write failing tests in `frontend/tests/secondary-views.test.tsx`**

Include tests:
- `DiffView loads preset sneaky offer diff and highlights insertions/deletions with verified law basis`
- `LawsView filters official PRC statutes by category and keyword and displays effective date + verbatim text`
- `EvalView runs live local evaluation, renders BM25 vs Hybrid comparison bars, and shows 0.0% leaked hallucination probes`

- [ ] **Step 2: Run tests to verify failure**

Run: `pnpm test`
Expected: FAIL

- [ ] **Step 3: Implement `DiffView.tsx`, `LawsView.tsx`, `EvalView.tsx` and wire into `App.tsx`**

- `DiffView`: preloaded sneaky HR offer diff sample + upload/paste custom old vs new + substantive-only diff cards with inline strikethrough red / added green spans + verified law risk analysis.
- `LawsView`: search input + category pills (`全部 / 租房 / 劳动就业 / 竞业保密 / 消费维权`) + clean editorial cards displaying official verbatim text, effective date, authority, plain summary, and common red-flag patterns (all 40 official statutes).
- `EvalView`: 4 clean metric KPI cards (`Top-3 召回率` / `MRR 排序质量` / `防幻觉拦截率 100%` / `安全条款误报率`), visual horizontal bar comparison (`BM25 Only` vs `Hybrid RRF`), `实时重跑本地评测` button, expandable per-clause retrieval hit inspector, 10-probe adversarial verifier result table, and transparent LLM snapshot card (only shown if `llm_snapshot` exists; never fabricated).

- [ ] **Step 4: Run tests, typecheck & production Vite build**

Run: `pnpm test && pnpm typecheck && pnpm build`
Expected: PASS (`frontend/dist` created cleanly)

- [ ] **Step 5: Commit**

```bash
git add frontend/
git commit -m "feat: add version diff, verified law library browser, and live Eval Lab views"
```

---

### Task 9: Single-Container Docker, GitHub Actions CI, Live Browser Verification & Portfolio Docs

**Files:**
- Create: `clauseguard-ai/.dockerignore`
- Create: `clauseguard-ai/Dockerfile`
- Create: `clauseguard-ai/.github/workflows/ci.yml`
- Create: `clauseguard-ai/README.md`
- Create: `clauseguard-ai/LEARNING_LOG.md`
- Modify: `d:\agent.deepseek\Gemini\AI应用开发\PROJECT_STATUS.md`

**Interfaces:**
- Consumes: Complete `backend/` + built `frontend/dist`
- Produces: Production-ready single-container ModelScope Docker image definition, CI workflow, live browser verification evidence (desktop `1440×900` + mobile `390×844`), and complete 0-base learning/resume documentation.

- [ ] **Step 1: Author `Dockerfile`, `.dockerignore`, and `.github/workflows/ci.yml`**

- Two-stage `Dockerfile`: Stage 1 (`node:22-alpine` + `pnpm`) builds `frontend/dist`; Stage 2 (`python:3.13-slim` + `uv`) installs backend dependencies (`--frozen` / `pyproject.toml`), copies `backend/` and `frontend/dist`, exposes `7860`, runs `uvicorn app.main:app --host 0.0.0.0 --port 7860`.
- CI runs `uv run pytest -v`, `pnpm typecheck`, `pnpm test`, and `pnpm build`.

- [ ] **Step 2: Run full end-to-end verification (Backend pytest + Frontend typecheck/test/build + Real Uvicorn server + Browser Visual Inspection)**

- Run `uv run pytest -v` and `pnpm typecheck && pnpm test && pnpm build`.
- Start real `uvicorn app.main:app --host 127.0.0.1 --port 7860` serving `frontend/dist` and verify via browser subagent on desktop (`1440×900`) and mobile (`390×844`):
  - Instant-open preloaded rental contract, clicking risky clauses syncs right inspector & verbatim 2025 `《住房租赁条例》` text;
  - Switching to Internship sample shows student internship legal boundary notice;
  - Import modal pastes custom contract and runs streaming review cleanly;
  - Diff view highlights sneaky edits cleanly;
  - Laws browser searches and displays 2025 statutes cleanly;
  - Eval Lab reruns live local evaluation and displays real BM25 vs Hybrid lift + 0.0% leaked hallucination;
  - Zero horizontal overflow on mobile (`390×844`), zero console/network errors, visually distinct from DebugMate.

- [ ] **Step 3: Write `README.md`, `LEARNING_LOG.md`, and update parent `PROJECT_STATUS.md`**

- `LEARNING_LOG.md`: 0-base plain-Chinese glossary (FastAPI, Pydantic, RAG, BM25, Embedding/Semantic Vector, RRF, Citation Whitelist Grounding, SSE, Diff, Eval/Recall@3/MRR, Multi-stage Docker), key engineering & product decisions, resume bullets for both AI App Engineer & AI PM, and top 5 interview Q&As.
- Update `PROJECT_STATUS.md` with accurate verified test counts, features, and next deployment checklist (GitHub repo push + ModelScope Studio Docker deploy).

- [ ] **Step 4: Final commit**

```bash
git add .dockerignore Dockerfile .github/workflows/ci.yml README.md LEARNING_LOG.md
git commit -m "chore: add Docker deployment, CI pipeline, and portfolio documentation"
```
