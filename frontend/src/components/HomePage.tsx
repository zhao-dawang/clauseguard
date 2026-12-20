import { isPages } from "../lib/pages";
import { ArrowRight, Camera, ShieldCheck, Upload, House, BriefcaseBusiness, GraduationCap } from "lucide-react";
import type { SampleContract } from "../types/api";

interface HomePageProps {
  samples: SampleContract[];
  lawsCount: number;
  onOpenImport: () => void;
  onOpenSample: (sampleId: string, clauseId?: string) => void;
}

const SCENARIO_META = [
  {
    icon: House,
    sampleId: "rental_trap",
    title: "租房避坑",
    summary: "识破阳台隔断、提灯定损扣押金、大修转嫁、擅自入室与暴力换锁清场。",
    cta: "体验租房样例",
  },
  {
    icon: BriefcaseBusiness,
    sampleId: "employment_offer_trap",
    title: "毕业入职与竞业",
    summary: "揪出试用期超限、薪资打折、自愿放弃社保无效、扣押证件与全行业竞业。",
    cta: "体验入职样例",
  },
  {
    icon: GraduationCap,
    sampleId: "intern_training_trap",
    title: "在校实习与培训贷",
    summary: "看清实习协议里的免责条款，核对培训费用和退费条件。",
    cta: "体验实习样例",
  },
];

const DEPOSIT_RISK_PATTERN =
  /(?:退房时[^。；]*?(?:恢复全新|没收(?:全部)?押金|押金不退)[^。；]*[。；]?|[^。；]*?(?:无条件没收(?:全部)?押金|没收(?:全部)?押金|押金不退|无理由扣留押金)[^。；]*[。；]?)/;

function renderHighlightedDepositText(text?: string) {
  if (!text) return null;
  const match = DEPOSIT_RISK_PATTERN.exec(text);
  if (!match || match.index < 0) return text;
  const start = match.index;
  const end = start + match[0].length;
  return (
    <>
      {text.slice(0, start)}
      <mark className="risk-mark">{match[0]}</mark>
      {text.slice(end)}
    </>
  );
}

