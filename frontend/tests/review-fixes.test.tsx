import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { DiffView } from "../src/components/DiffView";
import { ImportModal } from "../src/components/ImportModal";
import type { DiffSample, ReviewResult, SampleContract } from "../src/types/api";

const MOCK_DIFF_SAMPLE: DiffSample = {
  title: "初版 Offer vs 暗改终版",
  category: "employment",
  role: "employee",
  old_text: "第一条 试用期\n1个月",
  new_text: "第一条 试用期\n6个月",
};

const makeReview = (title: string, riskTitle: string): ReviewResult => ({
  contract_title: title,
  effective_category: "rental",
  effective_role: "tenant",
  role_notice: null,
  disclaimer: "免费热线12348。",
  clauses: [
    {
      clause_id: "C01",
      title: "第一条 条款",
      text: "第一条 条款\n正文内容。",
      start_char: 0,
      end_char: 12,
    },
  ],
  risks: [
    {
      clause_id: "C01",
      risk_level: "high",
      title: riskTitle,
      plain_explanation: "解读内容",
      citation_status: "verified",
      citations: [],
      citation_notice: null,
      suggested_revision: "修改建议",
      negotiation_script: "谈判话术",
    },
  ],
  summary: {
    overall_level: "high",
    headline: "发现 1 处高危陷阱",
    high_count: 1,
    medium_count: 0,
    safe_count: 0,
    verified_citation_count: 0,
  },
  stats: {
    duration_ms: 20,
    clause_count: 1,
    retrieved_laws_count: 1,
    hallucinations_blocked: 0,
    analysis_source: "offline_demo",
    retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
  },
});

