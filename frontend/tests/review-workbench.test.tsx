import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { ReviewWorkbench } from "../src/components/ReviewWorkbench";
import { buildMarkdownReport } from "../src/lib/export-report";
import type { ReviewResult, SampleContract } from "../src/types/api";

const MOCK_REVIEW_A: ReviewResult = {
  contract_title: "毕业生首次租房合同（高危避坑样例）",
  effective_category: "rental",
  effective_role: "tenant",
  role_notice: null,
  disclaimer: "本工具提供AI辅助初审参考，免费法律热线12348。",
  key_facts: [
    { label: "月租金", value: "2600元/月 · 押一付三" },
    { label: "押金", value: "2600元" },
  ],
  clauses: [
    {
      clause_id: "C01",
      title: "第一条 押金约定",
      text: "第一条 押金约定\n乙方提前退租押金不退，且另赔三个月租金。",
      start_char: 0,
      end_char: 28,
    },
    {
      clause_id: "C02",
      title: "第二条 维修责任",
      text: "第二条 维修责任\n租赁期间所有电器及主体结构维修均由乙方承担。",
      start_char: 29,
      end_char: 60,
    },
  ],
  risks: [
    {
      clause_id: "C01",
      risk_level: "high",
      title: "克扣押金与天价违约金",
      plain_explanation: "没收押金并另赔三个月租金远超合理损失。",
      citation_status: "verified",
      citations: [
        {
          law_id: "ZFLZ-2025-10",
          law_name: "《住房租赁条例》",
          article: "第十条",
          effective_date: "2025-09-15",
          status: "现行有效",
          source_authority: "国务院令第812号",
          official_text: "除住房租赁合同约定的情形以外，出租人无正当理由不得扣减押金。",
          plain_summary: "不能无正当理由克扣押金。",
          scope_note: "全国适用。",
          citation_verified: true,
        },
      ],
      citation_notice: null,
      suggested_revision: "约定正常磨损不扣押金，违约金封顶1个月租金。",
      negotiation_script: "房东您好，建议把提前退租违约金调整为1个月押金封顶。",
      fallback_strategy: "底线是手写补充允许转租免违约金，并录制入住验房视频留证。",
    },
    {
      clause_id: "C02",
      risk_level: "medium",
      title: "房屋大修责任转嫁租客",
      plain_explanation: "主体结构及自然老化维修应由房东负责。",
      citation_status: "verified",
      citations: [
        {
          law_id: "MFD-712",
          law_name: "《中华人民共和国民法典》",
          article: "第七百一十二条",
          effective_date: "2021-01-01",
          status: "现行有效",
          source_authority: "全国人大",
          official_text: "出租人应当履行租赁物的维修义务，但是当事人另有约定的除外。",
          plain_summary: "默认由房东负责维修。",
          scope_note: "全国适用。",
          citation_verified: true,
        },
      ],
      citation_notice: null,
      suggested_revision: "人为损坏租客修，自然老化房东修。",
      negotiation_script: "房东您好，自然老化维修建议明确由您负责。",
    },
  ],
  summary: {
    overall_level: "high",
    headline: "发现 1 处高危陷阱，签约前强烈建议谈判修改",
    high_count: 1,
    medium_count: 1,
    safe_count: 0,
    verified_citation_count: 2,
  },
  stats: {
    duration_ms: 42,
    clause_count: 2,
    retrieved_laws_count: 2,
    hallucinations_blocked: 0,
    analysis_source: "offline_demo",
    retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
    model_used: "offline-preset",
  },
};

const MOCK_SAMPLES: SampleContract[] = [
  {
    sample_id: "rental_trap",
    title: MOCK_REVIEW_A.contract_title,
    badge: "租房高危",
    category: "rental",
    role: "tenant",
    description: "租房高危样例",
    text: "第一条 押金约定\n乙方提前退租押金不退，且另赔三个月租金。\n第二条 维修责任\n租赁期间所有电器及主体结构维修均由乙方承担。",
    preset_review: MOCK_REVIEW_A,
  },
];

