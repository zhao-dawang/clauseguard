import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from "lucide-react";
import type { ClauseItem, RiskItem } from "../types/api";

interface ContractPaperProps {
  title: string;
  clauses: ClauseItem[];
  risksByClause: Record<string, RiskItem>;
  selectedClauseId: string | null;
  onlyRisky: boolean;
  onToggleOnlyRisky: (only: boolean) => void;
  onSelectClause: (clauseId: string) => void;
  roleNotice: string | null;
  effectiveRoleLabel: string;
}

export function ContractPaper({
  title,
  clauses,
  risksByClause,
  selectedClauseId,
  onlyRisky,
  onToggleOnlyRisky,
  onSelectClause,
  roleNotice,
  effectiveRoleLabel,
}: ContractPaperProps) {
  const visibleClauses = onlyRisky
    ? clauses.filter((c) => Boolean(risksByClause[c.clause_id]))
    : clauses;

  return (
    <section
      aria-label="合同原文纸面"
      className="editorial-sheet rounded-2xl p-6 sm:p-9 flex flex-col gap-5"
    >
      {/* Editorial Contract Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 pb-4 border-b border-[#EAE4D8]">
        <div>
          <h1 className="font-editorial text-xl sm:text-2xl font-bold text-[#1C1917] tracking-tight">
            {title}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#78716C]">
            <span>共 {clauses.length} 条条款</span>
            <span>·</span>
            <span>签约身份：{effectiveRoleLabel}</span>
            <span>·</span>
            <span>内存即时解析，绝不存盘</span>
          </div>
        </div>

        <div className="inline-flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => onToggleOnlyRisky(false)}
            className={`pb-1 transition cursor-pointer ${
              !onlyRisky
                ? "text-[#163A2E] font-semibold border-b-2 border-[#163A2E]"
                : "text-[#78716C] hover:text-[#1C1917]"
            }`}
          >
            全部条款
          </button>
          <button
            type="button"
            onClick={() => onToggleOnlyRisky(true)}
            className={`pb-1 transition cursor-pointer ${
              onlyRisky
                ? "text-[#B91C1C] font-semibold border-b-2 border-[#B91C1C]"
                : "text-[#78716C] hover:text-[#1C1917]"
            }`}
          >
            只看风险 ({Object.keys(risksByClause).length})
          </button>
        </div>
      </div>

      {/* Student Intern Legal Boundary Notice */}
      {roleNotice && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs leading-relaxed text-[#92400E] flex items-start gap-2.5">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
          <span>{roleNotice}</span>
        </div>
      )}

      {/* Clauses List — Calm Editorial Book Typography */}
      <div className="space-y-3.5">
        {visibleClauses.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#78716C]">
            当前筛选条件下无匹配条款。
          </div>
        ) : (
          visibleClauses.map((clause, index) => {
            const risk = risksByClause[clause.clause_id];
            const isSelected = clause.clause_id === selectedClauseId;
            const displayBody = clause.text.startsWith(`${clause.title}\n`)
              ? clause.text.slice(clause.title.length + 1)
              : clause.text;

            let borderStyle = "border-l-[#E6E0D3]";
            let bgStyle = isSelected ? "bg-[#FBF9F5]" : "bg-white hover:bg-[#FBF9F5]/80";
            let ringStyle = isSelected ? "ring-1 ring-[#163A2E]/35" : "border border-[#F0ECE3]";

            if (risk?.risk_level === "high") {
              borderStyle = "border-l-[#B91C1C]";
              bgStyle = isSelected ? "bg-[#FEE2E2]/65" : "bg-[#FEF2F2]/70 hover:bg-[#FEE2E2]/50";
              ringStyle = isSelected ? "ring-1 ring-[#B91C1C]" : "border border-[#FECACA]/60";
            } else if (risk?.risk_level === "medium") {
              borderStyle = "border-l-[#B45309]";
              bgStyle = isSelected ? "bg-[#FEF3C7]/70" : "bg-[#FFFBEB]/75 hover:bg-[#FEF3C7]/55";
              ringStyle = isSelected ? "ring-1 ring-[#B45309]" : "border border-[#FDE68A]/70";
            }

            return (
              <article
                key={clause.clause_id}
                onClick={() => onSelectClause(clause.clause_id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectClause(clause.clause_id);
                  }
                }}
                className={`rounded-xl border-l-[3px] px-4 sm:px-5 py-4 transition cursor-pointer ${borderStyle} ${bgStyle} ${ringStyle}`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <span className="font-editorial text-xs text-[#8C857B] shrink-0">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <h2 className="text-[14.5px] font-semibold text-[#1C1917] truncate">
                      {clause.title}
                    </h2>
                  </div>

                  {risk?.risk_level === "high" ? (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-[#B91C1C] text-white">
                      <ShieldAlert className="w-3 h-3" />
                      高危
                    </span>
                  ) : risk?.risk_level === "medium" ? (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-[#B45309] text-white">
                      <AlertTriangle className="w-3 h-3" />
                      注意
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-[#F0FDF4] text-[#15803D]">
                      <CheckCircle2 className="w-3 h-3" />
                      正常
                    </span>
                  )}
                </div>

                <p className="text-[14px] leading-[1.85] text-[#292524] whitespace-pre-line">
                  {displayBody}
                </p>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
