import { BookMarked, Search, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchLaws } from "../lib/api";
import type { LawEntry } from "../types/api";

const CATEGORY_TABS = [
  { id: "all", label: "全部现行法规" },
  { id: "rental", label: "租房避坑" },
  { id: "employment", label: "入职与劳动" },
  { id: "non_compete", label: "竞业与保密" },
  { id: "consumer_service", label: "培训与消费" },
  { id: "general", label: "民法典通用" },
];

export function LawsView() {
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [laws, setLaws] = useState<LawEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    fetchLaws({ category, q: debouncedQuery }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setLaws(res.laws);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [category, debouncedQuery, attempt]);

  return (
    <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-6xl w-full mx-auto space-y-6">
      <header className="space-y-2 pb-3 border-b border-[#E6E0D3]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-editorial text-xl font-bold text-[#163A2E] flex items-center gap-2">
            <BookMarked className="w-5 h-5" />
            中国现行官方成文法依据库
          </h1>
          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#163A2E] border border-[#A7F3D0] font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            逐条核验现行原文 · 含 2025 最新新规
          </span>
        </div>
        <p className="text-xs text-[#57534E]">
          AI 审阅页面展示的每一条法律依据均来自此库按编号查表回填，大模型无法篡改一个字；你可以随时在这里亲自核对原文。
        </p>
      </header>

      {/* Search + Category Pills */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs border transition cursor-pointer ${
                category === tab.id
                  ? "bg-[#163A2E] text-white border-[#163A2E] font-medium"
                  : "bg-white text-[#44403C] border-[#E6E0D3] hover:border-[#163A2E]/40"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜关键词，如：押金、试用期、社保..."
            className="w-full rounded-lg border border-[#DCD5C6] bg-white pl-8 pr-3 py-1.5 text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#163A2E]"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-[#78716C]">正在检索官方成文法库...</div>
      ) : failed ? (
        <div role="alert" className="editorial-sheet rounded-2xl p-8 text-center text-sm">法规库加载失败，请检查连接后<button type="button" className="ml-1 underline" onClick={() => setAttempt((n) => n + 1)}>重试</button>。</div>
      ) : laws.length === 0 ? (
        <div className="editorial-sheet rounded-2xl p-8 text-center text-xs text-[#78716C]">
          未找到包含“{debouncedQuery}”的内置现行法条，试试更简短的关键词。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {laws.map((law) => (
            <article key={law.law_id} className="editorial-sheet rounded-2xl p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-editorial text-sm font-bold text-[#163A2E]">
                  {law.law_name} {law.article}
                </h2>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="font-mono px-1.5 py-0.5 rounded bg-[#F6F3EC] text-[#57534E]">
                    {law.law_id}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#163A2E] font-medium">
                    {law.effective_date} 施行
                  </span>
                </div>
              </div>

              <p className="text-xs font-medium leading-relaxed text-[#1C1917]">
                {law.plain_summary}
              </p>

              <blockquote className="rounded-xl bg-[#FBF9F5] border border-[#EAE4D8] p-3 text-xs leading-relaxed text-[#44403C]">
                “{law.official_text}”
              </blockquote>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#78716C]">
                <span>来源：{law.source_authority}</span>
                <span>{law.scope_note}</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
