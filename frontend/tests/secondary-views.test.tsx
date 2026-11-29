import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DiffView } from "../src/components/DiffView";
import { EvalView } from "../src/components/EvalView";
import { LawsView } from "../src/components/LawsView";
import type { DiffSample } from "../src/types/api";

const MOCK_DIFF_SAMPLE: DiffSample = {
  title: "初版入职 Offer vs HR 暗改终版",
  category: "employment",
  role: "employee",
  old_text: "第一条 试用期\n合同期一年，试用期为二个月。",
  new_text: "第一条 试用期\n合同期一年，试用期为六个月。",
};

describe("ClauseGuard Secondary Views", () => {
  it("DiffView loads preset sneaky edit diff and highlights changes with verified law basis", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/diff")) {
          return new Response(
            JSON.stringify({
              effective_category: "employment",
              effective_role: "employee",
              role_notice: null,
              substantive_change_count: 1,
              ignored_noise_count: 0,
              overall_alert: "警报！共抓出 1 处实质变动，其中 1 处暗藏高危陷阱。",
              analysis_source: "offline_demo",
              disclaimer: "免费法律热线 12348。",
              changes: [
                {
                  diff_id: "D01",
                  change_type: "modified",
                  clause_title: "第一条 试用期",
                  old_text: "合同期一年，试用期为二个月。",
                  new_text: "合同期一年，试用期为六个月。",
                  tokens: [
                    { op: "equal", text: "合同期一年，试用期为" },
                    { op: "delete", text: "二" },
                    { op: "insert", text: "六" },
                    { op: "equal", text: "个月。" },
                  ],
                  risk_level: "high",
                  risk_summary: "1年期合同将试用期暗改为6个月，严重超过法定2个月上限。",
                  negotiation_tip: "建议发微信礼貌指出并改回2个月。",
                  citation_status: "verified",
                  citations: [
                    {
                      law_id: "LDHTF-19",
                      law_name: "《中华人民共和国劳动合同法》",
                      article: "第十九条",
                      effective_date: "2013-07-01",
                      status: "现行有效",
                      source_authority: "全国人大常委会",
                      official_text: "劳动合同期限一年以上不满三年的，试用期不得超过二个月。",
                      plain_summary: "1年合同试用期最多2个月。",
                      scope_note: "正式劳动关系。",
                      citation_verified: true,
                    },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<DiffView diffSample={MOCK_DIFF_SAMPLE} demoMode={true} />);

    await waitFor(() => {
      expect(screen.getByText(/严重超过法定2个月上限/)).toBeInTheDocument();
    });
    expect(screen.getByText(/第十九条/)).toBeInTheDocument();
  });

  it("LawsView searches and filters official PRC statutes with effective date and verbatim text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/laws")) {
          return new Response(
            JSON.stringify({
              total: 1,
              laws: [
                {
                  law_id: "ZFLZ-2025-10",
                  law_name: "《住房租赁条例》",
                  article: "第十条",
                  effective_date: "2025-09-15",
                  status: "现行有效",
                  source_authority: "中华人民共和国国务院令第812号",
                  categories: ["rental"],
                  applicable_roles: ["all", "tenant"],
                  official_text: "除住房租赁合同约定的情形以外，出租人无正当理由不得扣减押金。",
                  plain_summary: "无正当理由不能扣押金。",
                  risk_patterns: ["押金不退"],
                  scope_note: "全国适用。",
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<LawsView />);
    await waitFor(() => {
      expect(screen.getByText(/《住房租赁条例》/)).toBeInTheDocument();
    });
    expect(screen.getByText(/2025-09-15/)).toBeInTheDocument();
    expect(screen.getByText(/无正当理由不得扣减押金/)).toBeInTheDocument();
  });

  it("EvalView runs live local evaluation and renders BM25 vs Hybrid metrics and 0.0% leaked hallucination", async () => {
    let evalCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/eval/run")) {
          evalCalls += 1;
          return new Response(
            JSON.stringify({
              risky_count: 20,
              benign_count: 4,
              retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
              bm25: {
                strategy: "bm25",
                recall_at_1: 0.8,
                recall_at_3: 0.9,
                recall_at_5: 0.95,
                mrr: 0.8517,
                avg_latency_ms: 0.65,
              },
              hybrid: {
                strategy: "hybrid",
                recall_at_1: 0.95,
                recall_at_3: 1.0,
                recall_at_5: 1.0,
                mrr: 0.975,
                avg_latency_ms: 0.72,
              },
              recall_at_3_lift: 0.1,
              mrr_lift: 0.1233,
              benign_control: {
                total_benign: 4,
                false_positives: 0,
                false_positive_rate: 0.0,
              },
              adversarial_verifier: {
                total_probes: 10,
                passed_probes: 10,
                total_injected_invalid: 10,
                total_blocked: 10,
                leaked_hallucinations: 0,
                block_rate: 1.0,
                probes: [
                  {
                    probe_id: "P01",
                    description: "编造不存在的法条编号 FAKE-999",
                    injected_law_ids: ["FAKE-999"],
                    role: "tenant",
                    blocked_count: 1,
                    leaked_count: 0,
                    passed: true,
                  },
                ],
              },
              cases: [
                {
                  case_id: "E06",
                  category: "rental",
                  role: "tenant",
                  clause_text: "租期内房东把房子卖了，要求我七天之内必须无条件搬走。",
                  expected_law_ids: ["MFD-725"],
                  bm25_top3: ["MFD-713", "MFD-496", "XBF-TL-2024-22"],
                  hybrid_top3: ["MFD-725", "MFD-713", "MFD-496"],
                  bm25_hit: false,
                  hybrid_hit: true,
                  note: "口语“房子卖了赶人”测买卖不破租赁",
                },
              ],
              llm_snapshot: null,
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<EvalView />);
    await waitFor(() => {
      expect(screen.getAllByText("100.0%").length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByText(/编造不存在的法条编号 FAKE-999/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /实时重跑本地评测/ }));
    await waitFor(() => {
      expect(evalCalls).toBe(2);
    });
  });
});