export function HomePage({
  samples,
  lawsCount,
  onOpenImport,
  onOpenSample,
}: HomePageProps) {
  const rentalId = "rental_trap";
  const rental = samples.find((sample) => sample.sample_id === rentalId)?.preset_review;
  const depositRisk = rental?.risks.find((risk) =>
    risk.citations.some((citation) => citation.law_id === "ZFLZ-2025-10"),
  );
  const depositClause = rental?.clauses.find((clause) => clause.clause_id === depositRisk?.clause_id);
  const depositLaw = depositRisk?.citations.find((citation) => citation.law_id === "ZFLZ-2025-10");
  const depositText = depositClause?.text.replace(`${depositClause.title}\n`, "").trim();
  const openDepositRisk = () => onOpenSample(rentalId, depositClause?.clause_id);

  return (
    <main className="legal-home flex-1 w-full">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 pt-10 pb-16 sm:pt-20 sm:pb-24">
        {/* Asymmetric Editorial Magazine Hero */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 text-xs tracking-[0.14em] uppercase text-[#163A2E] font-medium">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>现行中国成文法 · {lawsCount} 条官方逐字核验</span>
            </div>

            <h1
              aria-label="签字之前，先看清每一行潜台词。"
              className="font-editorial text-[min(8.5vw,34px)] sm:text-[48px] font-bold leading-[1.28] tracking-tight text-[#163A2E]"
            >
              签字之前，
              <br />
              先看清每一行<span className="ink-underline">潜台词</span>。
            </h1>

            <p className="text-[15px] sm:text-base leading-[1.85] text-[#57534E] max-w-xl">
              租房、入职、实习或报名培训前，上传合同或粘贴正文，逐条查看风险提示、可核对的法条原文和修改建议。
            </p>

            {/* Primary Editorial Actions */}
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={onOpenImport}
                className="px-6 py-3 rounded-full bg-[#163A2E] hover:bg-[#1F4D3D] active:bg-[#102B22] text-white text-sm font-medium inline-flex items-center gap-2 shadow-sm transition cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{isPages ? "前往魔搭审阅合同 ↗" : "上传文档 / 拍照审阅"}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenSample(rentalId)}
                className="px-2 py-2 text-sm font-medium text-[#163A2E] hover:opacity-75 inline-flex items-center gap-1.5 underline underline-offset-4 decoration-[#163A2E]/40 transition cursor-pointer"
              >
                <span>直接体验租房高危样例</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Quiet Editorial Trust Strip */}
            <div className="pt-4 flex flex-wrap items-center gap-x-7 gap-y-2 text-xs text-[#78716C]">
              <span>
                <strong className="font-editorial text-sm text-[#1C1917] mr-1">
                  2025 新规
                </strong>
                已收录住房租赁条例与劳动解释二
              </span>
              <span>
                <strong className="font-editorial text-sm text-[#1C1917] mr-1">
                  引用核验
                </strong>
                按核验通过的编号展示法条原文
              </span>
              <span className="inline-flex items-center gap-1">
                <Camera className="w-3.5 h-3.5 text-[#163A2E]" />
                支持 PDF · Word · 拍照 · 相册
              </span>
            </div>
          </div>

          {/* Right Editorial Contract Showcase Card (Stable Reserved Column to Prevent CLS) */}
          <div className="lg:col-span-5">
            {depositClause && depositLaw ? (
              <div
                role="button"
                tabIndex={0}
                onClick={openDepositRisk}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openDepositRisk();
                  }
                }}
                className="paper-folio group relative rounded-2xl p-5 sm:p-7 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#EFEAE0]">
                  <span className="font-editorial text-[15px] sm:text-base font-bold text-[#163A2E] leading-snug">
                    {depositClause.title}
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
                    高危条款
                  </span>
                </div>

                <div className="py-4 sm:py-5 text-[14px] sm:text-[14.5px] leading-[1.95] text-[#3B3632]">
                  <p>{renderHighlightedDepositText(depositText)}</p>
                </div>

                {/* Official Grounded Verification Seal */}
                <div className="law-note p-3.5 sm:p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#163A2E]">
                      ✓ 官方现行核验 · {depositLaw.law_name}{depositLaw.article}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#78716C]">
                      {depositLaw.effective_date.slice(0, 7).replace("-", ".")} 施行
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#57534E]">
                    “{depositLaw.official_text}”
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[#F0ECE3] flex items-center justify-between text-xs text-[#163A2E] font-medium">
                  <span>查看这条押金风险和修改建议</span>
                  <ArrowRight className="w-3.5 h-3.5 transition group-hover:translate-x-1" />
                </div>
              </div>
            ) : (
              <div
                aria-hidden="true"
                data-testid="home-showcase-skeleton"
                className="paper-folio rounded-2xl p-5 sm:p-7 min-h-[388px] sm:min-h-[416px] flex flex-col justify-between animate-pulse"
              >
                <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#EFEAE0]">
                  <div className="h-5 w-44 rounded bg-[#EFEAE0]" />
                  <div className="h-5 w-16 rounded-full bg-[#F5E7E4]" />
                </div>

                <div className="py-5 space-y-2.5">
                  <div className="h-4 w-full rounded bg-[#F3EFE6]" />
                  <div className="h-4 w-11/12 rounded bg-[#F3EFE6]" />
                  <div className="h-4 w-4/5 rounded bg-[#F3EFE6]" />
                </div>

                <div className="law-note p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-3.5 w-40 rounded bg-[#E4DDD0]" />
                    <div className="h-3 w-16 rounded bg-[#EAE4D7]" />
                  </div>
                  <div className="h-3.5 w-full rounded bg-[#EAE4D7]" />
                  <div className="h-3.5 w-5/6 rounded bg-[#EAE4D7]" />
                </div>

                <div className="mt-4 pt-3 border-t border-[#F0ECE3] flex items-center justify-between">
                  <div className="h-3.5 w-36 rounded bg-[#EFEAE0]" />
                  <div className="h-3.5 w-4 rounded bg-[#EFEAE0]" />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Minimalist 3-Column Scenario Strip */}
        <section
          aria-label="高频防坑场景"
          className="mt-14 sm:mt-22 pt-10 sm:pt-12 border-t border-[#E5DFD2] grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6"
        >
          {SCENARIO_META.map((item) => (
            <button
              key={item.sampleId}
              type="button"
              onClick={() => onOpenSample(item.sampleId)}
              className="scenario-card group text-left p-5 sm:p-6 space-y-2.5 cursor-pointer flex flex-col justify-between"
            >
              <div className="space-y-2.5">
                <div className="text-[#8C6D3F]">
                  <item.icon size={22} aria-hidden="true" />
                </div>
                <h2 className="font-editorial text-lg font-bold text-[#163A2E] group-hover:text-[#1F4D3D] transition">
                  {item.title}
                </h2>
                <p className="text-[13px] leading-relaxed text-[#57534E]">
                  {item.summary}
                </p>
              </div>
              <div className="pt-2 text-xs font-medium text-[#163A2E] inline-flex items-center gap-1">
                <span>{item.cta}</span>
                <ArrowRight className="w-3.5 h-3.5 transition group-hover:translate-x-1" />
              </div>
            </button>
          ))}
        </section>
      </div>
    </main>
  );
}
