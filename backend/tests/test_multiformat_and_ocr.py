import base64
import json
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.rag.parser import extract_text_from_bytes


def test_extracts_html_and_rtf_and_csv_in_memory():
    html_bytes = "<html><body><h1>房屋租赁合同</h1><p>第一条 押金不退。</p></body></html>".encode("utf-8")
    html_text = extract_text_from_bytes("lease.html", html_bytes)
    assert "房屋租赁合同" in html_text
    assert "押金不退" in html_text
    assert "<p>" not in html_text

    rtf_bytes = b"{\\rtf1\\ansi First Clause: Rent is 3000 RMB.\\par Second Clause: Deposit refundable.}"
    rtf_text = extract_text_from_bytes("lease.rtf", rtf_bytes)
    assert "First Clause" in rtf_text
    assert "\\rtf1" not in rtf_text

    csv_bytes = "条款,内容\n第一条,提前退租押金不退".encode("utf-8")
    csv_text = extract_text_from_bytes("clauses.csv", csv_bytes)
    assert "提前退租押金不退" in csv_text


def test_parse_images_demo_mode_returns_clear_guidance():
    client = TestClient(create_app(Settings(ai_api_key="")))
    tiny_png = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\nfakepng").decode()
    resp = client.post(
        "/api/parse-images",
        json={"images": [tiny_png], "demo_mode": True},
    )
    assert resp.status_code == 422
    assert "识图" in resp.json()["detail"] or "在线" in resp.json()["detail"]


def test_parse_images_online_vision_extracts_clauses_and_detects_intern():
    app = create_app(Settings(ai_api_key="sk-test-vision", ai_vision_model="qwen-vl-plus"))
    app.state.review_service.extract_text_from_images = AsyncMock(
        return_value="在校大学生实习协议\n第一条 实习期间人身安全自负，甲方概不负责。\n第二条 提前结束实习须赔付违约金20000元。"
    )
    client = TestClient(app)

    tiny_jpg = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0fakejpg").decode()
    resp = client.post(
        "/api/parse-images",
        json={"images": [tiny_jpg], "demo_mode": False},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["clause_count"] >= 2
    assert data["intern_auto_detected"] is True
    assert data["inferred_role"] == "intern"


def test_parse_images_rejects_too_many_or_oversized_images():
    client = TestClient(create_app(Settings(ai_api_key="sk-test-vision")))
    tiny = "data:image/jpeg;base64," + base64.b64encode(b"abc").decode()
    resp = client.post("/api/parse-images", json={"images": [tiny] * 7, "demo_mode": False})
    assert resp.status_code == 422
