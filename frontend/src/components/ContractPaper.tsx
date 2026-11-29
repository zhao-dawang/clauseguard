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
      className="editorial-sheet rounded-2xl p-5 sm:p-7 flex flex-col gap-4"
    >
      {/* Editorial Contract Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-[#EAE4D8]">
        <div>
          <h1 className="font-editorial text-lg sm:text-xl font-bold text-[#1C1917] tracking-tight">
            {title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#78716C]">
            <span>共 {clauses.length} 条条款</span>
            <span>·</span>
            <span>身份视角：{effectiveRoleLabel}</span>
            <span>·</span>
            <span>内存即时解析，不存硬盘</span>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-[#E6E0D3] bg-[#FBF9F5] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onToggleOnlyRisky(false)}
            className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
              !onlyRisky
                ? "bg-white text-[#1C1917] font-medium shadow-2xs"
                : "text-[#78716C] hover:text-[#1C1917]"
            }`}
          >
            全部条款
          </button>
          <button
            type="button"
            onClick={() => onToggleOnlyRisky(true)}
            className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
              onlyRisky
                ? "bg-white text-[#B91C1C] font-medium shadow-2xs"
                : "text-[#78716C] hover:text-[#1C1917]"
            }`}
          >
            只看风险 ({Object.keys(risksByClause).length})
          </button>
        </div>
      </div>

      {/* Student Intern Legal Boundary Notice */}
      {roleNotice && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs leading-relaxed text-[#92400E] flex items-start gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
          <span>{roleNotice}</span>
        </div>
      )}

      {/* Clauses List */}
      <div className="space-y-3">
        {visibleClauses.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#78716C]">
            当前筛选条件下无匹配条款。
          </div>
        ) : (
          visibleClauses.map((clause) => {
            const risk = risksByClause[clause.clause_id];
            const isSelected = clause.clause_id === selectedClauseId;

            let borderStyle = "border-l-[#E6E0D3]";
            let bgStyle = isSelected ? "bg-[#FBF9F5]" : "bg-white hover:bg-[#FBF9F5]/80";
            let ringStyle = isSelected ? "ring-1 ring-[#163A2E]/35" : "border border-[#F0ECE3]";

            if (risk?.risk_level === "high") {
              borderStyle = "border-l-[#B91C1C]";
              bgStyle = isSelected ? "bg-[#FEE2E2]/65" : "bg-[#FEF2F2]/75 hover:bg-[#FEE2E2]/50";
              ringStyle = isSelected ? "ring-1 ring-[#B91C1C]" : "border border-[#FECACA]/70";
            } else if (risk?.risk_level === "medium") {
              borderStyle = "border-l-[#B45309]";
              bgStyle = isSelected ? "bg-[#FEF3C7]/75" : "bg-[#FFFBEB]/80 hover:bg-[#FEF3C7]/60";
              ringStyle = isSelected ? "ring-1 ring-[#B45309]" : "border border-[#FDE68A]/80";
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
                className={`rounded-xl border-l-[3px] px-4 py-3.5 transition cursor-pointer ${borderStyle} ${bgStyle} ${ringStyle}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#F6F3EC] text-[#78716C] shrink-0">
                      {clause.clause_id}
                    </span>
                    <h2 className="text-sm font-semibold text-[#1C1917] truncate">
                      {clause.title}
                    </h2>
                  </div>

                  {risk?.risk_level === "high" ? (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold bg-[#B91C1C] text-white">
                      <ShieldAlert className="w-3 h-3" />
                      高危
                    </span>
                  ) : risk?.risk_level === "medium" ? (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold bg-[#B45309] text-white">
                      <AlertTriangle className="w-3 h-3" />
                      注意
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium bg-[#F0FDF4] text-[#15803D]">
                      <CheckCircle2 className="w-3 h-3" />
                      正常
                    </span>
                  )}
                </div>

                <p className="text-[13.5px] leading-[1.78] text-[#292524] whitespace-pre-line">
                  {clause.text.startsWith(`${clause.title}\n`)
                    ? clause.text.slice(clause.title.length + 1)
                    : clause.text}
                </p>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
