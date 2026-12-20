from __future__ import annotations

import io
from docx import Document
from fastapi.testclient import TestClient

from app.main import create_app
from app.rag.corpus import load_default_corpus
from app.rag.exporter import build_annotated_docx
from app.rag.fact_extractor import extract_key_facts
from app.rag.retriever import HybridRetriever
from app.llm.demo_fallback import load_samples, review_offline_demo


def test_extract_key_facts_rental_employment_and_intern():
    corpus = load_default_corpus()
    samples = load_samples(corpus)["contracts"]
    by_id = {s["sample_id"]: s for s in samples}

    rental_facts = extract_key_facts(by_id["rental_trap"]["text"], "rental")
    rental_labels = {f.label: f.value for f in rental_facts}
    assert any("2600" in v for v in rental_labels.values())
    assert any("押金" in k for k in rental_labels)
    assert any("期限" in k or "租期" in k for k in rental_labels)
    assert len(rental_facts) <= 4

    emp_facts = extract_key_facts(by_id["employment_offer_trap"]["text"], "employment")
    emp_vals = " ".join(f.value for f in emp_facts)
    assert "8000" in emp_vals
    assert "六个月" in emp_vals or "6个月" in emp_vals
    assert "20000" in emp_vals
    assert len(emp_facts) <= 4

    intern_facts = extract_key_facts(by_id["intern_training_trap"]["text"], "consumer_service")
    intern_vals = " ".join(f.value for f in intern_facts)
    assert "16800" in intern_vals
    assert "30000" in intern_vals
    assert len(intern_facts) <= 4


def test_samples_and_offline_review_include_key_facts_and_fallback_strategy():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)

    samples = load_samples(corpus)["contracts"]
    for s in samples:
        review = s["preset_review"]
        assert len(review["key_facts"]) >= 2
        for risk in review["risks"]:
            assert risk["fallback_strategy"].strip(), f"Missing fallback_strategy in {s['sample_id']} {risk['clause_id']}"

    custom = review_offline_demo(
        "房屋租赁合同\n第一条 租金押金\n月租金3200元，押金3200元，租期一年，提前退租押金不退。",
        title="自定义租房",
        category="rental",
        role="tenant",
        corpus=corpus,
        retriever=retriever,
    )
    assert len(custom.key_facts) >= 2
    assert len(custom.risks) >= 1
    assert custom.risks[0].fallback_strategy.strip()


def test_build_annotated_docx_in_memory_contains_clauses_laws_and_fallback():
    corpus = load_default_corpus()
    samples = load_samples(corpus)["contracts"]
    review_dict = samples[0]["preset_review"]

    from app.schemas import ReviewResult

    review = ReviewResult.model_validate(review_dict)
    raw_bytes = build_annotated_docx(review)
    assert len(raw_bytes) > 2000

    doc = Document(io.BytesIO(raw_bytes))
    full_text = "\n".join(p.text for p in doc.paragraphs)
    for table in doc.tables:
        for row in table.rows:
            full_text += "\n" + " ".join(cell.text for cell in row.cells)

    assert "毕业生首次租房合同" in full_text
    assert "《住房租赁条例》" in full_text
    assert "底线折中方案" in full_text
    assert "12348" in full_text
    assert "2600" in full_text


def test_export_docx_endpoint_returns_valid_word_attachment():
    app = create_app()
    with TestClient(app) as client:
        samples = client.get("/api/samples").json()
        review_payload = samples["contracts"][0]["preset_review"]

        resp = client.post("/api/export/docx", json={"result": review_payload})
        assert resp.status_code == 200
        assert (
            resp.headers["content-type"]
            == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        assert "attachment;" in resp.headers.get("content-disposition", "")

        doc = Document(io.BytesIO(resp.content))
        joined = "\n".join(p.text for p in doc.paragraphs)
        assert "毕业生首次租房合同" in joined
        assert "《住房租赁条例》" in joined


def test_export_docx_sanitizes_xml_control_chars_and_caps_key_facts_table():
    app = create_app()
    with TestClient(app) as client:
        samples = client.get("/api/samples").json()
        review_payload = samples["contracts"][0]["preset_review"]
        review_payload["contract_title"] = "PDF\x00导出\x0c合同\x0b标题\x1f\x7f"
        review_payload["summary"]["headline"] = "含控制符\x0c摘要\x00结论"
        review_payload["clauses"][0]["text"] = "第一条 押金\x0c分页符\x0b换行\x00空字节"
        review_payload["risks"][0]["title"] = "押金风险\x0b标题\x00"
        review_payload["key_facts"] = [
            {"label": f"要素{i}\x00", "value": f"数值{i}\x0c\x0b"}
            for i in range(12)
        ]

        resp = client.post("/api/export/docx", json={"result": review_payload})
        assert resp.status_code == 200
        assert resp.headers["cache-control"] == "no-store"

        doc = Document(io.BytesIO(resp.content))
        joined = "\n".join(p.text for p in doc.paragraphs)
        assert "PDF导出" in joined
        assert "分页符" in joined
        assert "\x00" not in joined
        assert "\x0c" not in joined
        assert "\x0b" not in joined
        assert len(doc.tables) == 1
        assert len(doc.tables[0].columns) == 8
