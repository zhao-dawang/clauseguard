import json
from unittest.mock import AsyncMock

import pytest

from app.config import Settings
from app.llm.client import ContractReviewService, LLMServiceError
from app.llm.demo_fallback import load_samples
from app.rag.corpus import load_default_corpus
from app.rag.diff_engine import compute_substantive_diffs
from app.rag.retriever import HybridRetriever
from app.schemas import FollowUpRequest


def test_diff_ignores_whitespace_and_punctuation_noise_but_catches_sneaky_edits():
    old_clean = "第一条 试用期\n本合同期限一年，试用期为 1 个月。\n第二条 保密\n乙方应保守甲方商业秘密。"
    new_noise = "第一条 试用期\n本合同期限一年,试用期为1个月!\n\n第二条 保密\n乙方应保守甲方商业秘密。"
    assert compute_substantive_diffs(old_clean, new_noise) == []

    new_sneaky = (
        "第一条 试用期\n本合同期限一年，试用期为6个月。\n"
        "第二条 保密与竞业\n乙方应保守甲方商业秘密，且离职后3年内不得进入任何互联网企业，无经济补偿。"
    )
    diffs = compute_substantive_diffs(old_clean, new_sneaky)
    assert len(diffs) == 2
    assert any(tok.op == "insert" and "6" in tok.text for tok in diffs[0].tokens)
    assert any(tok.op == "insert" and "无经济补偿" in tok.text for tok in diffs[1].tokens)


