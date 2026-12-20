import type { ClauseItem, KeyFactItem, RiskItem } from "../types/api";

interface ContractPaperProps {
  title: string;
  clauses: ClauseItem[];
  keyFacts: KeyFactItem[];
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
  keyFacts,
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
  const riskCount = Object.keys(risksByClause).length;
  const clauseNumbers = new Map(clauses.map((clause, index) => [clause.clause_id, index + 1]));

  return (
    <section
      aria-label="合同原文纸面"
      className="editorial-sheet rounded-2xl px-6 sm:px-10 py-6 sm:py-8 flex flex-col gap-5"
    >
      {/* Calm Editorial Contract Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-editorial text-xl sm:text-[22px] font-bold text-[#1C1917] tracking-tight">
            {title}
          </h1>
          <p className="mt-1 text-xs text-[#8C857B]">
            {effectiveRoleLabel} · 共 {clauses.length} 条条款
          </p>
        </div>

        <div className="inline-flex items-center gap-4 text-xs">
          <button
            type="button"
            aria-pressed={!onlyRisky}
            onClick={() => onToggleOnlyRisky(false)}
            className={`pb-1 transition cursor-pointer ${
              !onlyRisky
                ? "text-[#163A2E] font-semibold border-b border-[#163A2E]"
                : "text-[#8C857B] hover:text-[#1C1917]"
            }`}
          >
            全部条款
          </button>
          <button
            type="button"
            aria-pressed={onlyRisky}
            onClick={() => onToggleOnlyRisky(true)}
            className={`pb-1 transition cursor-pointer ${
              onlyRisky
                ? "text-[#B91C1C] font-semibold border-b border-[#B91C1C]"
                : "text-[#8C857B] hover:text-[#1C1917]"
            }`}
          >
            只看风险 ({riskCount})
          </button>
        </div>
      </div>

      {/* Hairline Key Facts Strip (AI / Deterministic Quick Extraction) */}
      {keyFacts.length > 0 && (
        <div
          aria-label="合同核心要素速览"
          className="grid grid-cols-2 gap-x-8 gap-y-3 py-3.5 border-y border-[#EFEAE0]"
        >
          {keyFacts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <div className="text-[11px] text-[#8C857B]">{fact.label}</div>
              <div className="mt-0.5 text-[13px] font-medium text-[#1C1917] leading-snug">
                {fact.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Quiet Role Boundary Footnote (Student Intern) */}
      {roleNotice && (
        <p className="border-l-2 border-[#B45309]/70 pl-3.5 py-0.5 text-xs leading-relaxed text-[#78716C]">
          {roleNotice}
        </p>
      )}

      {/* Document-Style Clauses — Pure Paper + Quiet Margin Marks */}
      <div className="divide-y divide-[#F0ECE3]">
        {visibleClauses.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8C857B]">
            当前筛选条件下无匹配条款。
          </div>
        ) : (
          visibleClauses.map((clause) => {
            const risk = risksByClause[clause.clause_id];
            const isSelected = clause.clause_id === selectedClauseId;
            const displayBody = clause.text.startsWith(`${clause.title}\n`)
              ? clause.text.slice(clause.title.length + 1)
              : clause.text;

            let accentBorder = "border-l-transparent";
            let surfaceClass = "hover:bg-[#FAF7F2]/70";
            if (risk?.risk_level === "high") {
              accentBorder = "border-l-[#B91C1C]";
              surfaceClass = isSelected ? "bg-[#FDF6F5]" : "hover:bg-[#FDF8F7]";
            } else if (risk?.risk_level === "medium") {
              accentBorder = "border-l-[#B45309]";
              surfaceClass = isSelected ? "bg-[#FBF8F1]" : "hover:bg-[#FCF9F3]";
            } else if (isSelected) {
              accentBorder = "border-l-[#163A2E]/60";
              surfaceClass = "bg-[#FAF7F2]";
            }

            return (
              <article
                key={clause.clause_id}
                data-clause-id={clause.clause_id}
                aria-pressed={isSelected}
                onClick={() => onSelectClause(clause.clause_id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectClause(clause.clause_id);
                  }
                }}
                className={`scroll-mt-24 border-l-2 pl-4 sm:pl-5 pr-3 py-4 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#163A2E] ${accentBorder} ${surfaceClass}`}
              >
                <div className="flex items-baseline justify-between gap-3 mb-1.5">
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <span className="font-editorial text-xs text-[#A8A29E] shrink-0">
                      {String(clauseNumbers.get(clause.clause_id)).padStart(2, "0")}
                    </span>
                    <h2 className="text-[14.5px] font-semibold text-[#1C1917] truncate">
                      {clause.title}
                    </h2>
                  </div>

                  {risk?.risk_level === "high" ? (
                    <span className="text-[11px] font-medium text-[#B91C1C] shrink-0">
                      高危
                    </span>
                  ) : risk?.risk_level === "medium" ? (
                    <span className="text-[11px] font-medium text-[#B45309] shrink-0">
                      留意
                    </span>
                  ) : null}
                </div>

                <p className="text-[14px] leading-[1.85] text-[#3B3632] whitespace-pre-line">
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
