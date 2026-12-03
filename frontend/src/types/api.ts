export type UserRole = "auto" | "tenant" | "employee" | "intern" | "consumer";
export type ContractCategory =
  | "auto"
  | "rental"
  | "employment"
  | "non_compete"
  | "consumer_service"
  | "general";
export type RiskLevel = "high" | "medium" | "low";
export type CitationStatus = "verified" | "general_fairness_notice";
export type AnalysisSource = "online_ai" | "offline_demo";
export type NavTab = "home" | "review" | "vault" | "diff" | "laws";

export interface LawEntry {
  law_id: string;
  law_name: string;
  article: string;
  effective_date: string;
  status: string;
  source_authority: string;
  categories: ContractCategory[];
  applicable_roles: string[];
  official_text: string;
  plain_summary: string;
  risk_patterns: string[];
  scope_note: string;
}

export interface ClauseItem {
  clause_id: string;
  title: string;
  text: string;
  start_char: number;
  end_char: number;
}

export interface HydratedCitation {
  law_id: string;
  law_name: string;
  article: string;
  effective_date: string;
  status: string;
  source_authority: string;
  official_text: string;
  plain_summary: string;
  scope_note: string;
  citation_verified: boolean;
}

export interface KeyFactItem {
  label: string;
  value: string;
}

export interface RiskItem {
  clause_id: string;
  risk_level: RiskLevel;
  title: string;
  plain_explanation: string;
  citation_status: CitationStatus;
  citations: HydratedCitation[];
  citation_notice: string | null;
  suggested_revision: string;
  negotiation_script: string;
  fallback_strategy?: string;
}

export interface ReviewSummary {
  overall_level: RiskLevel;
  headline: string;
  high_count: number;
  medium_count: number;
  safe_count: number;
  verified_citation_count: number;
}

export interface ReviewStats {
  duration_ms: number;
  clause_count: number;
  retrieved_laws_count: number;
  hallucinations_blocked: number;
  analysis_source: AnalysisSource;
  retrieval_engine: string;
  model_used?: string | null;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
}

export interface ReviewResult {
  contract_title: string;
  effective_category: ContractCategory;
  effective_role: UserRole;
  role_notice: string | null;
  disclaimer: string;
  key_facts?: KeyFactItem[];
  clauses: ClauseItem[];
  risks: RiskItem[];
  summary: ReviewSummary;
  stats: ReviewStats;
}

export interface SampleContract {
  sample_id: string;
  title: string;
  badge: string;
  category: ContractCategory;
  role: UserRole;
  description: string;
  text: string;
  preset_review: ReviewResult;
}

export interface DiffSample {
  title: string;
  category: ContractCategory;
  role: UserRole;
  old_text: string;
  new_text: string;
}

export interface SamplesPayload {
  contracts: SampleContract[];
  diff_sample: DiffSample;
}

export interface HealthInfo {
  status: string;
  mode: "online_ready" | "demo_only";
  laws_count: number;
  retrieval_engine: string;
  model?: string | null;
  rate_limit_per_hour?: number;
}

export interface ParseResponse {
  filename: string;
  text: string;
  char_count: number;
  clause_count: number;
  inferred_category: ContractCategory;
  inferred_role: UserRole;
  intern_auto_detected: boolean;
}

export interface DiffToken {
  op: "equal" | "delete" | "insert";
  text: string;
}

export interface DiffChangeItem {
  diff_id: string;
  change_type: "modified" | "added" | "removed";
  clause_title: string;
  old_text: string;
  new_text: string;
  tokens: DiffToken[];
  risk_level: RiskLevel;
  risk_summary: string;
  negotiation_tip: string;
  citation_status: CitationStatus;
  citations: HydratedCitation[];
}

export interface DiffResult {
  effective_category: ContractCategory;
  effective_role: UserRole;
  role_notice: string | null;
  substantive_change_count: number;
  ignored_noise_count: number;
  changes: DiffChangeItem[];
  overall_alert: string;
  analysis_source: AnalysisSource;
  disclaimer: string;
}

export interface FollowUpResponse {
  answer: string;
  citation_status: CitationStatus;
  citations: HydratedCitation[];
  hallucinations_blocked: number;
  analysis_source: AnalysisSource;
  disclaimer: string;
}

export interface StrategyMetrics {
  strategy: string;
  recall_at_1: number;
  recall_at_3: number;
  recall_at_5: number;
  mrr: number;
  avg_latency_ms: number;
}

export interface EvalCaseDetail {
  case_id: string;
  category: string;
  role: UserRole;
  clause_text: string;
  expected_law_ids: string[];
  bm25_top3: string[];
  hybrid_top3: string[];
  bm25_hit: boolean;
  hybrid_hit: boolean;
  note: string;
}

export interface AdversarialProbeDetail {
  probe_id: string;
  description: string;
  injected_law_ids: string[];
  role: UserRole;
  blocked_count: number;
  leaked_count: number;
  passed: boolean;
}

export interface EvalRunResult {
  risky_count: number;
  benign_count: number;
  retrieval_engine: string;
  bm25: StrategyMetrics;
  hybrid: StrategyMetrics;
  recall_at_3_lift: number;
  mrr_lift: number;
  benign_control: {
    total_benign: number;
    false_positives: number;
    false_positive_rate: number;
  };
  adversarial_verifier: {
    total_probes: number;
    passed_probes: number;
    total_injected_invalid: number;
    total_blocked: number;
    leaked_hallucinations: number;
    block_rate: number;
    probes: AdversarialProbeDetail[];
  };
  cases: EvalCaseDetail[];
  llm_snapshot: {
    model: string;
    measured_at: string;
    case_count: number;
    raw_llm_hallucination_rate: number;
    clauseguard_hallucination_rate: number;
    notes: string;
  } | null;
}
