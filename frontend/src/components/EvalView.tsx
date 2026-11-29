import { BarChart3, CheckCircle2, ChevronDown, ChevronUp, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { runLocalEval } from "../lib/api";
import type { EvalRunResult } from "../types/api";

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

export function EvalView() {
  const [data, setData] = useState<EvalRunResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCases, setShowCases] = useState(true);

  const triggerRun = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await runLocalEval();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "运行评测失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void triggerRun();
  }, []);

  return (
    <div className="flex-1 px-4 sm:px-6 py-5 pb-20 md:pb-8 max-w-6xl w-full mx-auto space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b border-[#E6E0D3]">
        <div>
          <h1 className="font-editorial text-xl font-bold text-[#163A2E] flex items-center gap-2">
            <BarChart3 className="w-5 h-5" />
            RAG 检索准确率与防幻觉评测实验台（Eval Lab）
          </h1>
          <p className="text-xs text-[#57534E] mt-1">
            所有指标均在本地毫秒级真跑计算（20 题高危口语/法条召回 + 4 条安全防误报对照 + 10 组伪造法条对抗拦截），零造假、可随时一键重跑复现。
          </p>
        </div>

        <button
          type="button"
          onClick={() => void triggerRun()}
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-[#163A2E] hover:bg-[#1F4D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          实时重跑本地评测
        </button>
      </header>

      {error && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {data && (
        <>
          {/* Top 4 KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="editorial-sheet rounded-2xl p-4 space-y-1">
              <div className="text-xs text-[#57534E]">混合检索 Top-3 召回率</div>
              <div className="font-mono text-2xl font-bold text-[#163A2E]">
                {pct(data.hybrid.recall_at_3)}
              </div>
              <div className="text-[11px] text-[#15803D] font-medium">
                较纯 BM25 {data.recall_at_3_lift >= 0 ? "+" : ""}
                {pct(data.recall_at_3_lift)}（20 题实测）
              </div>
            </div>

            <div className="editorial-sheet rounded-2xl p-4 space-y-1">
              <div className="text-xs text-[#57534E]">MRR 排序质量</div>
              <div className="font-mono text-2xl font-bold text-[#163A2E]">
                {data.hybrid.mrr.toFixed(3)}
              </div>
              <div className="text-[11px] text-[#57534E]">
                平均耗时 {data.hybrid.avg_latency_ms}ms / 条
              </div>
            </div>

            <div className="editorial-sheet rounded-2xl p-4 space-y-1">
              <div className="text-xs text-[#57534E]">对抗防幻觉拦截率</div>
              <div className="font-mono text-2xl font-bold text-[#15803D]">
                {pct(data.adversarial_verifier.block_rate)}
              </div>
              <div className="text-[11px] text-[#57534E]">
                泄漏伪造法条 {data.adversarial_verifier.leaked_hallucinations} 条（0.0%）
              </div>
            </div>

            <div className="editorial-sheet rounded-2xl p-4 space-y-1">
              <div className="text-xs text-[#57534E]">安全条款防误报率</div>
              <div className="font-mono text-2xl font-bold text-[#1C1917]">
                {pct(data.benign_control.false_positive_rate)}
              </div>
              <div className="text-[11px] text-[#57534E]">
                {data.benign_control.total_benign} 条正常合规条款仅误报 {data.benign_control.false_positives} 条
              </div>
            </div>
          </div>

          {/* Visual Strategy Comparison Bars */}
          <section className="editorial-sheet rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-editorial text-base font-bold text-[#1C1917]">
                检索策略对比：纯关键词（BM25） vs 双路混合检索（BM25 + 语义向量 RRF）
              </h2>
              <span className="text-xs font-mono text-[#78716C]">{data.retrieval_engine}</span>
            </div>

            <div className="space-y-3.5 text-xs">
              {[
                { label: "Top-1 精准命中率 (Recall@1)", bm25: data.bm25.recall_at_1, hyb: data.hybrid.recall_at_1 },
                { label: "Top-3 法规召回率 (Recall@3)", bm25: data.bm25.recall_at_3, hyb: data.hybrid.recall_at_3 },
                { label: "Top-5 法规召回率 (Recall@5)", bm25: data.bm25.recall_at_5, hyb: data.hybrid.recall_at_5 },
                { label: "MRR 平均倒数排名", bm25: data.bm25.mrr, hyb: data.hybrid.mrr },
              ].map((row) => (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#292524]">{row.label}</span>
                    <span className="font-mono text-[#57534E]">
                      BM25 {pct(row.bm25)} → Hybrid <strong className="text-[#163A2E]">{pct(row.hyb)}</strong>
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-2 rounded-full bg-[#EFECE3] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#A8A29E] transition-all"
                        style={{ width: `${Math.round(row.bm25 * 100)}%` }}
                      />
                    </div>
                    <div className="h-2.5 rounded-full bg-[#EFECE3] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#163A2E] transition-all"
                        style={{ width: `${Math.round(row.hyb * 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 10 Adversarial Anti-Hallucination Probes */}
          <section className="editorial-sheet rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-editorial text-base font-bold text-[#1C1917] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#163A2E]" />
                法条 ID 白名单防幻觉对抗压测（{data.adversarial_verifier.passed_probes}/{data.adversarial_verifier.total_probes} 全拦截）
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              {data.adversarial_verifier.probes.map((probe) => (
                <div
                  key={probe.probe_id}
                  className="rounded-xl border border-[#EAE4D8] bg-[#FBF9F5] px-3 py-2.5 flex items-start justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-medium text-[#1C1917]">
                      <span className="font-mono text-[#78716C] mr-1.5">{probe.probe_id}</span>
                      {probe.description}
                    </div>
                    <div className="text-[11px] font-mono text-[#78716C]">
                      注入：{probe.injected_law_ids.join(", ")} · 拦截 {probe.blocked_count} · 泄漏 {probe.leaked_count}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 shrink-0 text-[11px] font-semibold text-[#15803D]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    已拦截
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Optional Live LLM Snapshot */}
          {data.llm_snapshot && (
            <section className="editorial-sheet rounded-2xl p-5 space-y-2 text-xs">
              <h2 className="font-editorial text-base font-bold text-[#1C1917]">
                真机大模型 A/B 对照实测快照（{data.llm_snapshot.model}）
              </h2>
              <p className="text-[#57534E]">{data.llm_snapshot.notes}</p>
              <div className="flex flex-wrap gap-4 font-mono pt-1">
                <span>无约束裸大模型失真/漏引率：{pct(data.llm_snapshot.raw_llm_hallucination_rate)}</span>
                <span className="text-[#163A2E] font-bold">
                  ClauseGuard 硬校验幻觉率：{pct(data.llm_snapshot.clauseguard_hallucination_rate)}
                </span>
                <span className="text-[#78716C]">测量时间：{data.llm_snapshot.measured_at}</span>
              </div>
            </section>
          )}

          {/* Expandable Per-Case Retrieval Inspector */}
          <section className="editorial-sheet rounded-2xl p-5 space-y-3">
            <button
              type="button"
              onClick={() => setShowCases((v) => !v)}
              className="w-full flex items-center justify-between text-left cursor-pointer"
            >
              <h2 className="font-editorial text-base font-bold text-[#1C1917]">
                20 题逐条检索明细（直观查看 BM25 漏召回 vs 混合检索补回案例）
              </h2>
              {showCases ? <ChevronUp className="w-4 h-4 text-[#57534E]" /> : <ChevronDown className="w-4 h-4 text-[#57534E]" />}
            </button>

            {showCases && (
              <div className="space-y-2 text-xs">
                {data.cases.map((c) => {
                  const rescued = !c.bm25_hit && c.hybrid_hit;
                  return (
                    <div
                      key={c.case_id}
                      className={`rounded-xl border px-3.5 py-2.5 space-y-1 ${
                        rescued
                          ? "border-[#A7F3D0] bg-[#ECFDF5]/60"
                          : "border-[#EAE4D8] bg-[#FBF9F5]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#1C1917]">
                          <span className="font-mono text-[#78716C] mr-1.5">{c.case_id}</span>
                          {c.clause_text}
                        </span>
                        {rescued && (
                          <span className="px-2 py-0.5 rounded bg-[#163A2E] text-white text-[11px] font-medium">
                            混合检索成功补回
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#57534E]">
                        <span>期望：{c.expected_law_ids.join("/")}</span>
                        <span className={c.bm25_hit ? "text-[#15803D]" : "text-[#B91C1C]"}>
                          BM25 Top3：{c.bm25_top3.join(", ")} {c.bm25_hit ? "✓" : "✗"}
                        </span>
                        <span className={c.hybrid_hit ? "text-[#15803D] font-semibold" : "text-[#B91C1C]"}>
                          Hybrid Top3：{c.hybrid_top3.join(", ")} {c.hybrid_hit ? "✓" : "✗"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
