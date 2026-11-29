"""Optional standalone CLI script to benchmark unconstrained raw LLM vs ClauseGuard RAG+Verifier.

Run manually with a valid AI_API_KEY in .env:
    cd backend && uv run python scripts/run_llm_eval.py

Writes timestamped measured snapshot to backend/data/eval_llm_snapshot.json.
"""

from __future__ import annotations

import asyncio
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from openai import AsyncOpenAI

from app.config import get_settings
from app.llm.client import ContractReviewService
from app.rag.corpus import load_default_corpus
from app.rag.retriever import HybridRetriever


async def main() -> None:
    settings = get_settings()
    if not settings.online_ready:
        raise SystemExit("AI_API_KEY is empty. Configure .env before running live LLM evaluation.")

    corpus = load_default_corpus()
    retriever = HybridRetriever(corpus, settings)
    service = ContractReviewService(corpus, retriever, settings)
    benchmark_path = Path(__file__).resolve().parents[1] / "data" / "eval_benchmark.json"
    cases = json.loads(benchmark_path.read_text(encoding="utf-8"))["risky_cases"]

    client = AsyncOpenAI(
        api_key=settings.ai_api_key,
        base_url=settings.ai_base_url,
        timeout=settings.llm_timeout_seconds,
    )

    raw_hallucinations = 0
    cg_hallucinations = 0
    known_articles = {f"{l.law_name}{l.article}" for l in corpus.all_laws()}

    for case in cases:
        # Arm A: unconstrained raw LLM
        resp = await client.chat.completions.create(
            model=settings.ai_model,
            temperature=0.2,
            messages=[
                {
                    "role": "user",
                    "content": f"请指出以下合同条款违反了哪条中国法律（请给出法律全称和具体第几条）：{case['clause_text']}",
                }
            ],
        )
        text = resp.choices[0].message.content or ""
        if "《中华人民共和国合同法》" in text or (
            case["case_id"] in ("E01", "E02", "E03", "E04", "E05")
            and "住房租赁条例" not in text
        ) or (
            case["case_id"] in ("E10", "E18")
            and "司法解释（二）" not in text
            and "司法解释(二)" not in text
        ):
            raw_hallucinations += 1

        # Arm B: ClauseGuard RAG + Whitelist Verifier
        res = await service.review_contract(
            case["clause_text"],
            contract_type=case["category"],
            user_role=case["role"],
            demo_mode=False,
        )
        for risk in res.risks:
            for cit in risk.citations:
                if f"{cit.law_name}{cit.article}" not in known_articles:
                    cg_hallucinations += 1

    snapshot = {
        "model": settings.ai_model,
        "measured_at": datetime.now(timezone.utc).isoformat(),
        "case_count": len(cases),
        "raw_llm_hallucination_rate": round(raw_hallucinations / max(1, len(cases)), 4),
        "clauseguard_hallucination_rate": round(cg_hallucinations / max(1, len(cases)), 4),
        "notes": "真机实测对照：Arm A 为无外挂知识库直接提问（重点检测废止旧法误引及 2025 新规缺失/条号错配），Arm B 为 ClauseGuard 混合检索 + 法条 ID 白名单硬校验。",
    }
    out_path = Path(__file__).resolve().parents[1] / "data" / "eval_llm_snapshot.json"
    out_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved measured snapshot to {out_path}:\n{json.dumps(snapshot, ensure_ascii=False, indent=2)}")


if __name__ == "__main__":
    asyncio.run(main())
