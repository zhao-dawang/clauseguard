from app.config import Settings
from app.rag.corpus import load_default_corpus
from app.rag.retriever import HybridRetriever


def test_hybrid_retrieves_colloquial_social_security_and_balcony_traps():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)

    ss_results = retriever.retrieve(
        "公司让我签承诺书，自愿放弃五险一金，每月多发300元补贴",
        category="employment",
        role="employee",
        top_k=5,
    )
    ss_top3 = [r.law.law_id for r in ss_results[:3]]
    assert "LDJS2-2025-19" in ss_top3

    balcony_results = retriever.retrieve(
        "房东把客厅阳台隔成单间单独租给我住",
        category="rental",
        role="tenant",
        top_k=5,
    )
    balcony_top3 = [r.law.law_id for r in balcony_results[:3]]
    assert "ZFLZ-2025-07" in balcony_top3

    probation_results = retriever.retrieve(
        "试用期六个月但合同只签了一年，工资只发一半",
        category="employment",
        role="employee",
        top_k=5,
    )
    probation_top5 = [r.law.law_id for r in probation_results]
    assert "LDHTF-19" in probation_top5
    assert "LDHTF-20" in probation_top5


def test_intern_role_hard_excludes_labor_laws_even_on_labor_keywords():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)

    results = retriever.retrieve(
        "实习期间提前离职须赔偿违约金两万元并免除甲方人身安全责任",
        category="employment",
        role="intern",
        top_k=5,
    )
    assert len(results) == 5
    for r in results:
        assert "劳动合同法" not in r.law.law_name
        assert "劳动争议" not in r.law.law_name
    top3_ids = [r.law.law_id for r in results[:3]]
    assert any(lid in top3_ids for lid in ("MFD-585", "MFD-497", "MFD-506"))


def test_returns_fixed_top_k_with_component_scores_and_remote_fallback():
    corpus = load_default_corpus()
    bad_settings = Settings(
        embedding_api_key="sk-fake-test",
        embedding_base_url="http://127.0.0.1:1/v1",
        embedding_model="text-embedding-test",
    )
    retriever = HybridRetriever(corpus, settings=bad_settings)
    results = retriever.retrieve(
        "房东不让我自己去办租房备案，还说退房时要换锁赶人",
        category="rental",
        role="tenant",
        top_k=5,
    )
    assert len(results) == 5
    for item in results:
        assert item.rrf_score > 0
        assert item.bm25_rank >= 1
        assert item.vector_rank >= 1
    top5_ids = [r.law.law_id for r in results]
    assert "ZFLZ-2025-08" in top5_ids or "ZFLZ-2025-12" in top5_ids