describe("ClauseGuard Editorial Website & ReviewWorkbench", () => {
  it("builds a clean Markdown report containing official verified statutes and 12348 notice", () => {
    const md = buildMarkdownReport(MOCK_REVIEW_A.contract_title, MOCK_REVIEW_A);
    expect(md).toContain("毕业生首次租房合同");
    expect(md).toContain("《住房租赁条例》第十条");
    expect(md).toContain("12348");
    expect(md).toContain("房东您好");
  });

  it("lands on spacious editorial HomePage and enters ReviewWorkbench with clause sync", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/health")) {
          return new Response(
            JSON.stringify({
              status: "ok",
              mode: "demo_only",
              laws_count: 40,
              retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/samples")) {
          return new Response(
            JSON.stringify({
              contracts: MOCK_SAMPLES,
              diff_sample: {
                title: "对比样例",
                category: "employment",
                role: "employee",
                old_text: "第一条 试用期\n1个月",
                new_text: "第一条 试用期\n6个月",
              },
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<App />);

    // Editorial magazine hero renders first
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: /先看清每一行潜台词/ })).toBeInTheDocument();
    });

    // Click through to the rental sample review workbench
    fireEvent.click(screen.getByRole("button", { name: /直接体验租房高危样例/ }));

    await waitFor(() => {
      expect(screen.getByText("克扣押金与天价违约金")).toBeInTheDocument();
    });
    expect(screen.getByText(/《住房租赁条例》/)).toBeInTheDocument();

    // Clicking C02 in the paper switches right inspector to C02
    fireEvent.click(screen.getByText("第二条 维修责任"));
    await waitFor(() => {
      expect(screen.getByText("房屋大修责任转嫁租客")).toBeInTheDocument();
    });
    expect(screen.getByText(/第七百一十二条/)).toBeInTheDocument();
  });

  it("renders key facts strip, progressive 3-tab inspector with fallback strategy, and Word export button", async () => {
    let exportCalled = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/health")) {
          return new Response(
            JSON.stringify({
              status: "ok",
              mode: "demo_only",
              laws_count: 40,
              retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/samples")) {
          return new Response(
            JSON.stringify({
              contracts: MOCK_SAMPLES,
              diff_sample: {
                title: "对比",
                category: "employment",
                role: "employee",
                old_text: "旧",
                new_text: "新",
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/export/docx")) {
          exportCalled = true;
          return new Response(new Blob(["fake-docx"]), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /先看清每一行潜台词/ })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /直接体验租房高危样例/ }));

    await waitFor(() => expect(screen.getByText("2600元/月 · 押一付三")).toBeInTheDocument());

    // Default tab is 核心解读 (script/fallback hidden to reduce clutter)
    expect(screen.queryByText(/底线是手写补充允许转租/)).not.toBeInTheDocument();

    // Switch to 官方依据 tab
    fireEvent.click(screen.getByRole("tab", { name: /官方依据/ }));
    expect(screen.getByText(/出租人无正当理由不得扣减押金/)).toBeInTheDocument();

    // Switch to 怎么谈 tab -> displays script + bottom-line fallback strategy
    fireEvent.click(screen.getByRole("tab", { name: /怎么谈/ }));
    expect(screen.getByText(/底线是手写补充允许转租/)).toBeInTheDocument();

    // Click 导出 Word -> calls POST /api/export/docx
    fireEvent.click(screen.getByRole("button", { name: /导出 Word/ }));
    await waitFor(() => expect(exportCalled).toBe(true));
  });

  it("shows single-entry camera/album sheet in ImportModal and 1-click demo fallback on API error", async () => {
    let streamCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/health")) {
          return new Response(
            JSON.stringify({
              status: "ok",
              mode: "online_ready",
              laws_count: 40,
              retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
              model: "deepseek-chat",
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/samples")) {
          return new Response(
            JSON.stringify({
              contracts: MOCK_SAMPLES,
              diff_sample: {
                title: "对比样例",
                category: "employment",
                role: "employee",
                old_text: "第一条\n旧",
                new_text: "第一条\n新",
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/review/stream")) {
          streamCalls += 1;
          if (streamCalls === 1) {
            return new Response(
              JSON.stringify({ detail: "在线大模型余额不足，请切离线演示模式。" }),
              { status: 429 },
            );
          }
          const sse =
            `event: stage\ndata: ${JSON.stringify({ stage: "parsing", message: "解析中" })}\n\n` +
            `event: result\ndata: ${JSON.stringify(MOCK_REVIEW_A)}\n\n`;
          return new Response(sse, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: /先看清每一行潜台词/ })).toBeInTheDocument();
    });

    // Open import modal from hero CTA and test single-entry photo/album chooser
    fireEvent.click(screen.getByRole("button", { name: /上传文档 \/ 拍照审阅/ }));
    fireEvent.click(screen.getByRole("button", { name: /拍照 \/ 相册拍纸质合同/ }));
    expect(screen.getByRole("button", { name: /现场拍照/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /从相册选择/ })).toBeInTheDocument();

    // Paste text & submit to trigger online stream error
    const textarea = screen.getByPlaceholderText(/粘贴合同全文/);
    fireEvent.change(textarea, {
      target: { value: "第一条 押金\n乙方提前退租押金不退。" },
    });
    fireEvent.click(screen.getByRole("button", { name: /开始审阅/ }));

    await waitFor(() => {
      expect(screen.getByText(/余额不足/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /一键切离线演示/ }));
    await waitFor(() => {
      expect(screen.queryByText(/余额不足/)).not.toBeInTheDocument();
      expect(streamCalls).toBe(2);
    });
  });

  it("aborts stale in-flight stream when user switches sample so old result never overwrites", async () => {
    let capturedSignal: AbortSignal | undefined;
    const secondSample: SampleContract = {
      ...MOCK_SAMPLES[0],
      sample_id: "employment_offer_trap",
      title: "应届生首份正式劳动合同",
      badge: "入职高危",
      preset_review: {
        ...MOCK_REVIEW_A,
        contract_title: "应届生首份正式劳动合同",
        risks: [
          {
            ...MOCK_REVIEW_A.risks[0],
            title: "试用期严重超法定上限",
          },
        ],
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/api/health")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                status: "ok",
                mode: "demo_only",
                laws_count: 40,
                retrieval_engine: "BM25 + Local Semantic Vector (RRF)",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes("/api/samples")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                contracts: [MOCK_SAMPLES[0], secondSample],
                diff_sample: {
                  title: "对比",
                  category: "employment",
                  role: "employee",
                  old_text: "旧",
                  new_text: "新",
                },
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes("/api/review/stream")) {
          capturedSignal = init?.signal ?? undefined;
          return new Promise<Response>(() => {});
        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      }),
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: /先看清每一行潜台词/ })).toBeInTheDocument();
    });

    // Open import modal and start slow custom review
    fireEvent.click(screen.getByRole("button", { name: /^导入合同$/ }));
    fireEvent.change(screen.getByPlaceholderText(/粘贴合同全文/), {
      target: { value: "第一条 押金\n押金不退" },
    });
    fireEvent.click(screen.getByRole("button", { name: /开始审阅/ }));

    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
      expect(capturedSignal?.aborted).toBe(false);
    });

    // Switch sample tab mid-flight -> must abort stale request immediately
    fireEvent.click(screen.getByRole("button", { name: /毕业入职样例/ }));
    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.getByText("试用期严重超法定上限")).toBeInTheDocument();
    });
  });
});

