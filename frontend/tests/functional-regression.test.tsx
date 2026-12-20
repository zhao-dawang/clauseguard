import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { DiffView } from "../src/components/DiffView";
import { ImportModal } from "../src/components/ImportModal";
import { LawsView } from "../src/components/LawsView";
import { ReviewWorkbench } from "../src/components/ReviewWorkbench";
import { RiskInspector } from "../src/components/RiskInspector";
import * as api from "../src/lib/api";
import * as imageCompress from "../src/lib/image-compress";
import {
  VAULT_STORAGE_KEY,
  clearContractVault,
  loadContractVault,
  removeContractFromVault,
  saveContractToVault,
} from "../src/lib/contract-vault";
import type {
  DiffResult,
  FollowUpResponse,
  ParseResponse,
  ReviewResult,
  SampleContract,
} from "../src/types/api";

const review: ReviewResult = {
  contract_title: "合同甲",
  effective_category: "rental",
  effective_role: "tenant",
  role_notice: null,
  disclaimer: "测试用",
  clauses: [],
  risks: [],
  summary: {
    overall_level: "low",
    headline: "测试完成",
    high_count: 0,
    medium_count: 0,
    safe_count: 0,
    verified_citation_count: 0,
  },
  stats: {
    duration_ms: 1,
    clause_count: 0,
    retrieved_laws_count: 0,
    hallucinations_blocked: 0,
    analysis_source: "offline_demo",
    retrieval_engine: "test",
  },
};

const oldDiff: DiffResult = {
  effective_category: "rental",
  effective_role: "tenant",
  role_notice: null,
  substantive_change_count: 0,
  ignored_noise_count: 0,
  overall_alert: "旧差异结果",
  changes: [],
  analysis_source: "offline_demo",
  disclaimer: "测试用",
};

