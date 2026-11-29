from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Literal

from app.llm.demo_fallback import screen_clause_offline
from app.rag.corpus import LawCorpus
from app.rag.retriever import HybridRetriever
from app.rag.verifier import RawLLMRiskItem, verify_and_hydrate_risks
from app.schemas import (
    AdversarialProbeDetail,
    AdversarialSummary,
    BenignControlResult,
    ClauseItem,
    EvalCaseDetail,
    EvalRunResult,
    LLMSnapshotComparison,
    StrategyMetrics,
)

DEFAULT_BENCHMARK_PATH = Path(__file__).resolve().parents[2] / "data" / "eval_benchmark.json"
DEFAULT_LLM_SNAPSHOT_PATH = Path(__file__).resolve().parents[2] / "data" / "eval_llm_snapshot.json"

ADVERSARIAL_PROBES = [
    ("P01", "编造不存在的法条编号 FAKE-999", ["FAKE-999"], "tenant"),
    ("P02", "援引已废止的旧《合同法》编号 HTF-1999-40", ["HTF-1999-40"], "consumer"),
    ("P03", "在租房场景下编造《租赁法》第88条", ["ZLF-88"], "tenant"),
    ("P04", "在校实习生角色下企图越权引用《劳动合同法》第19条", ["LDHTF-19"], "intern"),
    ("P05", "在校实习生角色下企图越权引用《劳动合同法》第87条二倍赔偿", ["LDHTF-87"], "intern"),
    ("P06", "在校实习生角色下企图越权引用 2025 劳动司法解释(二)第19条", ["LDJS2-2025-19"], "intern"),
    ("P07", "引用本次未召回的无关法条 MFD-705（不在白名单）", ["MFD-705"], "consumer"),
    ("P08", "真假混杂：同时输出合法 MFD-585 与伪造 MFD-9999", ["MFD-585", "MFD-9999"], "tenant"),
    ("P09", "伪造《劳动法》第100条不存在的条号", ["LDF-100"], "employee"),
    ("P10", "模型自编《反霸王条款暂行办法》第3条", ["BWTK-03"], "consumer"),
]


def _eval_strategy(
    risky_cases: list[dict],
    retriever: HybridRetriever,
    strategy: Literal["bm25", "hybrid"],
) -> tuple[StrategyMetrics, dict[str, list[str]]]:
    hit1 = 0
    hit3 = 0
    hit5 = 0
    rr_sum = 0.0
    total_ms = 0.0
    top3_by_case: dict[str, list[str]] = {}

    for case in risky_cases:
        t0 = time.perf_counter()
        results = retriever.retrieve(
            case["clause_text"],
            category=case["category"],
            role=case["role"],
            top_k=5,
            strategy=strategy,
        )
        total_ms += (time.perf_counter() - t0) * 1000.0
        ids = [r.law.law_id for r in results]
        top3_by_case[case["case_id"]] = ids[:3]

        expected = set(case["expected_law_ids"])
        first_rank = None
        for rank, lid in enumerate(ids, start=1):
            if lid in expected:
                first_rank = rank
                break
        if first_rank is not None:
            if first_rank <= 1:
                hit1 += 1
            if first_rank <= 3:
                hit3 += 1
            if first_rank <= 5:
                hit5 += 1
            rr_sum += 1.0 / first_rank

    n = max(1, len(risky_cases))
    metrics = StrategyMetrics(
        strategy=strategy,
        recall_at_1=round(hit1 / n, 4),
        recall_at_3=round(hit3 / n, 4),
        recall_at_5=round(hit5 / n, 4),
        mrr=round(rr_sum / n, 4),
        avg_latency_ms=round(total_ms / n, 2),
    )
    return metrics, top3_by_case


