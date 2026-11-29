import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageSquare,
  Scale,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { askFollowUp } from "../lib/api";
import type { FollowUpResponse, ReviewResult, RiskItem } from "../types/api";

interface RiskInspectorProps {
  result: ReviewResult;
  selectedClauseId: string | null;
  onSelectClause: (clauseId: string) => void;
  demoMode: boolean;
}

export function RiskInspector({
  result,
  selectedClauseId,
  onSelectClause,
  demoMode,
}: RiskInspectorProps) {
  const [expandedLaws, setExpandedLaws] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [followUpAnswer, setFollowUpAnswer] = useState<FollowUpResponse | null>(null);
  const [followUpError, setFollowUpError] = useState<string | null>(null);

  // Clear contract-specific follow-up Q&A and expanded statute state whenever contract switches
  useEffect(() => {
    setExpandedLaws({});
    setFollowUpOpen(false);
    setQuestion("");
    setFollowUpAnswer(null);
    setFollowUpError(null);
  }, [result]);

  const selectedRisk: RiskItem | undefined = result.risks.find(
    (r) => r.clause_id === selectedClauseId,
  );
  const selectedClause = result.clauses.find((c) => c.clause_id === selectedClauseId);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback ignored in headless tests
    }
  };

  const handleFollowUp = async () => {
    if (!question.trim() || asking) return;
    setAsking(true);
    setFollowUpError(null);
    try {
      const resp = await askFollowUp({
        question: question.trim(),
        clauses: result.clauses,
        risks: result.risks,
        user_role: result.effective_role,
        contract_type: result.effective_category,
        demo_mode: demoMode,
      });
      setFollowUpAnswer(resp);
    } catch (err) {
      setFollowUpError(err instanceof Error ? err.message : "追问失败，请稍后重试。");
    } finally {
      setAsking(false);
    }
  };

  const toggleLaw = (key: string) => {
    setExpandedLaws((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <aside
      aria-label="风险批注与官方依据抽屉"
      className="editorial-drawer rounded-2xl border p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Compact Overview Strip */}
      <div className="space-y-2.5 pb-3.5 border-b border-[#E6E0D3]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold bg-[#FEF2F2] text-[#B91C1C]">
              高危 {result.summary.high_count}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold bg-[#FFFBEB] text-[#B45309]">
              注意 {result.summary.medium_count}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium bg-[#F0FDF4] text-[#15803D]">
              正常 {result.summary.safe_count}
            </span>
          </div>

          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#163A2E] border border-[#A7F3D0]">
            <ShieldCheck className="w-3.5 h-3.5" />
            法条 100% 官方核验
          </span>
        </div>

        <p className="text-xs font-medium text-[#292524] leading-relaxed">
          {result.summary.headline}
        </p>

        {/* Quick Risk Jump Pills */}
        {result.risks.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {result.risks.map((risk, idx) => {
              const active = risk.clause_id === selectedClauseId;
              const isHigh = risk.risk_level === "high";
              return (
                <button
                  key={risk.clause_id}
                  type="button"
                  onClick={() => onSelectClause(risk.clause_id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                    active
                      ? isHigh
                        ? "bg-[#B91C1C] text-white border-[#B91C1C]"
                        : "bg-[#B45309] text-white border-[#B45309]"
                      : "bg-white text-[#44403C] border-[#E6E0D3] hover:border-[#163A2E]/40"
                  }`}
                >
                  {String(idx + 1).padStart(2, "0")} · {risk.title.slice(0, 12)}
                  {risk.title.length > 12 ? "…" : ""}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Clause Detail */}
      {selectedRisk ? (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              {selectedClause && (
                <div className="text-[11px] text-[#78716C] mb-0.5">
                  {selectedClause.title}
                </div>
              )}
              <h3 className="font-editorial text-base font-bold text-[#1C1917]">
                {selectedRisk.title}
              </h3>
            </div>
            <span
              className={`shrink-0 px-2 py-0.5 rounded-md text-xs font-semibold ${
                selectedRisk.risk_level === "high"
                  ? "bg-[#FEE2E2] text-[#991B1B]"
                  : "bg-[#FEF3C7] text-[#92400E]"
              }`}
            >
              {selectedRisk.risk_level === "high" ? "高危陷阱" : "需要留意"}
            </span>
          </div>

          {/* Plain Language Explanation */}
          <div className="rounded-xl bg-white border border-[#E6E0D3] p-3.5">
            <div className="text-xs font-semibold text-[#163A2E] mb-1.5">
              为什么是坑（大白话解读）
            </div>
            <p className="text-[13.5px] leading-relaxed text-[#292524]">
              {selectedRisk.plain_explanation}
            </p>
          </div>

          {/* Verified Statutory Citations */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#163A2E]">
              <span className="flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5" />
                现行官方成文法依据（系统硬校验回填）
              </span>
            </div>

            {selectedRisk.citations.length > 0 ? (
              selectedRisk.citations.map((cit) => {
                const key = `${selectedRisk.clause_id}-${cit.law_id}`;
                const expanded = Boolean(expandedLaws[key]);
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-[#DFD8C8] bg-[#F5F1E7] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-xs font-bold text-[#163A2E]">
                        {cit.law_name} {cit.article}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/80 text-[#163A2E] border border-[#D8D0BE]">
                        {cit.effective_date} 施行 · {cit.status}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#44403C]">
                      {cit.plain_summary}
                    </p>
                    <button
                      type="button"
                      onClick={() => toggleLaw(key)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#163A2E] hover:underline cursor-pointer"
                    >
                      {expanded ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" /> 收起官方逐字原文
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" /> 展开官方逐字原文核对
                        </>
                      )}
                    </button>
                    {expanded && (
                      <div className="rounded-lg bg-white border border-[#E6E0D3] p-2.5 text-xs leading-relaxed text-[#292524] space-y-1.5">
                        <p>“{cit.official_text}”</p>
                        <div className="text-[11px] text-[#78716C] pt-1 border-t border-[#F0ECE3]">
                          来源：{cit.source_authority} · 适用边界：{cit.scope_note}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs leading-relaxed text-[#92400E]">
                {selectedRisk.citation_notice ||
                  "当前内置全国成文法库未精确匹配单一法条，系统拒绝编造法条，建议免费致电 12348 核实。"}
              </div>
            )}
          </div>

          {/* Revision & Copyable Negotiation Script */}
          <div className="rounded-xl bg-white border border-[#E6E0D3] p-3.5 space-y-2.5">
            <div>
              <div className="text-xs font-semibold text-[#163A2E] mb-1">建议怎么改</div>
              <p className="text-xs leading-relaxed text-[#44403C]">
                {selectedRisk.suggested_revision}
              </p>
            </div>
            <div className="pt-2 border-t border-[#F0ECE3]">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-semibold text-[#163A2E]">
                  可直接发给对方的谈判话术
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(selectedRisk.clause_id, selectedRisk.negotiation_script)
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[#F6F3EC] hover:bg-[#ECE6D9] text-[#163A2E] transition cursor-pointer"
                >
                  {copiedId === selectedRisk.clause_id ? (
                    <>
                      <Check className="w-3 h-3 text-[#15803D]" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> 一键复制
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-[#292524] bg-[#FBF9F5] rounded-lg p-2.5 border border-[#EFEAE0]">
                {selectedRisk.negotiation_script}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-[#E6E0D3] p-5 text-center space-y-2">
          <CheckCircle2 className="w-7 h-7 text-[#15803D] mx-auto" />
          <div className="text-sm font-semibold text-[#1C1917]">
            {selectedClause ? `${selectedClause.title} · 未发现明显违规` : "暂未发现高危陷阱"}
          </div>
          <p className="text-xs text-[#57534E] leading-relaxed">
            点击左侧带红/黄标记的条款，可立即查看大白话解读、官方现行法规原文和谈判话术。
          </p>
        </div>
      )}

      {/* Collapsible Follow-Up Q&A */}
      <div className="pt-2 border-t border-[#E6E0D3]">
        <button
          type="button"
          onClick={() => setFollowUpOpen((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-semibold text-[#163A2E] py-1 cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5" />
            针对这份合同继续追问（如“对方死活不改怎么办？”）
          </span>
          {followUpOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {followUpOpen && (
          <div className="mt-2.5 space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleFollowUp();
                }}
                placeholder="输入你的疑问，例如：如果房东不同意删第3条怎么谈？"
                className="flex-1 min-w-0 rounded-lg border border-[#E6E0D3] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#163A2E]"
              />
              <button
                type="button"
                onClick={() => void handleFollowUp()}
                disabled={asking || !question.trim()}
                className="px-3 py-2 rounded-lg bg-[#163A2E] text-white text-xs font-medium hover:bg-[#1F4D3D] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {asking ? "思考中" : "追问"}
              </button>
            </div>

            {followUpError && (
              <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-2.5 py-2">
                {followUpError}
              </div>
            )}

            {followUpAnswer && (
              <div className="rounded-xl bg-white border border-[#E6E0D3] p-3 space-y-2 text-xs leading-relaxed text-[#292524]">
                <p className="whitespace-pre-line">{followUpAnswer.answer}</p>
                {followUpAnswer.citations.length > 0 && (
                  <div className="pt-2 border-t border-[#F0ECE3] flex flex-wrap gap-1.5">
                    {followUpAnswer.citations.map((c) => (
                      <span
                        key={c.law_id}
                        className="px-2 py-0.5 rounded bg-[#F5F1E7] text-[#163A2E] font-medium text-[11px]"
                      >
                        {c.law_name} {c.article}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Calm Honest Legal Boundary & Free Hotlines */}
      <footer className="pt-2 border-t border-[#EAE4D8] text-[11px] leading-relaxed text-[#78716C] space-y-1">
        <p>{result.disclaimer}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-[#A8A29E] font-mono">
          <span>耗时 {result.stats.duration_ms}ms</span>
          <span>模式：{result.stats.analysis_source === "online_ai" ? "在线AI" : "离线演示"}</span>
          {result.stats.hallucinations_blocked > 0 && (
            <span className="text-[#163A2E] font-semibold">
              已拦截 {result.stats.hallucinations_blocked} 处疑似编造法条
            </span>
          )}
        </div>
      </footer>
    </aside>
  );
}