const diffSample = {
  title: "示例",
  category: "rental",
  role: "tenant",
  old_text: "甲",
  new_text: "乙",
} as const;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("功能回归", () => {
  it("存储写入失败不虚报记录、不因空间不足删除旧合同", () => {
    saveContractToVault(review, "甲");
    const write = vi.spyOn(Storage.prototype, "setItem");
    // An attempted second write would mean the records were silently truncated.
    write.mockImplementation(function (this: Storage, _key, value) {
      if (JSON.parse(value).length > 1) {
        throw new DOMException("quota", "QuotaExceededError");
      }
      throw Error("unexpected truncation attempt");
    });

    expect(() => saveContractToVault(review, "乙")).toThrow();
    expect(loadContractVault().map((x) => x.source_text)).toEqual(["甲"]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("删除或清空失败保留已有记录", () => {
    const { record } = saveContractToVault(review, "甲");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error("blocked");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw Error("blocked");
    });

    expect(() => removeContractFromVault(record.id)).toThrow();
    expect(() => clearContractVault()).toThrow();
    expect(loadContractVault()).toHaveLength(1);
  });

  it("localStorage 存有损坏 JSON 时自动自愈，不再永久锁死合同夹保存与删除", () => {
    localStorage.setItem(VAULT_STORAGE_KEY, "{broken-json");
    expect(loadContractVault()).toEqual([]);

    const { record, records } = saveContractToVault(review, "新合同正文");
    expect(records).toHaveLength(1);
    expect(record.source_text).toBe("新合同正文");
    expect(loadContractVault()).toHaveLength(1);

    localStorage.setItem(VAULT_STORAGE_KEY, "not-even-json");
    expect(removeContractFromVault(record.id)).toEqual([]);
    expect(loadContractVault()).toEqual([]);
  });

  it("同一站点另一页删掉一个合同时，合同夹徽标与列表同时从两份变为一份", async () => {
    vi.spyOn(api, "fetchHealth").mockResolvedValue({
      status: "ok",
      mode: "demo_only",
      laws_count: 0,
      retrieval_engine: "local",
    });
    vi.spyOn(api, "fetchSamples").mockResolvedValue({
      contracts: [],
      diff_sample: diffSample,
    });
    const { record } = saveContractToVault(review, "保留");
    saveContractToVault({ ...review, contract_title: "待删合同" }, "待删");

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /合同夹\s*\(2\)/ }));
    await screen.findByText("待删合同");

    const key = localStorage.key(0)!;
    await act(async () => {
      localStorage.setItem(key, JSON.stringify([record]));
      window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
    });

    await screen.findByRole("button", { name: /合同夹\s*\(1\)/ });
    expect(screen.queryByText("待删合同")).toBeNull();
    expect(screen.getByText("合同甲")).toBeInTheDocument();
  });

  it("审阅成功但不能存盘时，给出导出办法，不显示已保存", async () => {
    vi.spyOn(api, "streamReview").mockResolvedValue(review);
    render(
      <ReviewWorkbench
        samples={[]}
        demoMode
        onToggleDemoMode={() => {}}
        onOpenImport={() => {}}
        onSavedToVault={() => {
          throw Error("quota");
        }}
        pendingSubmission={{ title: "甲", text: "甲", contract_type: "auto", user_role: "auto" }}
      />,
    );

    await screen.findByText(/审阅已完成，但未能保存到本地/);
    expect(screen.getByRole("button", { name: "Markdown" })).toBeEnabled();
    expect(screen.queryByText(/我的合同（已存本地）/)).toBeNull();
  });

  it("法规加载失败可以重试，成功得到空结果时才显示无匹配", async () => {
    const request = vi
      .spyOn(api, "fetchLaws")
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValue({ total: 0, laws: [] });

    render(<LawsView />);
    await screen.findByRole("alert");
    expect(screen.queryByText(/未找到包含/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await screen.findByText(/未找到包含/);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("法规库搜索 200ms 防抖并在切换分类时通过 AbortController 取消过期请求", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const fetchMock = vi
      .spyOn(api, "fetchLaws")
      .mockImplementation((_params, signal) => {
        signals.push(signal);
        return Promise.resolve({ total: 0, laws: [] });
      });

    vi.useFakeTimers();
    await act(async () => {
      render(<LawsView />);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const input = screen.getByPlaceholderText(/搜关键词/);
    fireEvent.change(input, { target: { value: "押" } });
    fireEvent.change(input, { target: { value: "押金" } });
    fireEvent.change(input, { target: { value: "押金退还" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(199);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      { category: "all", q: "押金退还" },
      expect.any(AbortSignal),
    );

    // Switching category cancels the previous request signal immediately
    const prevSignal = signals[signals.length - 1];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "租房避坑" }));
    });
    expect(prevSignal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("修改输入使已完成及迟到的旧对比失效", async () => {
    let finish!: (x: DiffResult) => void;
    vi.spyOn(api, "runDiff")
      .mockResolvedValueOnce(oldDiff)
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            finish = r;
          }),
      );

    render(<DiffView diffSample={diffSample} demoMode={true} />);
    await screen.findByText(oldDiff.overall_alert);

    fireEvent.change(screen.getByPlaceholderText(/粘贴初版/), {
      target: { value: "签订新文本" },
    });
    expect(screen.queryByText(oldDiff.overall_alert)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /开始抓鬼对比/ }));
    fireEvent.change(screen.getByPlaceholderText(/粘贴对方/), {
      target: { value: "再改" },
    });

    await act(async () => finish(oldDiff));
    expect(screen.queryByText(oldDiff.overall_alert)).toBeNull();
  });

  it("审阅新合同失败时不冒用旧报告或已存标记", async () => {
    const initial = { id: "one", saved_at: "now", source_text: "甲", result: review };
    const props = {
      samples: [],
      initialVaultRecord: initial,
      demoMode: true,
      onToggleDemoMode: () => {},
      onOpenImport: () => {},
    };
    vi.spyOn(api, "streamReview").mockRejectedValue(Error("测试中断"));

    const ui = render(<ReviewWorkbench {...props} />);
    await screen.findByText("合同甲");

    ui.rerender(
      <ReviewWorkbench
        {...props}
        initialVaultRecord={null}
        pendingSubmission={{ title: "乙", text: "新文本", contract_type: "auto", user_role: "auto" }}
      />,
    );
    await screen.findByText("测试中断");
    expect(screen.queryByText("合同甲")).toBeNull();
    expect(screen.queryByRole("button", { name: "Markdown" })).toBeNull();
    expect(screen.queryByText(/我的合同（已存本地）/)).toBeNull();
  });

  it("DiffView 开始解析文件时立即清空旧结果、展示解析态并禁用提交，且旧解析完不清空新对比", async () => {
    let finishParse!: (p: ParseResponse) => void;
    const newDiff: DiffResult = { ...oldDiff, overall_alert: "用户手动发起的新对比结果" };
    vi.spyOn(api, "runDiff")
      .mockResolvedValueOnce(oldDiff)
      .mockResolvedValueOnce(newDiff);
    vi.spyOn(api, "parseDocument").mockImplementation(
      () =>
        new Promise((r) => {
          finishParse = r;
        }),
    );

    const { container } = render(<DiffView diffSample={diffSample} demoMode />);
    await screen.findByText(oldDiff.overall_alert);

    fireEvent.change(container.querySelector("input[type=file]")!, {
      target: { files: [new File(["上传材料"], "test.txt")] },
    });

    // Stale diff result cleared immediately, per-side status visible, submit disabled
    expect(screen.queryByText(oldDiff.overall_alert)).toBeNull();
    expect(screen.getByText("正在解析...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /正在解析文件/ })).toBeDisabled();

    // User manually edits input -> cancels upload parsing state and runs a brand new diff
    const before = screen.getByPlaceholderText(/粘贴初版/);
    fireEvent.change(before, { target: { value: "我的新输入" } });
    const submitBtn = screen.getByRole("button", { name: /开始抓鬼对比/ });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);
    await screen.findByText("用户手动发起的新对比结果");

    // Late upload resolves -> must neither overwrite text nor wipe the new diff result
    await act(async () =>
      finishParse({
        filename: "test.txt",
        text: "过时的上传文本",
        char_count: 7,
        clause_count: 1,
        inferred_category: "rental",
        inferred_role: "tenant",
        intern_auto_detected: false,
      }),
    );
    expect(before).toHaveValue("我的新输入");
    expect(screen.getByText("用户手动发起的新对比结果")).toBeInTheDocument();
  });

  it("示例稍后加载时，不应取消用户已经提交的审阅", async () => {
    let finish!: (r: ReviewResult) => void;
    vi.spyOn(api, "streamReview").mockImplementation(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    const example: SampleContract = {
      sample_id: "preset",
      title: "预置示例",
      badge: "测试",
      category: "rental",
      role: "tenant",
      description: "",
      text: "样例",
      preset_review: { ...review, contract_title: "旧示例" },
    };
    const props = {
      demoMode: true,
      onToggleDemoMode: () => {},
      onOpenImport: () => {},
      onSavedToVault: vi.fn(),
    };

    const page = render(
      <ReviewWorkbench
        {...props}
        samples={[]}
        pendingSubmission={{ title: "甲", text: "新合同", contract_type: "auto", user_role: "auto" }}
      />,
    );
    page.rerender(<ReviewWorkbench {...props} samples={[example]} pendingSubmission={null} />);

    await act(async () => finish(review));
    await screen.findByText("合同甲");
    expect(props.onSavedToVault).toHaveBeenCalledTimes(1);
  });

  it("离开工作台后迟到的审阅不会写入合同夹", async () => {
    let finish!: (r: ReviewResult) => void;
    vi.spyOn(api, "streamReview").mockImplementation(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    const onSaved = vi.fn();

    const { unmount } = render(
      <ReviewWorkbench
        samples={[]}
        demoMode
        onToggleDemoMode={() => {}}
        onOpenImport={() => {}}
        onSavedToVault={onSaved}
        pendingSubmission={{ title: "乙", text: "新", contract_type: "auto", user_role: "auto" }}
      />,
    );
    await waitFor(() => expect(finish).toBeTypeOf("function"));

    unmount();
    await act(async () => finish(review));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("RiskInspector 切换合同时立即重置话术复制状态 copiedId", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const contractA: ReviewResult = {
      ...review,
      contract_title: "合同A",
      clauses: [{ clause_id: "C01", title: "第一条", text: "第一条\n内容A", start_char: 0, end_char: 6 }],
      risks: [
        {
          clause_id: "C01",
          risk_level: "high",
          title: "风险A",
          plain_explanation: "解释A",
          citation_status: "verified",
          citations: [],
          citation_notice: null,
          suggested_revision: "建议A",
          negotiation_script: "话术A",
        },
      ],
    };
    const contractB: ReviewResult = {
      ...contractA,
      contract_title: "合同B",
      risks: [{ ...contractA.risks[0], title: "风险B", negotiation_script: "话术B" }],
    };

    const { rerender } = render(
      <RiskInspector
        result={contractA}
        selectedClauseId="C01"
        selectedRiskIndex={0}
        onSelectRisk={() => {}}
        onShowOriginal={() => {}}
        demoMode
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "怎么谈" }));
    fireEvent.click(screen.getByRole("button", { name: /复制话术/ }));
    await screen.findByText("已复制");

    rerender(
      <RiskInspector
        result={contractB}
        selectedClauseId="C01"
        selectedRiskIndex={0}
        onSelectRisk={() => {}}
        onShowOriginal={() => {}}
        demoMode
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "怎么谈" }));
    expect(screen.queryByText("已复制")).toBeNull();
    expect(screen.getByRole("button", { name: /复制话术/ })).toBeInTheDocument();
  });

  it("StrictMode 下从首页打开非首样例与指定条款 C03 不会被 samples[0] 覆盖", async () => {
    const firstSample: SampleContract = {
      sample_id: "intern_training_trap",
      title: "首位实习样例",
      badge: "实习",
      category: "employment",
      role: "intern",
      description: "",
      text: "第一条 实习",
      preset_review: {
        ...review,
        contract_title: "首位实习样例报告",
        clauses: [{ clause_id: "C01", title: "第一条 实习", text: "第一条 实习\n正文", start_char: 0, end_char: 8 }],
        risks: [
          {
            clause_id: "C01",
            risk_level: "high",
            title: "实习首位风险",
            plain_explanation: "解释",
            citation_status: "verified",
            citations: [],
            citation_notice: null,
            suggested_revision: "改",
            negotiation_script: "谈",
          },
        ],
      },
    };
    const rentalSample: SampleContract = {
      sample_id: "rental_trap",
      title: "租房避坑样例",
      badge: "租房",
      category: "rental",
      role: "tenant",
      description: "",
      text: "第一条 房间\n第三条 押金",
      preset_review: {
        ...review,
        contract_title: "租房非首样例报告",
        clauses: [
          { clause_id: "C01", title: "第一条 房间", text: "第一条 房间\n普通房间", start_char: 0, end_char: 10 },
          { clause_id: "C03", title: "第三条 押金退还", text: "第三条 押金退还\n无条件没收全部押金。", start_char: 11, end_char: 30 },
        ],
        risks: [
          {
            clause_id: "C01",
            risk_level: "medium",
            title: "租房首条非押金风险",
            plain_explanation: "解释1",
            citation_status: "verified",
            citations: [],
            citation_notice: null,
            suggested_revision: "改1",
            negotiation_script: "谈1",
          },
          {
            clause_id: "C03",
            risk_level: "high",
            title: "C03 押金高危风险",
            plain_explanation: "解释3",
            citation_status: "verified",
            citations: [
              {
                law_id: "ZFLZ-2025-10",
                law_name: "《住房租赁条例》",
                article: "第十条",
                effective_date: "2025-09-15",
                status: "现行有效",
                source_authority: "国务院",
                official_text: "出租人无正当理由不得扣减押金。",
                plain_summary: "不能无故扣押金",
                scope_note: "全国适用",
                citation_verified: true,
              },
            ],
            citation_notice: null,
            suggested_revision: "改3",
            negotiation_script: "谈3",
          },
        ],
      },
    };
    const employmentSample: SampleContract = {
      sample_id: "employment_offer_trap",
      title: "毕业入职样例",
      badge: "入职",
      category: "employment",
      role: "employee",
      description: "",
      text: "第一条 试用期",
      preset_review: {
        ...review,
        contract_title: "入职非首样例报告",
        clauses: [{ clause_id: "C01", title: "第一条 试用期", text: "第一条 试用期\n6个月", start_char: 0, end_char: 10 }],
        risks: [
          {
            clause_id: "C01",
            risk_level: "high",
            title: "入职试用期超限风险",
            plain_explanation: "解释",
            citation_status: "verified",
            citations: [],
            citation_notice: null,
            suggested_revision: "改",
            negotiation_script: "谈",
          },
        ],
      },
    };

    vi.spyOn(api, "fetchHealth").mockResolvedValue({
      status: "ok",
      mode: "demo_only",
      laws_count: 40,
      retrieval_engine: "local",
    });
    vi.spyOn(api, "fetchSamples").mockResolvedValue({
      contracts: [firstSample, rentalSample, employmentSample],
      diff_sample: diffSample,
    });

    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );

    // 1) Click homepage deposit card -> must open rental_trap at C03 (not samples[0] or C01)
    const depositCard = await screen.findByRole("button", { name: /第三条 押金退还/ });
    fireEvent.click(depositCard);
    const inspector = await screen.findByRole("region", { name: "风险批注" });
    expect(within(inspector).getByRole("heading", { name: "C03 押金高危风险" })).toBeInTheDocument();
    expect(screen.queryByText("首位实习样例报告")).toBeNull();

    // 2) Return home and click non-first scenario card (employment_offer_trap)
    const nav = within(screen.getByRole("navigation", { name: "网站主导航" }));
    fireEvent.click(nav.getByRole("button", { name: "首页" }));
    fireEvent.click(await screen.findByRole("button", { name: /体验入职样例/ }));
    expect(await screen.findByText("入职试用期超限风险")).toBeInTheDocument();
    expect(screen.queryByText("首位实习样例报告")).toBeNull();
  });

  it("workbenchSnapshot 状态同步：删合同/清空/跨页删除不复活、导入中失败不复活旧合同、存储满切换后仍提示未保存", async () => {
    const sampleDefault: SampleContract = {
      sample_id: "rental_trap",
      title: "默认租房样例",
      badge: "租房",
      category: "rental",
      role: "tenant",
      description: "",
      text: "第一条 默认",
      preset_review: {
        ...review,
        contract_title: "默认租房样例报告",
        clauses: [{ clause_id: "C01", title: "第一条 默认", text: "第一条 默认\n正文", start_char: 0, end_char: 8 }],
      },
    };
    const customA: ReviewResult = {
      ...review,
      contract_title: "自定义合同甲",
      clauses: [{ clause_id: "C01", title: "第一条 甲", text: "第一条 甲\n正文甲", start_char: 0, end_char: 8 }],
    };
    const customB: ReviewResult = {
      ...review,
      contract_title: "自定义合同乙",
      clauses: [{ clause_id: "C01", title: "第一条 乙", text: "第一条 乙\n正文乙", start_char: 0, end_char: 8 }],
    };
    const customUnsaved: ReviewResult = {
      ...review,
      contract_title: "未保存满容合同",
      clauses: [{ clause_id: "C01", title: "第一条 满容", text: "第一条 满容\n正文", start_char: 0, end_char: 8 }],
    };

    vi.spyOn(api, "fetchHealth").mockResolvedValue({
      status: "ok",
      mode: "demo_only",
      laws_count: 40,
      retrieval_engine: "local",
    });
    vi.spyOn(api, "fetchSamples").mockResolvedValue({
      contracts: [sampleDefault],
      diff_sample: diffSample,
    });
    vi.spyOn(api, "fetchLaws").mockResolvedValue({ total: 0, laws: [] });

    const streamSpy = vi
      .spyOn(api, "streamReview")
      .mockResolvedValueOnce(customA)
      .mockRejectedValueOnce(Error("审阅临时失败"))
      .mockImplementationOnce(() => new Promise<ReviewResult>(() => {}))
      .mockResolvedValueOnce(customB)
      .mockResolvedValueOnce(customUnsaved);

    render(<App />);
    await screen.findByRole("heading", { level: 1, name: /先看清每一行潜台词/ });
    const nav = within(screen.getByRole("navigation", { name: "网站主导航" }));

    const submitViaModal = async (text: string) => {
      fireEvent.click(screen.getByRole("button", { name: /^导入合同$/ }));
      fireEvent.change(screen.getByPlaceholderText(/粘贴合同全文/), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: /开始审阅/ }));
    };

    // 1) Import customA -> active in snapshot -> start failed import -> switch to Laws & back -> must NOT resurrect customA
    await submitViaModal("自定义甲正文");
    await screen.findByText("自定义合同甲");
    expect(screen.getByText("我的合同（已存本地）")).toBeInTheDocument();

    await submitViaModal("会失败的导入文本");
    await screen.findByText("审阅临时失败");
    fireEvent.click(nav.getByRole("button", { name: "法规库" }));
    await screen.findByPlaceholderText(/搜关键词/);
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByText("默认租房样例报告");
    expect(screen.queryByText("自定义合同甲")).toBeNull();

    // 2) Open customA from vault -> start in-flight import -> switch away & back -> must NOT resurrect customA
    fireEvent.click(nav.getByRole("button", { name: /^合同夹/ }));
    fireEvent.click(await screen.findByRole("button", { name: /打开审阅/ }));
    await screen.findByText("自定义合同甲");
    await submitViaModal("正在进行中的导入");
    await screen.findByText(/等待本次审阅结果/);
    fireEvent.click(nav.getByRole("button", { name: "法规库" }));
    await screen.findByPlaceholderText(/搜关键词/);
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByText("默认租房样例报告");
    expect(screen.queryByText("自定义合同甲")).toBeNull();

    // 3) Open customA -> delete it in Vault -> return to Review -> must NOT resurrect customA
    fireEvent.click(nav.getByRole("button", { name: /^合同夹/ }));
    fireEvent.click(await screen.findByRole("button", { name: /打开审阅/ }));
    await screen.findByText("自定义合同甲");
    fireEvent.click(nav.getByRole("button", { name: /^合同夹/ }));
    fireEvent.click(await screen.findByRole("button", { name: /删除 自定义合同甲/ }));
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByText("默认租房样例报告");
    expect(screen.queryByText("自定义合同甲")).toBeNull();

    // 4) Import customB -> cross-tab StorageEvent removes it -> return to Review -> must NOT resurrect customB
    await submitViaModal("自定义乙正文");
    await screen.findByText("自定义合同乙");
    const savedBeforeCrossTab = loadContractVault();
    expect(savedBeforeCrossTab).toHaveLength(1);
    await act(async () => {
      localStorage.removeItem(VAULT_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: VAULT_STORAGE_KEY, storageArea: localStorage }));
    });
    expect(screen.queryByText("我的合同（已存本地）")).toBeNull();
    expect(screen.getByText(/此记录已从合同夹移除/)).toBeInTheDocument();
    await act(async () => {
      localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(savedBeforeCrossTab));
      window.dispatchEvent(new StorageEvent("storage", { key: VAULT_STORAGE_KEY, storageArea: localStorage }));
    });
    expect(screen.getByText("我的合同（已存本地）")).toBeInTheDocument();
    fireEvent.click(nav.getByRole("button", { name: "法规库" }));
    await screen.findByPlaceholderText(/搜关键词/);
    await act(async () => {
      localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify([]));
      window.dispatchEvent(new StorageEvent("storage", { key: VAULT_STORAGE_KEY, storageArea: localStorage }));
    });
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByText("默认租房样例报告");
    expect(screen.queryByText("自定义合同乙")).toBeNull();

    // 5) Restore saved record via StorageEvent, open it, then Clear All (2-step confirm) -> must NOT resurrect
    await act(async () => {
      localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(savedBeforeCrossTab));
      window.dispatchEvent(new StorageEvent("storage", { key: VAULT_STORAGE_KEY, storageArea: localStorage }));
    });
    fireEvent.click(nav.getByRole("button", { name: /^合同夹/ }));
    fireEvent.click(await screen.findByRole("button", { name: /打开审阅/ }));
    await screen.findByText("自定义合同乙");
    fireEvent.click(nav.getByRole("button", { name: /^合同夹/ }));
    fireEvent.click(await screen.findByRole("button", { name: "清空全部" }));
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByText("默认租房样例报告");
    expect(screen.queryByText("自定义合同乙")).toBeNull();

    // 6) Storage full -> shows 未保存 -> switch to Laws & back -> STILL shows 未保存 (never 已存本地)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    await submitViaModal("满容正文");
    await screen.findByText("未保存满容合同");
    expect(screen.getByText("我的合同（未保存）")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("未能保存到本地");

    fireEvent.click(nav.getByRole("button", { name: "法规库" }));
    await screen.findByPlaceholderText(/搜关键词/);
    fireEvent.click(nav.getByRole("button", { name: "审阅台" }));
    await screen.findByText("未保存满容合同");
    expect(screen.getByText("我的合同（未保存）")).toBeInTheDocument();
    expect(screen.queryByText("我的合同（已存本地）")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("未能保存到本地");
    expect(streamSpy).toHaveBeenCalledTimes(5);
  });

  it("RiskInspector 追问在切换合同和卸载时中止在途请求并丢弃过期回答", async () => {
    let finishFirst!: (resp: FollowUpResponse) => void;
    const signals: Array<AbortSignal | undefined> = [];
    vi.spyOn(api, "askFollowUp").mockImplementation(
      (_params, signal) => {
        signals.push(signal);
        return new Promise<FollowUpResponse>((resolve) => {
          if (signals.length === 1) finishFirst = resolve;
        });
      },
    );

    const contractA: ReviewResult = { ...review, contract_title: "追问合同A" };
    const contractB: ReviewResult = { ...review, contract_title: "追问合同B" };

    const { rerender, unmount } = render(
      <RiskInspector
        result={contractA}
        selectedClauseId={null}
        selectedRiskIndex={-1}
        onSelectRisk={() => {}}
        onShowOriginal={() => {}}
        demoMode
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /针对这份合同继续追问/ }));
    fireEvent.change(screen.getByPlaceholderText(/输入你的疑问/), { target: { value: "A的问题" } });
    fireEvent.click(screen.getByRole("button", { name: /^追问$/ }));

    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    expect(screen.getByRole("button", { name: /思考中/ })).toBeDisabled();

    // Switch contract mid-flight -> aborts signal and resets asking state
    rerender(
      <RiskInspector
        result={contractB}
        selectedClauseId={null}
        selectedRiskIndex={-1}
        onSelectRisk={() => {}}
        onShowOriginal={() => {}}
        demoMode
      />,
    );
    expect(signals[0]?.aborted).toBe(true);

    // Late answer from Contract A resolves -> must NOT leak into Contract B
    await act(async () => {
      finishFirst({
        answer: "合同A的过时回答",
        citation_status: "verified",
        citations: [],
        hallucinations_blocked: 0,
        analysis_source: "offline_demo",
        disclaimer: "12348",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /针对这份合同继续追问/ }));
    expect(screen.queryByText("合同A的过时回答")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/输入你的疑问/), { target: { value: "B的问题" } });
    const askBtn = screen.getByRole("button", { name: /^追问$/ });
    expect(askBtn).toBeEnabled();

    // Start second request and unmount -> must abort second signal
    fireEvent.click(askBtn);
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });

  it("loadContractVault 强校验过滤缺少 risks 或 summary 的残缺条目不白屏", () => {
    const valid = {
      id: "valid-1",
      saved_at: "2026-12-20T00:00:00Z",
      source_text: "第一条 押金",
      result: review,
    };
    const missingRisks = {
      ...valid,
      id: "bad-no-risks",
      result: { contract_title: "坏1", clauses: [], summary: review.summary },
    };
    const missingSummary = {
      ...valid,
      id: "bad-no-summary",
      result: { contract_title: "坏2", clauses: [], risks: [], summary: null },
    };
    const arraySummary = {
      ...valid,
      id: "bad-array-summary",
      result: { contract_title: "坏3", clauses: [], risks: [], summary: [] },
    };
    localStorage.setItem(
      VAULT_STORAGE_KEY,
      JSON.stringify([valid, missingRisks, missingSummary, arraySummary]),
    );

    const loaded = loadContractVault();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("valid-1");
  });

  it("ImportModal 关闭/重开/卸载时中止在途文件解析与照片 OCR 请求并重置状态", async () => {
    let finishParse!: (p: ParseResponse) => void;
    let parseSignal: AbortSignal | undefined;
    vi.spyOn(api, "parseDocument").mockImplementation((_file, signal) => {
      parseSignal = signal;
      return new Promise<ParseResponse>((resolve) => {
        finishParse = resolve;
      });
    });

    let ocrSignal: AbortSignal | undefined;
    vi.spyOn(api, "parseContractImages").mockImplementation((_imgs, _demo, signal) => {
      ocrSignal = signal;
      return new Promise<ParseResponse>(() => {});
    });
    vi.spyOn(imageCompress, "compressContractPhoto").mockResolvedValue("data:image/jpeg;base64,AAA");

    const { rerender, unmount } = render(
      <ImportModal open={true} demoMode={false} onClose={() => {}} onSubmit={() => {}} />,
    );

    // 1) In-flight document parse aborted on close
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["正文"], "slow.txt", { type: "text/plain" })] },
    });
    expect(parseSignal?.aborted).toBe(false);
    expect(screen.getByText(/正在内存中解析文档/)).toBeInTheDocument();

    rerender(<ImportModal open={false} demoMode={false} onClose={() => {}} onSubmit={() => {}} />);
    expect(parseSignal?.aborted).toBe(true);

    // Reopen -> parsing state reset & late parse resolution ignored
    rerender(<ImportModal open={true} demoMode={false} onClose={() => {}} onSubmit={() => {}} />);
    expect(screen.getByText(/上传 \/ 拖入合同文件/)).toBeInTheDocument();
    await act(async () => {
      finishParse({
        filename: "slow.txt",
        text: "过期解析文本",
        char_count: 6,
        clause_count: 1,
        inferred_category: "rental",
        inferred_role: "tenant",
        intern_auto_detected: false,
      });
    });
    expect(screen.getByPlaceholderText(/粘贴合同全文/)).toHaveValue("");

    // 2) In-flight photo OCR aborted on unmount
    fireEvent.click(screen.getByRole("button", { name: /拍照 \/ 相册拍纸质合同/ }));
    const albumInput = document.querySelectorAll('input[type="file"]')[2] as HTMLInputElement;
    fireEvent.change(albumInput, {
      target: { files: [new File(["img"], "page1.jpg", { type: "image/jpeg" })] },
    });
    const ocrBtn = await screen.findByRole("button", { name: /识别照片文字/ });
    fireEvent.click(ocrBtn);
    expect(ocrSignal?.aborted).toBe(false);

    unmount();
    expect(ocrSignal?.aborted).toBe(true);
  });

  it("DiffView 冷启动用户先输入时不因迟到的 diffSample 覆盖正文，且错误提示具备 role=alert", async () => {
    const runDiffSpy = vi.spyOn(api, "runDiff").mockResolvedValue(oldDiff);
    const { rerender } = render(<DiffView diffSample={null} demoMode={true} />);

    // Empty submit shows role="alert"
    fireEvent.click(screen.getByRole("button", { name: /开始抓鬼对比/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("请同时提供旧版和新版两份合同文本");

    // User types custom text before diffSample arrives
    const oldBox = screen.getByPlaceholderText(/粘贴初版/);
    fireEvent.change(oldBox, { target: { value: "用户自己输入的初版条款" } });

    // Late diffSample arrives -> MUST NOT overwrite user input or auto-run preset diff
    rerender(<DiffView diffSample={diffSample} demoMode={true} />);
    expect(oldBox).toHaveValue("用户自己输入的初版条款");
    expect(runDiffSpy).not.toHaveBeenCalled();
  });
});
