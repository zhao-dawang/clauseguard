from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

UserRole = Literal["auto", "tenant", "employee", "intern", "consumer"]
ContractCategory = Literal[
    "auto",
    "rental",
    "employment",
    "non_compete",
    "consumer_service",
    "general",
]
RiskLevel = Literal["high", "medium", "low"]
CitationStatus = Literal["verified", "general_fairness_notice"]
AnalysisSource = Literal["online_ai", "offline_demo"]


class LawEntry(BaseModel):
    law_id: str
    law_name: str
    article: str
    effective_date: str
    status: str = "现行有效"
    source_authority: str
    categories: list[ContractCategory]
    applicable_roles: list[str]
    official_text: str
    plain_summary: str
    risk_patterns: list[str] = Field(default_factory=list)
    scope_note: str


class ClauseItem(BaseModel):
    clause_id: str
    title: str
    text: str
    start_char: int
    end_char: int


class RetrievedLaw(BaseModel):
    law: LawEntry
    bm25_score: float
    vector_score: float
    rrf_score: float
    bm25_rank: int
    vector_rank: int


class HydratedCitation(BaseModel):
    law_id: str
    law_name: str
    article: str
    effective_date: str
    status: str
    source_authority: str
    official_text: str
    plain_summary: str
    scope_note: str
    citation_verified: bool = True


class KeyFactItem(BaseModel):
    label: str
    value: str


class RiskItem(BaseModel):
    clause_id: str
    risk_level: RiskLevel
    title: str
    plain_explanation: str
    citation_status: CitationStatus
    citations: list[HydratedCitation] = Field(default_factory=list)
    citation_notice: str | None = None
    suggested_revision: str
    negotiation_script: str
    fallback_strategy: str = ""


class ReviewSummary(BaseModel):
    overall_level: RiskLevel
    headline: str
    high_count: int
    medium_count: int
    safe_count: int
    verified_citation_count: int


class ReviewStats(BaseModel):
    duration_ms: int
    clause_count: int
    retrieved_laws_count: int
    hallucinations_blocked: int
    analysis_source: AnalysisSource
    retrieval_engine: str
    model_used: str | None = None
    prompt_tokens: int | None = None
    completion_tokens: int | None = None


class ReviewResult(BaseModel):
    contract_title: str
    effective_category: ContractCategory
    effective_role: UserRole
    role_notice: str | None = None
    disclaimer: str
    key_facts: list[KeyFactItem] = Field(default_factory=list)
    clauses: list[ClauseItem]
    risks: list[RiskItem]
    summary: ReviewSummary
    stats: ReviewStats


class ExportDocxRequest(BaseModel):
    result: ReviewResult


class ReviewStreamRequest(BaseModel):
    text: str = Field(..., min_length=1)
    title: str | None = None
    contract_type: ContractCategory = "auto"
    user_role: UserRole = "auto"
    demo_mode: bool = False


class ParseImagesRequest(BaseModel):
    images: list[str] = Field(..., min_length=1, max_length=6)
    demo_mode: bool = False


class ParseResponse(BaseModel):
    filename: str
    text: str
    char_count: int
    clause_count: int
    inferred_category: ContractCategory
    inferred_role: UserRole
    intern_auto_detected: bool


class DiffToken(BaseModel):
    op: Literal["equal", "delete", "insert"]
    text: str


class DiffChangeItem(BaseModel):
    diff_id: str
    change_type: Literal["modified", "added", "removed"]
    clause_title: str
    old_text: str
    new_text: str
    tokens: list[DiffToken]
    risk_level: RiskLevel
    risk_summary: str
    negotiation_tip: str
    citation_status: CitationStatus
    citations: list[HydratedCitation] = Field(default_factory=list)


class DiffRequest(BaseModel):
    old_text: str = Field(..., min_length=1)
    new_text: str = Field(..., min_length=1)
    contract_type: ContractCategory = "auto"
    user_role: UserRole = "auto"
    demo_mode: bool = False


class DiffResult(BaseModel):
    effective_category: ContractCategory
    effective_role: UserRole
    role_notice: str | None = None
    substantive_change_count: int
    ignored_noise_count: int
    changes: list[DiffChangeItem]
    overall_alert: str
    analysis_source: AnalysisSource
    disclaimer: str


class FollowUpRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=1000)
    clauses: list[ClauseItem] = Field(default_factory=list)
    risks: list[RiskItem] = Field(default_factory=list)
    user_role: UserRole = "auto"
    contract_type: ContractCategory = "auto"
    demo_mode: bool = False


class FollowUpResponse(BaseModel):
    answer: str
    citation_status: CitationStatus
    citations: list[HydratedCitation] = Field(default_factory=list)
    hallucinations_blocked: int = 0
    analysis_source: AnalysisSource
    disclaimer: str


class StrategyMetrics(BaseModel):
    strategy: str
    recall_at_1: float
    recall_at_3: float
    recall_at_5: float
    mrr: float
    avg_latency_ms: float


class EvalCaseDetail(BaseModel):
    case_id: str
    category: str
    role: UserRole
    clause_text: str
    expected_law_ids: list[str]
    bm25_top3: list[str]
    hybrid_top3: list[str]
    bm25_hit: bool
    hybrid_hit: bool
    note: str


class AdversarialProbeDetail(BaseModel):
    probe_id: str
    description: str
    injected_law_ids: list[str]
    role: UserRole
    blocked_count: int
    leaked_count: int
    passed: bool


class AdversarialSummary(BaseModel):
    total_probes: int
    passed_probes: int
    total_injected_invalid: int
    total_blocked: int
    leaked_hallucinations: int
    block_rate: float
    probes: list[AdversarialProbeDetail]


class BenignControlResult(BaseModel):
    total_benign: int
    false_positives: int
    false_positive_rate: float


class LLMSnapshotComparison(BaseModel):
    model: str
    measured_at: str
    case_count: int
    raw_llm_hallucination_rate: float
    clauseguard_hallucination_rate: float
    notes: str


class EvalRunResult(BaseModel):
    risky_count: int
    benign_count: int
    retrieval_engine: str
    bm25: StrategyMetrics
    hybrid: StrategyMetrics
    recall_at_3_lift: float
    mrr_lift: float
    benign_control: BenignControlResult
    adversarial_verifier: AdversarialSummary
    cases: list[EvalCaseDetail]
    llm_snapshot: LLMSnapshotComparison | None = None
