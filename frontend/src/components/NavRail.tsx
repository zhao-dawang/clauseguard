import { BarChart3, BookMarked, FileCheck2, GitCompareArrows } from "lucide-react";
import type { NavTab } from "../types/api";

interface NavRailProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  lawsCount: number;
}

const ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: typeof FileCheck2;
}> = [
  { id: "review", label: "合同审阅", shortLabel: "审阅", icon: FileCheck2 },
  { id: "diff", label: "版本抓鬼", shortLabel: "对比", icon: GitCompareArrows },
  { id: "laws", label: "官方现行法规库", shortLabel: "法规", icon: BookMarked },
  { id: "eval", label: "准确率评测台", shortLabel: "评测", icon: BarChart3 },
];

export function NavRail({ activeTab, onSelect, lawsCount }: NavRailProps) {
  return (
    <>
      {/* Desktop 64px Emerald Editorial Rail */}
      <aside
        aria-label="主功能边栏"
        className="hidden md:flex md:w-16 md:shrink-0 md:flex-col md:items-center md:justify-between md:py-4 md:sticky md:top-0 md:h-screen"
        style={{ backgroundColor: "var(--emerald-rail)", color: "#E7F5EE" }}
      >
        <div className="flex flex-col items-center gap-5 w-full">
          <button
            type="button"
            onClick={() => onSelect("review")}
            title="明签 ClauseGuard · 合同避坑审阅台"
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <div className="w-10 h-10 rounded-xl flex items-center justify-center font-editorial font-bold text-lg tracking-wider bg-[#D97706] text-white shadow-sm transition group-hover:scale-105">
              明
            </div>
            <span className="text-[10px] tracking-widest text-emerald-100/80 font-medium">
              明签
            </span>
          </button>

          <nav className="flex flex-col items-center gap-2 w-full px-2">
            {ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  title={item.label}
                  aria-current={active ? "page" : undefined}
                  className={`w-12 py-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] transition cursor-pointer ${
                    active
                      ? "bg-white/18 text-white font-semibold shadow-xs"
                      : "text-emerald-100/70 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="w-4 h-4 stroke-[1.8]" />
                  <span>{item.shortLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-1 text-[10px] text-emerald-200/75 text-center px-1">
          <span className="font-mono font-semibold text-emerald-100">{lawsCount}</span>
          <span>核验法条</span>
        </div>
      </aside>

      {/* Mobile Fixed Bottom 4-Tab Bar */}
      <nav
        aria-label="移动端底部导航"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 border-t bg-[#FBF9F5]/95 backdrop-blur-md"
        style={{ borderColor: "var(--paper-border)" }}
      >
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center justify-center py-2 gap-0.5 text-[11px] transition ${
                active
                  ? "text-[#163A2E] font-semibold"
                  : "text-[#78716C] hover:text-[#1C1917]"
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? "stroke-[2.2]" : "stroke-[1.7]"}`} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
