import json
import tempfile
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.api.rate_limit import SlidingWindowRateLimiter
from app.config import Settings
from app.main import FRONTEND_DIST_DIR, create_app
from app.rag.corpus import load_default_corpus
from app.rag.retriever import HybridRetriever
from app.rag.verifier import hydrate_law_ids


def test_finding_2_parse_2mb_upload_never_touches_disk_spooled_temp_file(monkeypatch):
    """Critical #2: >1MB upload must be parsed strictly in memory without disk rollover."""
    rolled_to_disk = False
    orig_rollover = tempfile.SpooledTemporaryFile.rollover

    def track_rollover(self, *args, **kwargs):
        nonlocal rolled_to_disk
        rolled_to_disk = True
        return orig_rollover(self, *args, **kwargs)

    monkeypatch.setattr(tempfile.SpooledTemporaryFile, "rollover", track_rollover)
    client = TestClient(create_app(Settings(ai_api_key="")))

    big_txt = ("第一条 押金约定\n" + "押" * 600_000).encode("utf-8")  # ~1.8 MB (>1MB Starlette spool)
    resp = client.post("/api/parse", files={"file": ("lease.txt", big_txt, "text/plain")})
    assert resp.status_code == 422
    assert rolled_to_disk is False


def test_finding_3_spa_root_serves_html_and_blocks_traversal(tmp_path, monkeypatch):
    """Critical #3: built SPA serves index.html on / and blocks traversal / NUL bytes."""
    dist_dir = tmp_path / "dist"
    (dist_dir / "assets").mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><html><body>ClauseGuard</body></html>", encoding="utf-8")
    (tmp_path / ".env").write_text("AI_API_KEY=super-secret-never-leak\n", encoding="utf-8")
    monkeypatch.setattr("app.main.FRONTEND_DIST_DIR", dist_dir)

    client = TestClient(create_app(Settings(ai_api_key="")))

    root = client.get("/")
    assert root.status_code == 200
    assert "text/html" in root.headers.get("content-type", "")

    # Traversal and /api must never leak .env or return 500
    for path in ("/../.env", "/..%2f.env", "/%2e%2e/.env", "/assets/../../.env"):
        r = client.get(path)
        assert "AI_API_KEY" not in r.text
        assert r.status_code in (200, 404)

    bare_api = client.get("/api")
    assert bare_api.status_code == 404


def test_finding_4_exact_verbatim_official_prc_statutes_and_no_markdown_stars():
    """Important #4: official_text must be 100% verbatim against official PRC gazettes."""
    corpus = load_default_corpus()

    xbf22 = corpus.get("XBF-TL-2024-22")
    assert xbf22 is not None
    assert "按照合同约定或者交易习惯正常提供商品或者服务" in xbf22.official_text
    assert "履行本条例第二十一条规定的义务" in xbf22.official_text

    ld84 = corpus.get("LDHTF-84")
    assert ld84 is not None
    assert "扣押劳动者档案或者其他物品的，依照前款规定处罚" in ld84.official_text

    ld82 = corpus.get("LDHTF-82")
    assert ld82 is not None
    assert "二倍的工资" in ld82.official_text
    assert "两倍的工资" not in ld82.official_text

    xbf26 = corpus.get("XBF-26")
    assert xbf26 is not None
    assert "对消费者不公平、不合理的规定" in xbf26.official_text

    ldjs19 = corpus.get("LDJS2-2025-19")
    assert ldjs19 is not None
    assert "劳动合同法第三十八条第三项" in ldjs19.official_text

    # No raw markdown ** leaked into plain_summary strings
    for law in corpus.all_laws():
        assert "**" not in law.plain_summary


def test_finding_5_dockerfile_avoids_runtime_uv_sync_and_pins_pnpm():
    """Important #5: Dockerfile must not trigger PyPI sync at runtime and must pin pnpm + CI=true."""
    dockerfile_text = (Path(__file__).resolve().parents[2] / "Dockerfile").read_text(encoding="utf-8")
    assert "CI=true" in dockerfile_text
    assert "pnpm@11.7.0" in dockerfile_text
    assert "--no-sync" in dockerfile_text or ".venv/bin/uvicorn" in dockerfile_text


def test_finding_6_malformed_json_and_non_list_cited_ids_never_crash_500():
    """Important #6: malformed LLM JSON or string cited_law_ids must not raise 500."""
    corpus = load_default_corpus()
    hydrated, blocked = hydrate_law_ids(
        "LDHTF-19",  # type: ignore[arg-type]
        allowed_law_ids={"LDHTF-19"},
        corpus=corpus,
        role="employee",
    )
    assert [c.law_id for c in hydrated] == ["LDHTF-19"]
    assert blocked == []

    app = create_app(Settings(ai_api_key="sk-fake-key"))
    app.state.review_service._call_llm_json = AsyncMock(return_value=("NOT VALID JSON {{{", 10, 5))
    client = TestClient(app)

    r_diff = client.post(
        "/api/diff",
        json={
            "old_text": "第一条 试用期\n1个月",
            "new_text": "第一条 试用期\n6个月",
            "demo_mode": False,
        },
    )
    assert r_diff.status_code == 502
    assert "格式" in r_diff.json()["detail"]

    r_fu = client.post(
        "/api/followup",
        json={"question": "这合理吗？", "clauses": [], "risks": [], "demo_mode": False},
    )
    assert r_fu.status_code == 502
    assert "格式" in r_fu.json()["detail"]


