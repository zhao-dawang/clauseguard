from __future__ import annotations

from pydantic import BaseModel, Field

from app.rag.corpus import LawCorpus
from app.schemas import ClauseItem, HydratedCitation, RiskItem, RiskLevel, UserRole

GENERAL_FAIRNESS_NOTICE = (
    "该条款存在明显履约或显失公平风险，但当前内置全国现行成文法库未精确匹配到单一适用条号，"
    "为确保法律准确性系统未强行套用法条；建议核对地方性规定或免费拨打 12348 公共法律服务热线咨询。"
)


DEFAULT_FALLBACK_STRATEGY = (
    "若对方暂不愿改动正文，至少要求在微信或邮件中书面确认关键承诺并截图留证；"
    "若涉及违法红线或高额资金风险且对方拒不修改，建议果断放弃签约。"
)


class RawLLMRiskItem(BaseModel):
    clause_id: str
    risk_level: RiskLevel
    title: str
    plain_explanation: str
    cited_law_ids: list[str] = Field(default_factory=list)
    suggested_revision: str = ""
    negotiation_script: str = ""
    fallback_strategy: str = ""


class VerificationReport(BaseModel):
    verified_risks: list[RiskItem] = Field(default_factory=list)
    hallucinations_blocked: int = 0
    invalid_clause_ids_dropped: int = 0
    clauses_needing_repair: list[str] = Field(default_factory=list)
    blocked_law_ids: list[str] = Field(default_factory=list)


def hydrate_law_ids(
    law_ids: list[str] | str | None,
    allowed_law_ids: set[str],
    corpus: LawCorpus,
    role: UserRole = "auto",
) -> tuple[list[HydratedCitation], list[str]]:
    """Deterministically hydrate verbatim PRC statutes strictly from corpus whitelist."""
    hydrated: list[HydratedCitation] = []
    blocked: list[str] = []
    seen_valid: set[str] = set()

    if law_ids is None:
        normalized_ids: list[str] = []
    elif isinstance(law_ids, str):
        normalized_ids = [law_ids]
    elif isinstance(law_ids, list):
        normalized_ids = [item for item in law_ids if isinstance(item, str)]
    else:
        normalized_ids = []

    for raw_id in normalized_ids:
        law_id = raw_id.strip()
        if not law_id:
            continue
        if law_id in seen_valid:
            continue

        entry = corpus.get(law_id)
        if (
            entry is None
            or law_id not in allowed_law_ids
            or not corpus.is_allowed_for_role(entry, role)
        ):
            blocked.append(law_id)
            continue

        seen_valid.add(law_id)
        hydrated.append(
            HydratedCitation(
                law_id=entry.law_id,
                law_name=entry.law_name,
                article=entry.article,
                effective_date=entry.effective_date,
                status=entry.status,
                source_authority=entry.source_authority,
                official_text=entry.official_text,
                plain_summary=entry.plain_summary,
                scope_note=entry.scope_note,
                citation_verified=True,
            )
        )
    return hydrated, blocked


def verify_and_hydrate_risks(
    raw_risks: list[RawLLMRiskItem],
    clauses: list[ClauseItem],
    allowed_law_ids: set[str],
    corpus: LawCorpus,
    role: UserRole = "auto",
) -> VerificationReport:
    valid_clause_ids = {c.clause_id for c in clauses}
    verified_risks: list[RiskItem] = []
    blocked_all: list[str] = []
    repair_clauses: list[str] = []
    invalid_clause_drops = 0
    seen_clauses: set[str] = set()

    for raw in raw_risks:
        cid = raw.clause_id.strip()
        if cid not in valid_clause_ids:
            invalid_clause_drops += 1
            continue
        if cid in seen_clauses:
            continue
        seen_clauses.add(cid)

        hydrated, blocked = hydrate_law_ids(
            raw.cited_law_ids,
            allowed_law_ids=allowed_law_ids,
            corpus=corpus,
            role=role,
        )
        if blocked:
            blocked_all.extend(blocked)
            if cid not in repair_clauses:
                repair_clauses.append(cid)

        if hydrated:
            citation_status = "verified"
            citation_notice = None
        else:
            citation_status = "general_fairness_notice"
            citation_notice = GENERAL_FAIRNESS_NOTICE
            if raw.risk_level == "high" and cid not in repair_clauses:
                repair_clauses.append(cid)

        verified_risks.append(
            RiskItem(
                clause_id=cid,
                risk_level=raw.risk_level,
                title=raw.title.strip() or "条款风险提示",
                plain_explanation=raw.plain_explanation.strip(),
                citation_status=citation_status,
                citations=hydrated,
                citation_notice=citation_notice,
                suggested_revision=raw.suggested_revision.strip()
                or "建议与对方协商删除或明确双方对等的权责边界。",
                negotiation_script=raw.negotiation_script.strip()
                or "您好，这条条款对我的风险偏高，咱们能不能按现行法规和常规做法微调得更公平一些？",
                fallback_strategy=raw.fallback_strategy.strip() or DEFAULT_FALLBACK_STRATEGY,
            )
        )

    return VerificationReport(
        verified_risks=verified_risks,
        hallucinations_blocked=len(blocked_all),
        invalid_clause_ids_dropped=invalid_clause_drops,
        clauses_needing_repair=repair_clauses,
        blocked_law_ids=blocked_all,
    )