describe("Code Review Fixes (Findings #1, #10, #11)", () => {
  it("Finding #1: DiffView sends auto category/role on custom edited text and renders role_notice & disclaimer", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/api/diff")) {
          const body = JSON.parse(String(init?.body || "{}"));
          sentBodies.push(body);
          return new Response(
            JSON.stringify({
              effective_category: "employment",
              effective_role: "intern",
              role_notice: "【在校生实习法律边界提示】已自动隔离正式劳动法。",
              substantive_change_count: 1,
              ignored_noise_count: 0,
              overall_alert: "检测到 1 处改动。",
              analysis_source: "offline_demo",
              disclaimer: "本工具提供AI辅助初审参考，免费热线 12348。",
              changes: [],
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<DiffView diffSample={MOCK_DIFF_SAMPLE} demoMode={true} />);
    await waitFor(() => expect(sentBodies.length).toBe(1));

    // User edits text to a student internship agreement
    const newBox = screen.getByPlaceholderText(/粘贴对方修改后的合同条款/);
    fireEvent.change(newBox, {
      target: { value: "在校大学生实习协议\n第一条 违约金2万元。" },
    });
    fireEvent.click(screen.getByRole("button", { name: /开始抓鬼对比/ }));

    await waitFor(() => expect(sentBodies.length).toBe(2));
    // Must NOT stay hardcoded to employment/employee from preset sample!
    expect(sentBodies[1].user_role).toBe("auto");
    expect(sentBodies[1].contract_type).toBe("auto");
    // Must render role_notice and disclaimer
    expect(screen.getByText(/在校生实习法律边界提示/)).toBeInTheDocument();
    expect(screen.getByText(/12348/)).toBeInTheDocument();
  });

  it("Finding #10: RiskInspector clears stale follow-up Q&A when switching contracts", async () => {
    const sampleA: SampleContract = {
      sample_id: "s1",
      title: "租房合同A",
      badge: "租房",
      category: "rental",
      role: "tenant",
      description: "A",
      text: "第一条 条款\n正文内容。",
      preset_review: makeReview("租房合同A", "租房风险A"),
    };
    const sampleB: SampleContract = {
      sample_id: "s2",
      title: "实习合同B",
      badge: "实习",
      category: "employment",
      role: "intern",
      description: "B",
      text: "第一条 条款\n正文内容。",
      preset_review: makeReview("实习合同B", "实习风险B"),
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/health")) {
          return new Response(
            JSON.stringify({ status: "ok", mode: "demo_only", laws_count: 40, retrieval_engine: "RRF" }),
            { status: 200 },
          );
        }
        if (url.includes("/api/samples")) {
          return new Response(
            JSON.stringify({ contracts: [sampleA, sampleB], diff_sample: MOCK_DIFF_SAMPLE }),
            { status: 200 },
          );
        }
        if (url.includes("/api/followup")) {
          return new Response(
            JSON.stringify({
              answer: "这是租房合同A专属追问回复内容。",
              citation_status: "verified",
              citations: [],
              hallucinations_blocked: 0,
              analysis_source: "offline_demo",
              disclaimer: "12348",
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /先看清每一行潜台词/ })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /直接体验租房高危样例/ }));
    await waitFor(() => expect(screen.getByText("租房风险A")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /针对这份合同继续追问/ }));
    fireEvent.change(screen.getByPlaceholderText(/输入你的疑问/), {
      target: { value: "押金怎么退？" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^追问$/ }));
    await waitFor(() => expect(screen.getByText("这是租房合同A专属追问回复内容。")).toBeInTheDocument());

    // Switch to contract B via editorial tab -> stale follow-up answer from contract A MUST vanish!
    fireEvent.click(screen.getByRole("button", { name: "实习" }));
    await waitFor(() => expect(screen.getByText("实习风险B")).toBeInTheDocument());
    expect(screen.queryByText("这是租房合同A专属追问回复内容。")).not.toBeInTheDocument();
  });

  it("Finding #11: ImportModal resets hidden category and auto-inferred role when user pastes new text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/parse")) {
          return new Response(
            JSON.stringify({
              filename: "intern.txt",
              text: "在校大学生实习协议\n第一条 实习",
              char_count: 16,
              clause_count: 1,
              inferred_category: "employment",
              inferred_role: "intern",
              intern_auto_detected: true,
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    const submitted: Array<Record<string, unknown>> = [];
    const { rerender } = render(
      <ImportModal
        open={true}
        onClose={() => {}}
        onSubmit={(p) => submitted.push(p)}
      />,
    );

    // Upload an intern file (sets inferred_category='employment', role='intern')
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["在校大学生实习协议"], "intern.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByText(/自动识别为「在校生实习协议」/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /开始审阅/ }));
    expect(submitted[0].user_role).toBe("intern");

    // Re-open modal -> must reset stale hidden category & role cleanly
    rerender(<ImportModal open={false} onClose={() => {}} onSubmit={(p) => submitted.push(p)} />);
    rerender(<ImportModal open={true} onClose={() => {}} onSubmit={(p) => submitted.push(p)} />);

    fireEvent.change(screen.getByPlaceholderText(/粘贴合同全文/), {
      target: { value: "房屋租赁合同\n第一条 押金不退。" },
    });
    fireEvent.click(screen.getByRole("button", { name: /开始审阅/ }));
    expect(submitted[1].contract_type).toBe("auto");
    expect(submitted[1].user_role).toBe("auto");
  });

  it("preserves active sample and selection when switching to Laws tab and returning to Review tab", async () => {
    const sampleA: SampleContract = {
      sample_id: "rental_trap",
      title: "租房合同A",
      badge: "租房",
      category: "rental",
      role: "tenant",
      description: "A",
      text: "第一条 条款\n正文内容。",
      preset_review: makeReview("租房合同A", "租房风险A"),
    };
    const sampleB: SampleContract = {
      sample_id: "employment_offer_trap",
      title: "毕业入职合同B",
      badge: "入职",
      category: "employment",
      role: "employee",
      description: "B",
      text: "第一条 条款\n正文内容。",
      preset_review: makeReview("毕业入职合同B", "毕业入职风险B"),
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/health")) {
          return new Response(
            JSON.stringify({ status: "ok", mode: "demo_only", laws_count: 40, retrieval_engine: "RRF" }),
            { status: 200 },
          );
        }
        if (url.includes("/api/samples")) {
          return new Response(
            JSON.stringify({ contracts: [sampleA, sampleB], diff_sample: MOCK_DIFF_SAMPLE }),
            { status: 200 },
          );
        }
        if (url.includes("/api/laws")) {
          return new Response(
            JSON.stringify({ total: 0, laws: [] }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /先看清每一行潜台词/ })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /直接体验租房高危样例/ }));
    await waitFor(() => expect(screen.getByText("租房风险A")).toBeInTheDocument());

    // Switch to employment sample
    fireEvent.click(screen.getByRole("button", { name: "毕业入职样例" }));
    await waitFor(() => expect(screen.getByText("毕业入职风险B")).toBeInTheDocument());

    // Visit Laws tab then return to Review tab
    fireEvent.click(screen.getByRole("button", { name: "法规库" }));
    await waitFor(() => expect(screen.getByPlaceholderText(/搜关键词/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "审阅台" }));
    await waitFor(() => expect(screen.getByText("毕业入职风险B")).toBeInTheDocument());
    expect(screen.queryByText("租房风险A")).not.toBeInTheDocument();
  });
});
