import { PenTool } from "lucide-react";
import { isPages } from "../lib/pages";
import type { HealthInfo, NavTab } from "../types/api";

interface SiteHeaderProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  onOpenImport: () => void;
  vaultCount: number;
  health: HealthInfo | null;
  demoMode: boolean;
  onToggleDemoMode: (next: boolean) => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; mobileLabel: string }> = [
  { id: "home", label: "首页", mobileLabel: "首页" },
  { id: "review", label: "审阅台", mobileLabel: "审阅" },
  { id: "vault", label: isPages ? "合同夹 ↗" : "合同夹", mobileLabel: isPages ? "合同夹 ↗" : "合同夹" },
  { id: "diff", label: isPages ? "版本对比 ↗" : "版本对比", mobileLabel: isPages ? "对比 ↗" : "对比" },
  { id: "laws", label: "法规库", mobileLabel: "法规" },
];

export function SiteHeader({
  activeTab,
  onSelect,
  onOpenImport,
  vaultCount,
  health,
  demoMode,
  onToggleDemoMode,
}: SiteHeaderProps) {
  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        backgroundColor: "rgba(246, 243, 236, 0.92)",
        borderColor: "var(--paper-border)",
      }}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        <div className="h-16 sm:h-[72px] flex items-center justify-between gap-4">
          {/* Pure Editorial Wordmark */}
          <button
            type="button"
            onClick={() => onSelect("home")}
            className="flex items-center gap-2 cursor-pointer group shrink-0"
          >
            <PenTool className="signature-mark" aria-hidden="true" />
            <span className="font-editorial text-xl sm:text-2xl font-bold tracking-wider text-[#163A2E] transition group-hover:opacity-80">
              明签
            </span>
            <span className="text-[11px] tracking-[0.2em] uppercase text-[#8C857B] font-medium">
              ClauseGuard
            </span>
          </button>

          {/* Desktop Pure Typography Navigation (No Pills, No Tool Icons) */}
          <nav aria-label="网站主导航" className="hidden md:flex items-center gap-7">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`relative py-1.5 text-[13.5px] transition cursor-pointer ${
                    active
                      ? "text-[#163A2E] font-semibold"
                      : "text-[#57534E] hover:text-[#1C1917]"
                  }`}
                >
                  {item.label}
                  {item.id === "vault" && vaultCount > 0 ? (
                    <span className="ml-1 text-[11px] text-[#8C857B] tabular-nums">
                      ({vaultCount})
                    </span>
                  ) : null}
                  {active && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full"
                      style={{ backgroundColor: "var(--emerald-rail)" }}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Minimal Action */}
          <div className="flex items-center gap-3 shrink-0">
            {health?.mode === "online_ready" ? (
              <button
                type="button"
                onClick={() => onToggleDemoMode(!demoMode)}
                className="hidden sm:inline-flex text-xs text-[#57534E] hover:text-[#163A2E] transition cursor-pointer"
                title="切换在线AI与免Key演示模式"
              >
                {demoMode ? "演示模式" : "在线 AI"}
              </button>
            ) : (
              <span className="hidden sm:inline-flex text-xs text-[#8C857B]">
                演示模式
              </span>
            )}

            <button
              type="button"
              onClick={onOpenImport}
              className="px-4 sm:px-5 py-2 rounded-full bg-[#163A2E] hover:bg-[#1F4D3D] text-white text-xs sm:text-[13px] font-medium tracking-wide transition cursor-pointer shadow-xs"
            >
              {isPages ? "魔搭审阅 ↗" : "导入合同"}
            </button>
          </div>
        </div>

        {/* Mobile Clean Horizontal Typography Bar (Zero Overflow, No App Dock) */}
        <nav
          aria-label="移动端网站导航"
          className="md:hidden flex items-center justify-between border-t border-[#EAE4D8] py-2"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap px-2 py-1 text-xs transition ${
                  active
                    ? "text-[#163A2E] font-semibold border-b-2 border-[#163A2E]"
                    : "text-[#78716C]"
                }`}
              >
                {item.mobileLabel}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
