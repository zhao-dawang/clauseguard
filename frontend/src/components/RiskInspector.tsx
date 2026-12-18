import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { ReviewResult, RiskItem } from "../types/api";

interface RiskInspectorProps {
  result: ReviewResult;
  selectedClauseId: string | null;
  onSelectClause: (clauseId: string) => void;
  demoMode: boolean;
}

type InspectorTab = "summary" | "laws" | "negotiate";

export function RiskInspector({
  result,
  selectedClauseId,
  onSelectClause,
}: RiskInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>("summary");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Default back to concise summary view when jumping to another clause
  useEffect(() => {
    setActiveTab("summary");
  }, [result, selectedClauseId]);

  const selectedRiskIndex = result.risks.findIndex((r) => r.clause_id === selectedClauseId);
  const selectedRisk: RiskItem | undefined =
    selectedRiskIndex >= 0 ? result.risks[selectedRiskIndex] : undefined;
  const selectedClause = result.clauses.find((c) => c.clause_id === selectedClauseId);

  const handleStepRisk = (delta: number) => {
    if (result.risks.length === 0) return;
    const base = selectedRiskIndex >= 0 ? selectedRiskIndex : 0;
    const nextIdx = (base + delta + result.risks.length) % result.risks.length;
    onSelectClause(result.risks[nextIdx].clause_id);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback ignored in headless tests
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
              const active = risk.clause_id === selectedClauseId;
              return (
                <button
                  key={risk.clause_id}
                  type="button"
                  title={risk.title}
                  onClick={() => onSelectClause(risk.clause_id)}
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
                      void handleCopy(selectedRisk.clause_id, selectedRisk.negotiation_script)
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#163A2E] hover:underline cursor-pointer"
                  >
                    {copiedId === selectedRisk.clause_id ? (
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

      <a href="https://www.modelscope.cn/studios/zyynoah/clauseguard" target="_blank" rel="noopener noreferrer"
        className="pt-3 text-xs font-medium underline">前往魔搭在线追问 ↗</a>

      {/* Quiet Single-Line Legal Boundary */}
      <footer className="pt-3 border-t border-[#EAE4D8] text-[11px] leading-relaxed text-[#8C857B]">
        AI 辅助初审参考，不构成正式法律意见 · 免费维权热线 12348 / 12333 / 12315
      </footer>
    </aside>
  );
}