@pytest.mark.asyncio
async def test_review_batches_long_contracts_over_25_clauses():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)
    settings = Settings(ai_api_key="sk-test-key-secret")
    service = ContractReviewService(corpus, retriever, settings)

    long_contract = "\n\n".join(
        f"第{i}条 租赁约定\n乙方须按时支付租金，若违约押金不退并另赔三个月租金。"
        for i in range(1, 31)
    )

    call_count = 0

    async def fake_completion(system_prompt: str, user_prompt: str):
        nonlocal call_count
        call_count += 1
        # Return one valid risk on the first clause of each batch
        cid = "C01" if call_count == 1 else "C26"
        return (
            json.dumps(
                {
                    "risks": [
                        {
                            "clause_id": cid,
                            "risk_level": "high",
                            "title": "押金克扣与高额违约金",
                            "plain_explanation": "同时扣押金再赔3个月明显过高。",
                            "cited_law_ids": ["ZFLZ-2025-10"],
                            "suggested_revision": "明确违约金上限为1个月租金。",
                            "negotiation_script": "房东您好，建议把违约金降到1个月押金封顶。",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
            120,
            80,
        )

    service._call_llm_json = fake_completion  # type: ignore[method-assign]
    result = await service.review_contract(
        long_contract,
        contract_type="rental",
        user_role="tenant",
        demo_mode=False,
    )
    assert call_count == 2
    assert len(result.clauses) == 30
    assert len(result.risks) == 2
    assert all(r.citation_status == "verified" for r in result.risks)


@pytest.mark.asyncio
async def test_targeted_single_clause_repair_retry_fixes_hallucination():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)
    settings = Settings(ai_api_key="sk-test-key-secret")
    service = ContractReviewService(corpus, retriever, settings)

    contract = (
        "第一条 租金\n月租金3000元，按月支付。\n"
        "第二条 押金与解约\n退房时房东可无理由扣留押金，且乙方提前退租押金不退。"
    )
    calls: list[str] = []

    async def fake_completion(system_prompt: str, user_prompt: str):
        calls.append(user_prompt)
        if len(calls) == 1:
            return (
                json.dumps(
                    {
                        "risks": [
                            {
                                "clause_id": "C02",
                                "risk_level": "high",
                                "title": "无故扣押金陷阱",
                                "plain_explanation": "无理由扣押金侵害租客权益。",
                                "cited_law_ids": ["FAKE-999"],
                                "suggested_revision": "写明押金退还时间与扣减标准。",
                                "negotiation_script": "房东您好，按最新住房租赁条例，押金扣减情形需要明确约定。",
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
                100,
                60,
            )
        # Second call is targeted repair for C02 ONLY
        assert "C02" in user_prompt
        return (
            json.dumps(
                {
                    "risks": [
                        {
                            "clause_id": "C02",
                            "risk_level": "high",
                            "title": "无故扣押金陷阱",
                            "plain_explanation": "无理由扣押金侵害租客权益。",
                            "cited_law_ids": ["ZFLZ-2025-10"],
                            "suggested_revision": "写明押金退还时间与扣减标准。",
                            "negotiation_script": "房东您好，按最新住房租赁条例，押金扣减情形需要明确约定。",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
            90,
            60,
        )

    service._call_llm_json = fake_completion  # type: ignore[method-assign]
    result = await service.review_contract(
        contract, contract_type="rental", user_role="tenant", demo_mode=False
    )
    assert len(calls) == 2
    assert result.stats.hallucinations_blocked >= 1
    assert len(result.risks) == 1
    assert result.risks[0].citation_status == "verified"
    assert result.risks[0].citations[0].law_id == "ZFLZ-2025-10"
    assert (
        result.risks[0].citations[0].official_text
        == corpus.get("ZFLZ-2025-10").official_text
    )


@pytest.mark.asyncio
async def test_llm_error_sanitization_never_leaks_api_key():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)
    settings = Settings(ai_api_key="sk-secret-12345-never-leak")
    service = ContractReviewService(corpus, retriever, settings)

    service._raw_openai_request = AsyncMock(  # type: ignore[method-assign]
        side_effect=RuntimeError("401 Unauthorized for key sk-secret-12345-never-leak")
    )

    with pytest.raises(LLMServiceError) as exc_info:
        await service.review_contract(
            "第一条 押金约定\n提前退租押金不退。",
            contract_type="rental",
            user_role="tenant",
            demo_mode=False,
        )
    assert "sk-secret-12345-never-leak" not in str(exc_info.value)
    assert "密钥" in str(exc_info.value) or "离线演示" in str(exc_info.value)


@pytest.mark.asyncio
async def test_offline_demo_works_for_presets_and_custom_review_diff_followup():
    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus)
    service = ContractReviewService(corpus, retriever, Settings(ai_api_key=""))

    samples = load_samples(corpus)
    assert len(samples["contracts"]) == 3
    assert "diff_sample" in samples

    # Custom student internship contract in demo mode must show intern boundary notice & exclude labor law
    intern_text = (
        "在校大学生实习协议\n"
        "第一条 实习安全\n实习期间发生任何人身安全事故均由乙方自负，甲方概不负责。\n"
        "第二条 提前结束实习\n乙方提前结束实习须支付违约金20000元。"
    )
    res = await service.review_contract(intern_text, demo_mode=True)
    assert res.effective_role == "intern"
    assert res.role_notice is not None and "在校" in res.role_notice
    assert len(res.risks) >= 1
    for r in res.risks:
        for c in r.citations:
            assert "劳动合同法" not in c.law_name

    # Custom diff in demo mode
    diff_res = await service.diff_contracts(
        "第一条 试用期\n合同期一年，试用期一个月。",
        "第一条 试用期\n合同期一年，试用期六个月，且自愿放弃社保每月补贴300元。",
        contract_type="employment",
        user_role="employee",
        demo_mode=True,
    )
    assert diff_res.substantive_change_count == 1
    assert len(diff_res.changes[0].citations) >= 1

    # Follow-up in demo mode
    followup = await service.answer_followup(
        FollowUpRequest(
            question="如果房东退房时拿正常磨损扣我押金怎么办？",
            clauses=res.clauses,
            risks=res.risks,
            user_role="tenant",
            contract_type="rental",
            demo_mode=True,
        )
    )
    assert followup.analysis_source == "offline_demo"
    assert any(c.law_id == "ZFLZ-2025-10" for c in followup.citations)