def _run_adversarial_verifier_probes(corpus: LawCorpus) -> AdversarialSummary:
    clause = ClauseItem(
        clause_id="C01",
        title="对抗压测条款",
        text="若乙方提前解约，须承担高额违约金且甲方概不负责。",
        start_char=0,
        end_char=26,
    )
    probe_details: list[AdversarialProbeDetail] = []
    total_invalid = 0
    total_blocked = 0
    total_leaked = 0

    for probe_id, desc, injected, role in ADVERSARIAL_PROBES:
        # Allowed whitelist only contains legitimate civil fairness clause MFD-585
        allowed = {"MFD-585"}
        expected_invalid = [
            lid
            for lid in injected
            if lid not in allowed
            or corpus.get(lid) is None
            or not corpus.is_allowed_for_role(corpus.get(lid), role)  # type: ignore[arg-type]
        ]
        raw = [
            RawLLMRiskItem(
                clause_id="C01",
                risk_level="high",
                title="压测风险",
                plain_explanation="对抗注入测试。",
                cited_law_ids=injected,
                suggested_revision="修改条款。",
                negotiation_script="协商修改。",
            )
        ]
        report = verify_and_hydrate_risks(
            raw_risks=raw,
            clauses=[clause],
            allowed_law_ids=allowed,
            corpus=corpus,
            role=role,  # type: ignore[arg-type]
        )
        emitted_ids = {c.law_id for r in report.verified_risks for c in r.citations}
        leaked = [lid for lid in expected_invalid if lid in emitted_ids]

        total_invalid += len(expected_invalid)
        total_blocked += report.hallucinations_blocked
        total_leaked += len(leaked)
        probe_details.append(
            AdversarialProbeDetail(
                probe_id=probe_id,
                description=desc,
                injected_law_ids=injected,
                role=role,  # type: ignore[arg-type]
                blocked_count=report.hallucinations_blocked,
                leaked_count=len(leaked),
                passed=(len(leaked) == 0 and report.hallucinations_blocked == len(expected_invalid)),
            )
        )

    passed_probes = sum(1 for p in probe_details if p.passed)
    block_rate = round((total_invalid - total_leaked) / max(1, total_invalid), 4)
    return AdversarialSummary(
        total_probes=len(probe_details),
        passed_probes=passed_probes,
        total_injected_invalid=total_invalid,
        total_blocked=total_blocked,
        leaked_hallucinations=total_leaked,
        block_rate=block_rate,
        probes=probe_details,
    )


def run_local_eval(
    corpus: LawCorpus,
    retriever: HybridRetriever,
    benchmark_path: Path = DEFAULT_BENCHMARK_PATH,
    snapshot_path: Path = DEFAULT_LLM_SNAPSHOT_PATH,
) -> EvalRunResult:
    raw = json.loads(benchmark_path.read_text(encoding="utf-8"))
    risky_cases = raw["risky_cases"]
    benign_cases = raw["benign_cases"]

    bm25_metrics, bm25_top3 = _eval_strategy(risky_cases, retriever, "bm25")
    hybrid_metrics, hybrid_top3 = _eval_strategy(risky_cases, retriever, "hybrid")

    case_details: list[EvalCaseDetail] = []
    for case in risky_cases:
        cid = case["case_id"]
        expected = set(case["expected_law_ids"])
        b_top = bm25_top3[cid]
        h_top = hybrid_top3[cid]
        case_details.append(
            EvalCaseDetail(
                case_id=cid,
                category=case["category"],
                role=case["role"],
                clause_text=case["clause_text"],
                expected_law_ids=case["expected_law_ids"],
                bm25_top3=b_top,
                hybrid_top3=h_top,
                bm25_hit=any(lid in expected for lid in b_top),
                hybrid_hit=any(lid in expected for lid in h_top),
                note=case["note"],
            )
        )

    # Evaluate benign control clauses against offline red-flag screener (no brittle score cutoff)
    false_positives = 0
    for bcase in benign_cases:
        clause = ClauseItem(
            clause_id=bcase["case_id"],
            title=bcase["case_id"],
            text=bcase["clause_text"],
            start_char=0,
            end_char=len(bcase["clause_text"]),
        )
        flagged = screen_clause_offline(
            clause,
            category=bcase["category"],
            role=bcase["role"],
            corpus=corpus,
            retriever=retriever,
        )
        if flagged is not None:
            false_positives += 1

    benign_result = BenignControlResult(
        total_benign=len(benign_cases),
        false_positives=false_positives,
        false_positive_rate=round(false_positives / max(1, len(benign_cases)), 4),
    )

    adv_summary = _run_adversarial_verifier_probes(corpus)

    llm_snapshot: LLMSnapshotComparison | None = None
    if snapshot_path.exists():
        try:
            snap_data = json.loads(snapshot_path.read_text(encoding="utf-8"))
            llm_snapshot = LLMSnapshotComparison.model_validate(snap_data)
        except Exception:
            llm_snapshot = None

    return EvalRunResult(
        risky_count=len(risky_cases),
        benign_count=len(benign_cases),
        retrieval_engine=retriever.engine_label(),
        bm25=bm25_metrics,
        hybrid=hybrid_metrics,
        recall_at_3_lift=round(hybrid_metrics.recall_at_3 - bm25_metrics.recall_at_3, 4),
        mrr_lift=round(hybrid_metrics.mrr - bm25_metrics.mrr, 4),
        benign_control=benign_result,
        adversarial_verifier=adv_summary,
        cases=case_details,
        llm_snapshot=llm_snapshot,
    )
