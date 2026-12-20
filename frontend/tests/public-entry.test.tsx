import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import * as api from "../src/lib/api";
import { buildStudioEntry, openStudioSampleWord, readStudioIntent, studioUrl } from "../src/lib/pages";
import type { HydratedCitation, ReviewResult, RiskItem, SampleContract } from "../src/types/api";

const config = vi.hoisted(() => ({ pages: false }));
vi.mock("../src/lib/pages", async (original) => ({
  ...await original<typeof import("../src/lib/pages")>(),
  get isPages() { return config.pages; },
}));

const clause = (clause_id: string, title: string, text: string) => ({
  clause_id, title, text, start_char: 0, end_char: text.length,
});
const citation: HydratedCitation = {
  law_id: "ZFLZ-2025-10", law_name: "《住房租赁条例》", article: "第十条",
  effective_date: "2025-09-15", status: "现行有效", source_authority: "测试",
  official_text: "押金的数额、返还时间和扣减情形均应约定。",
  plain_summary: "押金应有明确的约定。", scope_note: "", citation_verified: true,
};
const risk = (clause_id: string, title: string, citations: HydratedCitation[] = []): RiskItem => ({
  clause_id, title, citations, risk_level: "high", plain_explanation: "示例风险",
  citation_status: "verified", citation_notice: null, suggested_revision: "示例修订", negotiation_script: "示例沟通",
});
const rentalReview: ReviewResult = {
  contract_title: "租房合同测试样本",
  effective_category: "rental", effective_role: "tenant", role_notice: null, disclaimer: "测试",
  clauses: [
    clause("C01", "第一条 房间", "第一条 房间\n合成房间说明"),
    clause("C03", "第三条 押金退还", "第三条 押金退还\n合成押金条款"),
  ],
  risks: [risk("C01", "不是押金风险"), risk("C03", "押金风险正本", [citation])],
  summary: { overall_level: "high", headline: "两处风险", high_count: 2, medium_count: 0, safe_count: 0, verified_citation_count: 1 },
  stats: { duration_ms: 20, clause_count: 2, retrieved_laws_count: 1, hallucinations_blocked: 0, analysis_source: "offline_demo", retrieval_engine: "test" },
};
const rental = { sample_id: "rental_trap", title: "租房测试", badge: "租房", category: "rental", role: "tenant", description: "", text: "", preset_review: rentalReview } satisfies SampleContract;
const internship = { ...rental, sample_id: "intern_training_trap", title: "实习测试", category: "employment", role: "intern", preset_review: { ...rentalReview, contract_title: "实习合同测试样本" } } satisfies SampleContract;

