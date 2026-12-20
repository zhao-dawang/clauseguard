import { isPages, openStudioSampleReview } from "../lib/pages";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  Send,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { askFollowUp } from "../lib/api";
import type { FollowUpResponse, ReviewResult, RiskItem } from "../types/api";

interface RiskInspectorProps {
  result: ReviewResult;
  sampleId?: string;
  selectedClauseId: string | null;
  selectedRiskIndex: number;
  onSelectRisk: (riskIndex: number) => void;
  onShowOriginal: () => void;
  demoMode: boolean;
}

type InspectorTab = "summary" | "laws" | "negotiate";

export function RiskInspector({
  result,
  sampleId,
  selectedClauseId,
  selectedRiskIndex,
  onSelectRisk,
  onShowOriginal,
  demoMode,
}: RiskInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>("summary");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [followUpAnswer, setFollowUpAnswer] = useState<FollowUpResponse | null>(null);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const followUpAbortRef = useRef<AbortController | null>(null);
  const followUpSeqRef = useRef<number>(0);

  // Reset contract-specific Q&A, copy state, and active tab whenever contract switches
  useEffect(() => {
    followUpSeqRef.current += 1;
    followUpAbortRef.current?.abort();
    followUpAbortRef.current = null;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setActiveTab("summary");
    setCopiedId(null);
    setFollowUpOpen(false);
    setQuestion("");
    setAsking(false);
    setFollowUpAnswer(null);
    setFollowUpError(null);
  }, [result]);

  useEffect(() => {
    return () => {
      followUpSeqRef.current += 1;
      followUpAbortRef.current?.abort();
      followUpAbortRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Default back to concise summary view when jumping to another clause
  useEffect(() => {
    setActiveTab("summary");
  }, [selectedRiskIndex, selectedClauseId]);
  const selectedRisk: RiskItem | undefined =
    selectedRiskIndex >= 0 ? result.risks[selectedRiskIndex] : undefined;
  const selectedClause = result.clauses.find((c) => c.clause_id === selectedClauseId);

  const handleStepRisk = (delta: number) => {
    if (result.risks.length === 0) return;
    const base = selectedRiskIndex >= 0 ? selectedRiskIndex : delta === 1 ? -1 : 0;
    const nextIdx = (base + delta + result.risks.length) % result.risks.length;
    onSelectRisk(nextIdx);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopiedId(id);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedId(null);
      }, 1800);
    } catch {
      // Fallback ignored in headless tests
    }
  };

  const handleFollowUp = async () => {
    if (!question.trim() || asking) return;
    followUpAbortRef.current?.abort();
    const controller = new AbortController();
    followUpAbortRef.current = controller;
    const reqSeq = ++followUpSeqRef.current;

    setAsking(true);
    setFollowUpError(null);
    try {
      const resp = await askFollowUp(
        {
          question: question.trim(),
          clauses: result.clauses,
          risks: result.risks,
          user_role: result.effective_role,
          contract_type: result.effective_category,
          demo_mode: demoMode,
        },
        controller.signal,
      );
      if (followUpSeqRef.current !== reqSeq || controller.signal.aborted) return;
      setFollowUpAnswer(resp);
    } catch (err) {
      if (followUpSeqRef.current !== reqSeq || controller.signal.aborted) return;
      setFollowUpError(err instanceof Error ? err.message : "追问失败，请稍后重试。");
    } finally {
      if (followUpSeqRef.current === reqSeq) {
        followUpAbortRef.current = null;
        setAsking(false);
      }
    }
  };

  return (
    <aside
      aria-label="风险批注与官方依据抽屉"
      className="editorial-drawer rounded-2xl border border-[#E6E0D3] p-5 sm:p-6 flex flex-col gap-5"
    >
      {/* Calm Overview Header + Compact Numbered Stepper */}
      <div className="space-y-2.5 pb-4 border-b border-[#EAE4D8]">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5">
            {result.summary.high_count > 0 && (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#B91C1C]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#B91C1C]" />
                高危 {result.summary.high_count}
              </span>
            )}
            {result.summary.medium_count > 0 && (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#B45309]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#B45309]" />
                留意 {result.summary.medium_count}
              </span>
            )}
            {result.summary.high_count === 0 && result.summary.medium_count === 0 && (
              <span className="font-medium text-[#163A2E]">未检出明显风险</span>
            )}
          </div>

          {result.risks.length > 1 && (
            <div className="inline-flex items-center gap-1 text-[#78716C]">
              <button
                type="button"
                aria-label="上一条风险"
                onClick={() => handleStepRisk(-1)}
                className="p-1 rounded hover:bg-[#EFEAE0] text-[#57534E] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="tabular-nums text-[11px] min-w-[34px] text-center">
                {selectedRiskIndex >= 0 ? selectedRiskIndex + 1 : 0} / {result.risks.length}
              </span>
              <button
                type="button"
                aria-label="下一条风险"
                onClick={() => handleStepRisk(1)}
                className="p-1 rounded hover:bg-[#EFEAE0] text-[#57534E] cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <p className="text-[13px] text-[#57534E] leading-relaxed">
          {result.summary.headline}
        </p>

        {/* Quiet Single-Row Numeric Risk Index */}
        {result.risks.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {result.risks.map((risk, idx) => {
              const active = idx === selectedRiskIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  title={risk.title}
                  aria-label={"第 " + (idx + 1) + " 项风险：" + risk.title}
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelectRisk(idx)}
                  className={`w-7 h-7 rounded-full text-[11px] tabular-nums transition cursor-pointer ${
                    active
                      ? "bg-[#163A2E] text-white font-medium"
                      : "border border-[#E2DACB] bg-white/70 text-[#57534E] hover:border-[#163A2E]/50"
                  }`}
                >
                  {String(idx + 1).padStart(2, "0")}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Clause Detail — 3-Tab Progressive Disclosure */}
      {selectedRisk ? (
        <div className="space-y-4">
          <div>
            {selectedClause && (
              <div className="text-[11px] text-[#8C857B] mb-1">
                {selectedClause.title}
                <span
                  className={`ml-2 font-medium ${
                    selectedRisk.risk_level === "high" ? "text-[#B91C1C]" : "text-[#B45309]"
                  }`}
                >
                  · {selectedRisk.risk_level === "high" ? "高危陷阱" : "需要留意"}
                </span>
              </div>
            )}
            <h3 className="font-editorial text-[17px] font-bold text-[#1C1917] leading-snug">
              {selectedRisk.title}
            </h3>
            {selectedClause && (
              <button
                type="button"
                onClick={onShowOriginal}
                className="mt-2 inline-flex items-center rounded-md py-2 text-xs font-semibold text-[#163A2E] underline underline-offset-4 cursor-pointer"
              >
                查看对应原文
              </button>
            )}
          </div>

          {/* Minimal Hairline Segment Tabs */}
          <div role="tablist" className="flex items-center gap-6 border-b border-[#EAE4D8] text-xs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "summary"}
              onClick={() => setActiveTab("summary")}
              className={`pb-2 transition cursor-pointer ${
                activeTab === "summary"
                  ? "text-[#163A2E] font-semibold border-b-2 border-[#163A2E] -mb-px"
                  : "text-[#8C857B] hover:text-[#1C1917]"
              }`}
            >
              核心解读
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "laws"}
              onClick={() => setActiveTab("laws")}
              className={`pb-2 transition cursor-pointer ${
                activeTab === "laws"
                  ? "text-[#163A2E] font-semibold border-b-2 border-[#163A2E] -mb-px"
                  : "text-[#8C857B] hover:text-[#1C1917]"
              }`}
            >
              官方依据 ({selectedRisk.citations.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "negotiate"}
              onClick={() => setActiveTab("negotiate")}
              className={`pb-2 transition cursor-pointer ${
                activeTab === "negotiate"
                  ? "text-[#163A2E] font-semibold border-b-2 border-[#163A2E] -mb-px"
                  : "text-[#8C857B] hover:text-[#1C1917]"
              }`}
            >
              怎么谈
            </button>
          </div>

          {/* Tab 1: Concise Summary (Default — Low Text Density) */}
          {activeTab === "summary" && (
            <div className="space-y-4">
              <p className="text-[13.5px] leading-[1.85] text-[#292524]">
                {selectedRisk.plain_explanation}
              </p>

              <div className="pt-3.5 border-t border-[#EFEAE0]">
                <div className="text-[11px] font-medium text-[#8C857B] mb-1">建议改法</div>
                <p className="text-[13px] leading-[1.75] text-[#3B3632]">
                  {selectedRisk.suggested_revision}
                </p>
              </div>

              <div className="pt-3.5 border-t border-[#EFEAE0] flex items-center justify-between gap-2 text-xs">
                {selectedRisk.citations.length > 0 ? (
                  <>
                    <span className="text-[#163A2E] font-medium truncate">
                      依据：
                      {selectedRisk.citations
                        .map((c) => `${c.law_name}${c.article}`)
                        .join("、")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("laws")}
                      className="text-[#8C857B] hover:text-[#163A2E] shrink-0 cursor-pointer"
                    >
                      看原文 →
                    </button>
                  </>
                ) : (
                  <span className="text-[#78716C] leading-relaxed">
                    {selectedRisk.citation_notice ||
                      "未精确匹配单一法条，系统拒绝编造，建议致电 12348 核实。"}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Verified Verbatim PRC Statutes */}
          {activeTab === "laws" && (
            <div className="space-y-4">
              {selectedRisk.citations.length > 0 ? (
                selectedRisk.citations.map((cit) => (
                  <div
                    key={`${selectedRisk.clause_id}-${cit.law_id}`}
                    className="space-y-2 pb-4 border-b border-[#EFEAE0] last:border-b-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                      <span className="text-[13px] font-semibold text-[#163A2E]">
                        {cit.law_name} {cit.article}
                      </span>
                      <span className="text-[11px] text-[#8C857B]">
                        {cit.effective_date} 施行 · {cit.status}
                      </span>
                    </div>
                    <blockquote className="border-l-2 border-[#163A2E]/35 pl-3.5 text-[13px] leading-[1.8] text-[#292524]">
                      “{cit.official_text}”
                    </blockquote>
                    <p className="text-[11px] text-[#8C857B] leading-relaxed">
                      {cit.source_authority} · {cit.scope_note}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-xs leading-relaxed text-[#78716C]">
                  {selectedRisk.citation_notice ||
                    "当前内置全国成文法库未精确匹配单一法条，系统拒绝编造法条，建议免费致电 12348 核实。"}
                </p>
              )}
            </div>
          )}

          {/* Tab 3: Negotiation Script + Bottom-Line Fallback Strategy */}
          {activeTab === "negotiate" && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-medium text-[#8C857B]">
                    可直接发给对方的微信话术
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(String(selectedRiskIndex), selectedRisk.negotiation_script)
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#163A2E] hover:underline cursor-pointer"
                  >
                    {copiedId === String(selectedRiskIndex) ? (
                      <>
                        <Check className="w-3 h-3" /> 已复制
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> 复制话术
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[13px] leading-[1.8] text-[#1C1917] bg-white rounded-xl p-3.5 border border-[#EAE4D8]">
                  {selectedRisk.negotiation_script}
                </p>
              </div>

              {selectedRisk.fallback_strategy?.trim() && (
                <div className="pt-3.5 border-t border-[#EFEAE0]">
                  <div className="text-[11px] font-medium text-[#8C857B] mb-1.5">
                    如果对方不同意（底线折中方案）
                  </div>
                  <p className="border-l-2 border-[#163A2E]/60 pl-3.5 text-[13px] leading-[1.8] text-[#3B3632]">
                    {selectedRisk.fallback_strategy}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 text-center space-y-1.5">
          <div className="text-sm font-medium text-[#1C1917]">
            {selectedClause ? `${selectedClause.title} · 暂未发现明显风险` : "暂未发现高危陷阱"}
          </div>
          <p className="text-xs text-[#8C857B] leading-relaxed">
            点击左侧带红/黄边线的条款，可查看解读、现行依据与沟通话术。
          </p>
        </div>
      )}

      {/* Minimal Collapsible Follow-Up Q&A */}
      <div className="pt-3.5 border-t border-[#EAE4D8]">
        <button
          type="button"
          onClick={
            isPages
              ? () => openStudioSampleReview(sampleId)
              : () => setFollowUpOpen((v) => !v)
          }
          className="w-full flex items-center justify-between text-xs text-[#57534E] hover:text-[#163A2E] cursor-pointer"
        >
          <span>{isPages ? "前往魔搭在线追问 ↗" : "针对这份合同继续追问"}</span>
          {isPages ? (
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          ) : followUpOpen ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>

        {followUpOpen && (
          <div className="mt-3 space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleFollowUp();
                }}
                placeholder="输入你的疑问，如：对方不肯改第3条怎么办？"
                className="flex-1 min-w-0 rounded-lg border border-[#E6E0D3] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#163A2E]"
              />
              <button
                type="button"
                onClick={() => void handleFollowUp()}
                disabled={asking || !question.trim()}
                className="px-3 py-2 rounded-lg bg-[#163A2E] text-white text-xs font-medium hover:bg-[#1F4D3D] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Send className="w-3 h-3" />
                {asking ? "思考中" : "追问"}
              </button>
            </div>

            {followUpError && (
              <div className="text-xs text-[#B91C1C] leading-relaxed">{followUpError}</div>
            )}

            {followUpAnswer && (
              <div className="rounded-xl bg-white border border-[#EAE4D8] p-3 space-y-2 text-xs leading-relaxed text-[#292524]">
                <p className="whitespace-pre-line">{followUpAnswer.answer}</p>
                {followUpAnswer.citations.length > 0 && (
                  <div className="pt-2 border-t border-[#F0ECE3] text-[11px] text-[#163A2E]">
                    依据：
                    {followUpAnswer.citations
                      .map((c) => `${c.law_name}${c.article}`)
                      .join("、")}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quiet Single-Line Legal Boundary */}
      <footer className="pt-3 border-t border-[#EAE4D8] text-[11px] leading-relaxed text-[#8C857B]">
        AI 辅助初审参考，不构成正式法律意见 · 免费维权热线 12348 / 12333 / 12315
      </footer>
    </aside>
  );
}
