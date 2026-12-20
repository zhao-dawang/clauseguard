from app.rag.corpus import load_default_corpus


def test_corpus_contains_exact_40_verified_current_laws():
    corpus = load_default_corpus()
    laws = corpus.all_laws()
    assert len(laws) == 40
    ids = [law.law_id for law in laws]
    assert len(set(ids)) == 40

    # Verify 2025 newly enacted statutes & exact corrected article numbers
    zflz12 = corpus.get("ZFLZ-2025-12")
    assert zflz12 is not None
    assert "暴力" in zflz12.official_text
    assert zflz12.effective_date == "2025-09-15"

    ldjs13 = corpus.get("LDJS2-2025-13")
    assert ldjs13 is not None
    assert "商业秘密" in ldjs13.official_text
    assert ldjs13.effective_date == "2025-09-01"

    ldjs14 = corpus.get("LDJS2-2025-14")
    assert ldjs14 is not None
    assert "在职期间" in ldjs14.official_text

    ldjs19 = corpus.get("LDJS2-2025-19")
    assert ldjs19 is not None
    assert "社会保险费" in ldjs19.official_text

    # Ensure zero abolished Contract Law citations & complete fields
    for law in laws:
        assert "《中华人民共和国合同法》" not in law.law_name
        assert law.status == "现行有效"
        assert len(law.official_text.strip()) >= 15
        assert len(law.plain_summary.strip()) >= 10
        assert len(law.categories) >= 1
        assert len(law.applicable_roles) >= 1


def test_intern_role_hard_excludes_formal_labor_statutes():
    corpus = load_default_corpus()
    intern_laws = corpus.filter_for_role("intern")
    assert len(intern_laws) > 0
    for law in intern_laws:
        assert "劳动合同法" not in law.law_name
        assert "劳动争议" not in law.law_name
    assert any(law.law_id == "MFD-497" for law in intern_laws)
    assert any(law.law_id == "MFD-585" for law in intern_laws)


def test_corpus_search_filters_by_category_and_keyword():
    corpus = load_default_corpus()
    rental_deposit = corpus.search(category="rental", q="押金")
    assert any(law.law_id == "ZFLZ-2025-10" for law in rental_deposit)
    consumer_prepay = corpus.search(category="consumer_service", q="预付款")
    assert any(law.law_id == "XBF-TL-2024-22" for law in consumer_prepay)


def test_corpus_search_matches_scope_note_keywords():
    corpus = load_default_corpus()
    hits_12315 = corpus.search(q="12315")
    assert any("12315" in law.scope_note for law in hits_12315)
    hits_12345 = corpus.search(q="12345")
    assert any("12345" in law.scope_note for law in hits_12345)