beforeEach(() => {
  vi.spyOn(api, "fetchHealth").mockResolvedValue({ status: "ok", mode: "demo_only", laws_count: 40, retrieval_engine: "local" });
  vi.spyOn(api, "fetchSamples").mockResolvedValue({
    contracts: [internship, rental],
    diff_sample: { title: "对比", category: "rental", role: "tenant", old_text: "旧", new_text: "新" },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  config.pages = false;
  window.history.replaceState(null, "", "/");
});

describe("匿名访客入口", () => {
  it("从首页取对真实条款和法条，点击即定位对应批注并打开移动批注面板", async () => {
    render(<App />);
    const card = await screen.findByRole("button", { name: /第三条 押金退还/ });
    expect(within(card).getByText("合成押金条款")).toBeInTheDocument();
    expect(within(card).getByText(/《住房租赁条例》第十条/)).toBeInTheDocument();
    fireEvent.click(card);
    const inspector = await screen.findByRole("region", { name: "风险批注" });
    expect(within(inspector).getByText("押金风险正本")).toBeInTheDocument();
    expect(within(inspector).queryByText("不是押金风险")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /风险批注 \(2\)/ })).toHaveAttribute("aria-pressed", "true");
    expect(inspector).toHaveFocus();
  });

  it("Pages 的合同夹和版本对比走魔搭显式 app_path，不送任何合同数据", async () => {
    config.pages = true;
    const popup = vi.spyOn(window, "open").mockImplementation(() => null);
    await act(async () => { render(<App />); });
    const nav = within(screen.getByRole("navigation", { name: "网站主导航" }));
    fireEvent.click(nav.getByRole("button", { name: /^合同夹/ }));
    fireEvent.click(nav.getByRole("button", { name: /^版本对比/ }));
    const urls = popup.mock.calls.map(([url]) => new URL(String(url)));
    expect(urls.every((url) => url.origin === "https://www.modelscope.cn")).toBe(true);
    expect(urls.map((url) => url.searchParams.get("app_path"))).toEqual(["/?view=vault", "/?view=diff"]);
    expect(popup.mock.calls[0]?.[2]).toBe("noopener,noreferrer");
  });

  it("魔搭合同夹直开目标页，不重新审阅或触发在线请求", async () => {
    window.history.replaceState(null, "", "/?view=vault");
    const reviewRequest = vi.spyOn(api, "streamReview");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "我的合同夹" })).toBeInTheDocument();
    expect(reviewRequest).not.toHaveBeenCalled();
  });

  it("Pages Word 跳转带正确公开样例，魔搭打开同一份并由访客主动点击导出", async () => {
    config.pages = true;
    const popup = vi.spyOn(window, "open").mockImplementation(() => null);
    const wordRequest = vi.spyOn(api, "exportAnnotatedDocx");
    const out = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "审阅台" }));
    fireEvent.click(await screen.findByRole("button", { name: "在校实习与培训" }));
    fireEvent.click(screen.getByRole("button", { name: "魔搭导出 Word ↗" }));
    const redirect = new URL(String(popup.mock.calls[0][0]));
    expect(redirect.searchParams.get("mode")).toBe("full");
    const appPath = redirect.searchParams.get("app_path");
    expect(appPath).toBe("/?view=review&sample=intern_training_trap&word=1");
    out.unmount();
    config.pages = false;
    window.history.replaceState(null, "", appPath);
    render(<App />);
    expect(await screen.findByText("实习合同测试样本")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已打开同一份公开样例");
    expect(screen.getByRole("button", { name: "导出 Word" })).toBeEnabled();
    expect(wordRequest).not.toHaveBeenCalled();
  });

  it("未知样例、合同文本或其他字段不构成公开 Word 路径数据，非白名单安全兜底回魔搭首页", () => {
    const popup = vi.spyOn(window, "open").mockImplementation(() => null);
    openStudioSampleWord("自己的合同正文");
    expect(popup).toHaveBeenCalledWith(studioUrl, "_blank", "noopener,noreferrer");
    expect(String(popup.mock.calls[0]?.[0])).not.toContain("自己的合同正文");
    expect(new URL(String(popup.mock.calls[0]?.[0])).searchParams.has("app_path")).toBe(false);
    expect(readStudioIntent("?view=review&sample=custom&word=1")).toEqual({ view: "home" });
    const example = new URL(buildStudioEntry({ view: "review", sampleId: "rental_trap", word: true }));
    const path = example.searchParams.get("app_path");
    expect(readStudioIntent(new URL(path!, "https://localhost").search + "&text=ignored")).toEqual({
      view: "review", sampleId: "rental_trap", word: true,
    });
  });

  it("一次性入口参数消费后清理 URL 并保留无关参数与 hash，切换标签后不残留旧样例或 Word 提示", async () => {
    window.history.replaceState(null, "", "/?view=review&sample=intern_training_trap&word=1&ref=demo#top");
    render(<App />);
    expect(await screen.findByText("实习合同测试样本")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已打开同一份公开样例");
    expect(window.location.search).toBe("?ref=demo");
    expect(window.location.hash).toBe("#top");

    // Navigate away to Laws and back to Review -> stale word banner & requestedSample must be gone
    const nav = within(screen.getByRole("navigation", { name: "网站主导航" }));
    vi.spyOn(api, "fetchLaws").mockResolvedValue({ total: 0, laws: [] });
    fireEvent.click(nav.getByRole("button", { name: "法规库" }));
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByRole("region", { name: "风险批注" });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("Pages 模式 RiskInspector 追问跳转携带当前样例 ID，Footer 跳转项补齐外链箭头", async () => {
    config.pages = true;
    const popup = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<App />);
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("button", { name: "我的合同夹 ↗" })).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "版本暗改对比 ↗" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "审阅台" }));
    await screen.findByText("实习合同测试样本");
    fireEvent.click(screen.getByRole("button", { name: /前往魔搭在线追问/ }));

    const url = new URL(String(popup.mock.calls[0]?.[0]));
    expect(url.origin).toBe("https://www.modelscope.cn");
    expect(url.searchParams.get("app_path")).toBe("/?view=review&sample=intern_training_trap");
  });

  it("首页在样例加载前渲染骨架占位卡避免抖动，加载后高亮押金高危语句", async () => {
    let resolveSamples!: (val: { contracts: SampleContract[]; diff_sample: { title: string; category: "rental"; role: "tenant"; old_text: string; new_text: string } }) => void;
    vi.spyOn(api, "fetchSamples").mockImplementation(
      () => new Promise((r) => { resolveSamples = r; }),
    );
    const realDepositReview: ReviewResult = {
      ...rentalReview,
      clauses: [
        clause("C01", "第一条 房间", "第一条 房间\n普通房间"),
        clause(
          "C03",
          "第三条 押金退还与提前退租违约金",
          "第三条 押金退还与提前退租违约金\n乙方须缴纳押金2600元。退房时房屋墙面、家电须恢复全新原状，否则甲方有权无条件没收全部押金。",
        ),
      ],
    };

    render(<App />);
    expect(screen.getByTestId("home-showcase-skeleton")).toBeInTheDocument();

    await act(async () => {
      resolveSamples({
        contracts: [{ ...rental, preset_review: realDepositReview }],
        diff_sample: { title: "对比", category: "rental", role: "tenant", old_text: "旧", new_text: "新" },
      });
    });

    const card = await screen.findByRole("button", { name: /第三条 押金退还与提前退租违约金/ });
    const mark = card.querySelector("mark.risk-mark");
    expect(mark).not.toBeNull();
    expect(mark?.textContent).toContain("恢复全新原状，否则甲方有权无条件没收全部押金");
  });
});
