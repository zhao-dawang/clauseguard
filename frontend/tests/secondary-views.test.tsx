import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContractVaultView } from "../src/components/ContractVaultView";
import { DiffView } from "../src/components/DiffView";
import { LawsView } from "../src/components/LawsView";
import {
  clearContractVault,
  loadContractVault,
  removeContractFromVault,
  saveContractToVault,
} from "../src/lib/contract-vault";
import type { DiffSample, ReviewResult } from "../src/types/api";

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

  it("ContractVaultView persists contracts locally in browser storage, reopens them, and deletes cleanly", () => {
    clearContractVault();
    const mockReview: ReviewResult = {
      contract_title: "朝阳区合租合同（个人存底）",
      effective_category: "rental",
      effective_role: "tenant",
      role_notice: null,
      disclaimer: "免费热线12348。",
      key_facts: [{ label: "月租金", value: "2800元/月" }],
      clauses: [
        {
          clause_id: "C01",
          title: "第一条 押金",
          text: "第一条 押金\n押金不退。",
          start_char: 0,
          end_char: 10,
        },
      ],
      risks: [
        {
          clause_id: "C01",
          risk_level: "high",
          title: "押金不退霸王条款",
          plain_explanation: "违法克扣押金。",
          citation_status: "verified",
          citations: [],
          citation_notice: null,
          suggested_revision: "写明退还押金期限。",
          negotiation_script: "房东您好，请写清退押金标准。",
          fallback_strategy: "入住录视频留证。",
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
        duration_ms: 12,
        clause_count: 1,
        retrieved_laws_count: 1,
        hallucinations_blocked: 0,
        analysis_source: "offline_demo",
        retrieval_engine: "RRF",
      },
    };

    const { record } = saveContractToVault(mockReview, "第一条 押金\n押金不退。");
    expect(loadContractVault()).toHaveLength(1);

    const opened: string[] = [];
    const deleted: string[] = [];
    render(
      <ContractVaultView
        records={loadContractVault()}
        onOpenRecord={(r) => opened.push(r.id)}
        onDeleteRecord={(id) => {
          deleted.push(id);
          removeContractFromVault(id);
        }}
        onClearAll={() => clearContractVault()}
        onOpenImport={() => {}}
        onOpenSample={() => {}}
      />,
    );

    expect(screen.getByText("朝阳区合租合同（个人存底）")).toBeInTheDocument();
    expect(screen.getByText(/2800元\/月/)).toBeInTheDocument();
    expect(screen.getByText(/不上传服务器存储/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /打开审阅/ }));
    expect(opened).toEqual([record.id]);

    fireEvent.click(screen.getByRole("button", { name: /删除 朝阳区合租合同/ }));
    expect(deleted).toEqual([record.id]);
    expect(loadContractVault()).toHaveLength(0);

    const commonOpening = "第一条 合同约定。".repeat(60);
    const original = commonOpening + "押金在退租后返还。";
    const revised = commonOpening + "押金在退租后不返还。";
    const savedOriginal = saveContractToVault(mockReview, original).record;
    const savedRevision = saveContractToVault(mockReview, revised).record;

    expect(savedOriginal.id).not.toBe(savedRevision.id);
    expect(loadContractVault().map((item) => item.source_text)).toEqual([revised, original]);

    const repeated = saveContractToVault(mockReview, " " + original + "\n").record;
    expect(repeated.id).toBe(savedOriginal.id);
    expect(loadContractVault()).toHaveLength(2);
  });
});