def test_finding_7_followup_auto_detects_intern_role_and_excludes_labor_law():
    """Important #7: /api/followup with user_role='auto' on intern contract must exclude labor laws."""
    client = TestClient(create_app(Settings(ai_api_key="")))
    resp = client.post(
        "/api/followup",
        json={
            "question": "实习期间辞职公司要收我2万违约金和6个月试用期，这合法吗？",
            "clauses": [
                {
                    "clause_id": "C01",
                    "title": "在校大学生实习协议",
                    "text": "乙方为全日制在校大学生，实习期间提前退出须赔付违约金2万元。",
                    "start_char": 0,
                    "end_char": 34,
                }
            ],
            "risks": [],
            "user_role": "auto",
            "contract_type": "auto",
            "demo_mode": True,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    for cit in data["citations"]:
        assert "劳动合同法" not in cit["law_name"]
        assert "劳动争议" not in cit["law_name"]


def test_finding_8_rate_limit_cannot_be_spoofed_prunes_keys_and_ignores_422():
    """Important #8: X-Forwarded-For spoofing blocked, expired keys pruned, 422 doesn't burn quota."""
    limiter = SlidingWindowRateLimiter(limit_per_hour=2, window_seconds=1)
    assert limiter.check_and_record("1.2.3.4")[0] is True
    # Simulate expiry and prune
    limiter._hits["1.2.3.4"][0] -= 10
    limiter.check_and_record("5.6.7.8")
    assert "1.2.3.4" not in limiter._hits

    app = create_app(Settings(ai_api_key="sk-fake-online", rate_limit_per_hour=2))
    app.state.review_service._call_llm_json = AsyncMock(
        return_value=(json.dumps({"risks": []}), 10, 5)
    )
    client = TestClient(app)

    # Oversized 422 request MUST NOT burn quota
    oversized = {"text": "第一条 条款。" * 6000, "demo_mode": False}
    assert client.post("/api/review/stream", json=oversized).status_code == 422
    assert client.post("/api/review/stream", json=oversized).status_code == 422

    # Valid requests still have full quota=2, and rotating spoofed X-Forwarded-For cannot bypass it!
    valid = {"text": "第一条 租金\n月租3000元。", "demo_mode": False}
    assert client.post("/api/review/stream", json=valid, headers={"X-Forwarded-For": "9.9.9.1"}).status_code == 200
    assert client.post("/api/review/stream", json=valid, headers={"X-Forwarded-For": "9.9.9.2"}).status_code == 200
    third = client.post("/api/review/stream", json=valid, headers={"X-Forwarded-For": "9.9.9.3"})
    assert third.status_code == 429


def test_finding_9_remote_embedding_uses_cooldown_not_permanent_lockout():
    """Important #9: remote embedding failure must use temporary cooldown, not permanent lockout."""
    corpus = load_default_corpus()
    bad_settings = Settings(
        embedding_api_key="sk-fake",
        embedding_base_url="http://127.0.0.1:1/v1",
        embedding_model="emb-test",
    )
    retriever = HybridRetriever(corpus, settings=bad_settings)
    retriever.retrieve("押金不退", role="tenant")
    assert hasattr(retriever, "_remote_retry_after")
    assert retriever._remote_retry_after > 0


def test_round2_malformed_multipart_returns_422_with_no_store():
    """Round 2 #8: Malformed multipart payload must return 422 (not 500) with Cache-Control: no-store."""
    client = TestClient(create_app(Settings(ai_api_key="")))
    # Header line with stray CR (not followed by LF) triggers MultipartParseError in python_multipart
    malformed_body = b"--boundary123\r\nContent-Disposition: form-data; name=\"file\"\rBadHeader\r\n\r\nhello\r\n--boundary123--\r\n"
    resp = client.post(
        "/api/parse",
        content=malformed_body,
        headers={"Content-Type": "multipart/form-data; boundary=boundary123"},
    )
    assert resp.status_code == 422
    assert resp.headers["cache-control"] == "no-store"
    assert "表单格式异常" in resp.json()["detail"]


def test_round2_unhandled_500_returns_safe_json_with_no_store(monkeypatch):
    """Round 2 #8: Unexpected server errors must return clean JSON 500 with Cache-Control: no-store and zero traceback leak."""
    def explode(**_kwargs):
        raise RuntimeError("INTERNAL_SECRET_TRACEBACK_TOKEN")

    monkeypatch.setattr("app.api.routes.extract_text_from_bytes", explode)
    client = TestClient(create_app(Settings(ai_api_key="")), raise_server_exceptions=False)
    resp = client.post(
        "/api/parse",
        files={"file": ("lease.txt", "第一条 押金\n押金不退。".encode("utf-8"), "text/plain")},
    )
    assert resp.status_code == 500
    assert resp.headers["cache-control"] == "no-store"
    assert "INTERNAL_SECRET_TRACEBACK_TOKEN" not in resp.text
    assert resp.json()["detail"] == "服务内部处理异常，请稍后重试。"


def test_round2_api_laws_search_matches_scope_note():
    """Round 2 #6: GET /api/laws?q=12315 must match law.scope_note consistently with Pages local search."""
    client = TestClient(create_app(Settings(ai_api_key="")))
    resp = client.get("/api/laws", params={"q": "12315"})
    assert resp.status_code == 200
    laws = resp.json()["laws"]
    assert len(laws) >= 1
    assert any("12315" in law["scope_note"] for law in laws)