describe("Bidirectional clause and risk navigation", () => {
  function openWorkbench() {
    const firstReport = structuredClone(MOCK_REVIEW_A);
    firstReport.risks.splice(1, 0, {
      ...firstReport.risks[0],
      risk_level: "medium",
      title: "同条款的另一个风险",
    });
    firstReport.clauses.push({
      ...firstReport.clauses[0],
      clause_id: "C03",
      title: "第三条 普通条款",
    });
    const otherReport = structuredClone(MOCK_REVIEW_A);
    otherReport.risks[0].title = "另一份报告的第一项";
    return render(
      <ReviewWorkbench
        samples={[
          { ...MOCK_SAMPLES[0], preset_review: firstReport },
          { ...MOCK_SAMPLES[0], sample_id: "employment_offer_trap", preset_review: otherReport },
        ]}
        demoMode
        onToggleDemoMode={() => {}}
        onOpenImport={() => {}}
      />,
    );
  }

  it("selects each risk independently, keeps desktop focus on clause without hijacking to inspector, and preserves selected duplicate", () => {
    openWorkbench();
    const box = screen.getByRole("region", { name: "风险批注" });
    const cards = within(box);
    const risk = cards.getByRole("button", { name: /第 2 项风险：同条款/ });
    fireEvent.click(risk);
    expect(risk).toHaveAttribute("aria-current", "true");
    expect(cards.getByRole("heading", { name: "同条款的另一个风险" })).toBeInTheDocument();
    fireEvent.click(cards.getByRole("button", { name: "查看对应原文" }));
    const article = document.querySelector("[data-clause-id='C01']");
    expect(article).toHaveFocus();
    expect(article).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector("[data-clause-id='C03']")).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(article!, { key: "Enter" });
    // On desktop (>=1024px), focus stays on the clause instead of being hijacked to inspector
    expect(article).toHaveFocus();
    expect(risk).toHaveAttribute("aria-current", "true");
    fireEvent.click(cards.getByRole("button", { name: "下一条风险" }));
    expect(cards.getByRole("heading", { name: "房屋大修责任转嫁租客" })).toBeInTheDocument();
  });

  it("moves focus to inspector on mobile viewport (<1024px) when selecting a risky clause", () => {
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("1023px"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    try {
      openWorkbench();
      const box = screen.getByRole("region", { name: "风险批注" });
      const article = document.querySelector("[data-clause-id='C01']") as HTMLElement;
      article.focus();
      fireEvent.keyDown(article, { key: "Enter" });
      expect(box).toHaveFocus();
    } finally {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: origMatchMedia,
      });
    }
  });

  it("focuses inspector with preventScroll once on initialClauseId and never steals focus again when clicking back on desktop", () => {
    const onConsumeRequestedSample = vi.fn();
    render(
      <ReviewWorkbench
        samples={MOCK_SAMPLES}
        initialSampleId="rental_trap"
        initialClauseId="C02"
        onConsumeRequestedSample={onConsumeRequestedSample}
        demoMode
        onToggleDemoMode={() => {}}
        onOpenImport={() => {}}
      />,
    );
    const box = screen.getByRole("region", { name: "风险批注" });
    expect(onConsumeRequestedSample).toHaveBeenCalledTimes(1);
    expect(box).toHaveFocus();
    expect(within(box).getByRole("heading", { name: "房屋大修责任转嫁租客" })).toBeInTheDocument();

    // Clicking C01 then returning to C02 on desktop must keep focus on C02 (no re-hijack)
    const c1 = document.querySelector("[data-clause-id='C01']") as HTMLElement;
    const c2 = document.querySelector("[data-clause-id='C02']") as HTMLElement;
    c1.focus();
    fireEvent.click(c1);
    expect(c1).toHaveFocus();
    c2.focus();
    fireEvent.click(c2);
    expect(c2).toHaveFocus();
    expect(box).not.toHaveFocus();
  });

  it("does not leave selection pinned to a clause hidden by the risk filter or reused by a replacement report", () => {
    openWorkbench();
    fireEvent.click(document.querySelector("[data-clause-id='C03']")!);
    expect(document.querySelector("[data-clause-id='C03']")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /只看风险/ }));
    expect(document.querySelector("[data-clause-id='C03']")).not.toBeInTheDocument();
    expect(document.querySelector("[data-clause-id='C01']")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /第 2 项风险：同条款/ }));
    fireEvent.click(screen.getByRole("button", { name: "毕业入职样例" }));
    expect(screen.getByRole("heading", { name: "另一份报告的第一项" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "同条款的另一个风险" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 1 项风险：另一份报告/ })).toHaveAttribute("aria-current", "true");
  });
});
