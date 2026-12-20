import io
import json
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app.config import Settings
from app.main import create_app


def _make_client(rate_limit: int = 20, ai_key: str = "") -> TestClient:
    app = create_app(Settings(ai_api_key=ai_key, rate_limit_per_hour=rate_limit))
    return TestClient(app)


def test_eval_benchmark_has_20_risky_and_4_benign_and_hybrid_beats_or_matches_bm25():
    client = _make_client()
    resp = client.post("/api/eval/run")
    assert resp.status_code == 200
    data = resp.json()

    assert data["risky_count"] == 20
    assert data["benign_count"] == 4
    assert data["hybrid"]["recall_at_3"] >= data["bm25"]["recall_at_3"]
    assert data["hybrid"]["recall_at_3"] >= 0.85
    assert data["hybrid"]["mrr"] >= data["bm25"]["mrr"]

    adv = data["adversarial_verifier"]
    assert adv["total_probes"] == 10
    assert adv["passed_probes"] == 10
    assert adv["leaked_hallucinations"] == 0
    assert adv["block_rate"] == 1.0

    benign = data["benign_control"]
    assert benign["total_benign"] == 4
    assert benign["false_positive_rate"] <= 0.25
    assert data["llm_snapshot"] is None


def test_all_core_rest_and_sse_endpoints():
    client = _make_client()

    # /api/health
    h = client.get("/api/health")
    assert h.status_code == 200
    h_json = h.json()
    assert h_json["laws_count"] == 40
    assert h_json["mode"] == "demo_only"

    # /api/samples
    s = client.get("/api/samples")
    assert s.status_code == 200
    s_json = s.json()
    assert len(s_json["contracts"]) == 3
    assert "diff_sample" in s_json

    # /api/laws
    laws_resp = client.get("/api/laws", params={"category": "rental", "q": "押金"})
    assert laws_resp.status_code == 200
    laws = laws_resp.json()["laws"]
    assert any(l["law_id"] == "ZFLZ-2025-10" for l in laws)

    # /api/parse — valid txt
    txt_bytes = "第一条 押金\n退房时房东无正当理由不得扣押金。".encode("utf-8")
    p_ok = client.post(
        "/api/parse",
        files={"file": ("lease.txt", txt_bytes, "text/plain")},
    )
    assert p_ok.status_code == 200
    assert p_ok.headers["cache-control"] == "no-store"
    assert p_ok.json()["clause_count"] >= 1

    # /api/parse — scanned PDF returns 422
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    buf = io.BytesIO()
    writer.write(buf)
    p_scan = client.post(
        "/api/parse",
        files={"file": ("scan.pdf", buf.getvalue(), "application/pdf")},
    )
    assert p_scan.status_code == 422
    assert p_scan.headers["cache-control"] == "no-store"
    assert "扫描" in p_scan.json()["detail"]

    # /api/parse — oversized >5MB returns 413
    p_big = client.post(
        "/api/parse",
        files={"file": ("big.txt", b"x" * (5 * 1024 * 1024 + 5), "text/plain")},
    )
    assert p_big.status_code == 413
    assert p_big.headers["cache-control"] == "no-store"

    # /api/parse-images — demo mode returns 422 with no-store
    pi_demo = client.post(
        "/api/parse-images",
        json={"images": ["data:image/png;base64,iVBORw0KGgo="], "demo_mode": True},
    )
    assert pi_demo.status_code == 422
    assert pi_demo.headers["cache-control"] == "no-store"

    # /api/review/stream — SSE stages + final result
    with client.stream(
        "POST",
        "/api/review/stream",
        json={
            "text": "第一条 押金\n乙方提前退租押金不退，且另赔3个月租金。",
            "contract_type": "rental",
            "user_role": "tenant",
            "demo_mode": True,
        },
    ) as stream_resp:
        assert stream_resp.status_code == 200
        assert stream_resp.headers["cache-control"] == "no-store"
        events: list[tuple[str, dict]] = []
        current_event = "message"
        for line in stream_resp.iter_lines():
            if line.startswith("event:"):
                current_event = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                events.append((current_event, json.loads(line.split(":", 1)[1].strip())))
        stage_names = [payload["stage"] for ev, payload in events if ev == "stage"]
        assert stage_names == ["parsing", "retrieving", "analyzing", "verifying"]
        result_events = [payload for ev, payload in events if ev == "result"]
        assert len(result_events) == 1
        assert result_events[0]["summary"]["high_count"] >= 1

    # /api/diff
    diff_resp = client.post(
        "/api/diff",
        json={
            "old_text": "第一条 试用期\n合同期一年，试用期一个月。",
            "new_text": "第一条 试用期\n合同期一年，试用期六个月。",
            "contract_type": "employment",
            "user_role": "employee",
            "demo_mode": True,
        },
    )
    assert diff_resp.status_code == 200
    assert diff_resp.headers["cache-control"] == "no-store"
    assert diff_resp.json()["substantive_change_count"] == 1

    # /api/followup
    fu_resp = client.post(
        "/api/followup",
        json={
            "question": "房东扣押金怎么维权？",
            "clauses": [],
            "risks": [],
            "user_role": "tenant",
            "contract_type": "rental",
            "demo_mode": True,
        },
    )
    assert fu_resp.status_code == 200
    assert fu_resp.headers["cache-control"] == "no-store"
    assert len(fu_resp.json()["citations"]) >= 1

    # /api/export/docx
    docx_resp = client.post("/api/export/docx", json={"result": result_events[0]})
    assert docx_resp.status_code == 200
    assert docx_resp.headers["cache-control"] == "no-store"


def test_parse_images_online_success_sets_no_store_header():
    app = create_app(Settings(ai_api_key="sk-fake-online", rate_limit_per_hour=10))
    app.state.review_service.extract_text_from_images = AsyncMock(
        return_value="第一条 押金\n退房时房东无正当理由不得扣押金。"
    )
    client = TestClient(app)
    resp = client.post(
        "/api/parse-images",
        json={"images": ["data:image/png;base64,iVBORw0KGgo="], "demo_mode": False},
    )
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "no-store"
    assert resp.json()["clause_count"] >= 1


def test_rate_limiter_enforces_online_limit_and_exempts_demo_and_eval():
    app = create_app(Settings(ai_api_key="sk-fake-online", rate_limit_per_hour=2))
    # Mock raw LLM call so online requests succeed fast without real network
    service = app.state.review_service
    service._call_llm_json = AsyncMock(
        return_value=(json.dumps({"risks": []}, ensure_ascii=False), 50, 20)
    )
    client = TestClient(app)

    payload = {
        "text": "第一条 租金\n月租金3000元。",
        "contract_type": "rental",
        "user_role": "tenant",
        "demo_mode": False,
    }
    assert client.post("/api/review/stream", json=payload).status_code == 200
    assert client.post("/api/review/stream", json=payload).status_code == 200
    third = client.post("/api/review/stream", json=payload)
    assert third.status_code == 429
    assert "频繁" in third.json()["detail"] or "上限" in third.json()["detail"]

    # Demo mode, /api/laws, and /api/eval/run remain exempt
    demo_payload = {**payload, "demo_mode": True}
    assert client.post("/api/review/stream", json=demo_payload).status_code == 200
    assert client.get("/api/laws").status_code == 200
    assert client.post("/api/eval/run").status_code == 200
