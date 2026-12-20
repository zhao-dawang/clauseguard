import { isPages } from "../lib/pages";
import type { NavTab } from "../types/api";

interface SiteFooterProps {
  onSelect: (tab: NavTab) => void;
  lawsCount: number;
}

export function SiteFooter({ onSelect, lawsCount }: SiteFooterProps) {
  return (
    <footer
      className="border-t mt-auto"
      style={{
        borderColor: "var(--paper-border)",
        backgroundColor: "#F2EFE7",
      }}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 sm:py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="space-y-1.5 max-w-md">
          <div className="flex items-baseline gap-2">
            <span className="font-editorial text-base font-bold text-[#163A2E]">明签</span>
            <span className="text-[11px] tracking-widest uppercase text-[#8C857B]">
              ClauseGuard
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#78716C]">
            基于 {lawsCount} 条现行中国官方成文法提供 AI 辅助合同初审，不替代执业律师正式法律意见。如遇侵权纠纷，请免费拨打{" "}
            <span className="text-[#44403C] font-medium">12348</span> 公共法律服务 ·{" "}
            <span className="text-[#44403C] font-medium">12333</span> 劳动保障 ·{" "}
            <span className="text-[#44403C] font-medium">12315</span> 消费维权。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#57534E]">
          <button
            type="button"
            onClick={() => onSelect("review")}
            className="hover:text-[#163A2E] cursor-pointer"
          >
            合同审阅台
          </button>
          <button
            type="button"
            onClick={() => onSelect("vault")}
            className="hover:text-[#163A2E] cursor-pointer"
          >
            {isPages ? "我的合同夹 ↗" : "我的合同夹"}
          </button>
          <button
            type="button"
            onClick={() => onSelect("diff")}
            className="hover:text-[#163A2E] cursor-pointer"
          >
            {isPages ? "版本暗改对比 ↗" : "版本暗改对比"}
          </button>
          <button
            type="button"
            onClick={() => onSelect("laws")}
            className="hover:text-[#163A2E] cursor-pointer"
          >
            官方现行法规库
          </button>
        </div>
      </div>
    </footer>
  );
}
