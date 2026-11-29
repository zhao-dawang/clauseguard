from app.rag.corpus import load_default_corpus
from app.rag.verifier import RawLLMRiskItem, hydrate_law_ids, verify_and_hydrate_risks
from app.schemas import ClauseItem


def _sample_clauses() -> list[ClauseItem]:
    return [
        ClauseItem(
            clause_id="C01",
            title="第一条 押金与退租",
            text="乙方提前退租押金不退，且另赔3个月房租。",
            start_char=0,
            end_char=22,
        ),
        ClauseItem(
            clause_id="C02",
            title="第二条 实习离职",
            text="在校实习期间离职须赔偿违约金2万元。",
            start_char=23,
            end_char=42,
        ),
    ]


def test_hydrates_valid_law_ids_verbatim_from_corpus():
    corpus = load_default_corpus()
    clauses = _sample_clauses()
    raw = [
        RawLLMRiskItem(
            clause_id="C01",
            risk_level="high",
            title="双重违约惩罚与克扣押金",
            plain_explanation="没收押金并另赔三个月租金明显过高。",
            cited_law_ids=["ZFLZ-2025-10", "MFD-585"],
            suggested_revision="约定提前30天通知且违约金不超过1个月租金。",
            negotiation_script="房东您好，这条退租扣押金再赔3个月压力太大，建议按常规封顶1个月押金。",
        )
    ]

    report = verify_and_hydrate_risks(
        raw_risks=raw,
        clauses=clauses,
        allowed_law_ids={"ZFLZ-2025-10", "MFD-585", "MFD-497"},
        corpus=corpus,
        role="tenant",
    )
    assert report.hallucinations_blocked == 0
    assert report.clauses_needing_repair == []
    assert len(report.verified_risks) == 1
    item = report.verified_risks[0]
    assert item.citation_status == "verified"
    assert len(item.citations) == 2
    assert item.citations[0].official_text == corpus.get("ZFLZ-2025-10").official_text
    assert item.citations[1].official_text == corpus.get("MFD-585").official_text


def test_blocks_fabricated_and_unretrieved_law_ids_and_marks_repair():
    corpus = load_default_corpus()
    clauses = _sample_clauses()
    raw = [
        RawLLMRiskItem(
            clause_id="C01",
            risk_level="high",
            title="编造法条与未召回法条测试",
            plain_explanation="测试模型编造不存在法条。",
            cited_law_ids=["FAKE-999", "LDHTF-87"],
            suggested_revision="删除该霸王条款。",
            negotiation_script="麻烦修改一下这条。",
        )
    ]

    report = verify_and_hydrate_risks(
        raw_risks=raw,
        clauses=clauses,
        allowed_law_ids={"ZFLZ-2025-10", "MFD-585"},
        corpus=corpus,
        role="tenant",
    )
    assert report.hallucinations_blocked == 2
    assert set(report.blocked_law_ids) == {"FAKE-999", "LDHTF-87"}
    assert report.clauses_needing_repair == ["C01"]
    assert len(report.verified_risks) == 1
    risk = report.verified_risks[0]
    assert risk.citation_status == "general_fairness_notice"
    assert risk.citations == []
    assert risk.citation_notice is not None and "12348" in risk.citation_notice


def test_blocks_labor_law_id_when_role_is_intern_even_if_in_corpus():
    corpus = load_default_corpus()
    clauses = _sample_clauses()
    raw = [
        RawLLMRiskItem(
            clause_id="C02",
            risk_level="high",
            title="在校生实习违约金陷阱",
            plain_explanation="约定2万元离职违约金显失公平。",
            cited_law_ids=["LDHTF-25", "MFD-585"],
            suggested_revision="删除不合理违约金条款。",
            negotiation_script="您好，我是大三在校实习生，建议删除高额违约金条款。",
        )
    ]

    report = verify_and_hydrate_risks(
        raw_risks=raw,
        clauses=clauses,
        allowed_law_ids={"LDHTF-25", "MFD-585"},
        corpus=corpus,
        role="intern",
    )
    assert report.hallucinations_blocked == 1
    assert report.blocked_law_ids == ["LDHTF-25"]
    assert report.clauses_needing_repair == ["C02"]
    risk = report.verified_risks[0]
    assert [c.law_id for c in risk.citations] == ["MFD-585"]
    assert risk.citation_status == "verified"


def test_drops_nonexistent_clause_id_and_hydrate_helper_blocks_invalid():
    corpus = load_default_corpus()
    clauses = _sample_clauses()
    raw = [
        RawLLMRiskItem(
            clause_id="C99",
            risk_level="medium",
            title="幽灵条款",
            plain_explanation="不存在的条款编号。",
            cited_law_ids=["MFD-497"],
            suggested_revision="无。",
            negotiation_script="无。",
        )
    ]
    report = verify_and_hydrate_risks(
        raw_risks=raw,
        clauses=clauses,
        allowed_law_ids={"MFD-497"},
        corpus=corpus,
        role="auto",
    )
    assert report.invalid_clause_ids_dropped == 1
    assert report.verified_risks == []

    hydrated, blocked = hydrate_law_ids(
        ["MFD-497", "HTF-1999-40", "MFD-497"],
        allowed_law_ids={"MFD-497"},
        corpus=corpus,
        role="auto",
    )
    assert [c.law_id for c in hydrated] == ["MFD-497"]
    assert blocked == ["HTF-1999-40"]
