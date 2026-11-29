import { AlertCircle, Download, Loader2, Plus, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { streamReview } from "../lib/api";
import { downloadMarkdownReport } from "../lib/export-report";
import type {
  ContractCategory,
  HealthInfo,
  ReviewResult,
  RiskItem,
  SampleContract,
  UserRole,
} from "../types/api";
import { ContractPaper } from "./ContractPaper";
import { ImportModal } from "./ImportModal";
import { RiskInspector } from "./RiskInspector";

interface ReviewWorkbenchProps {
  samples: SampleContract[];
  health: HealthInfo | null;
  demoMode: boolean;
  onToggleDemoMode: (next: boolean) => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  auto: "自动识别",
  tenant: "租客",
  employee: "正式入职员工",
  intern: "在校实习生",
  consumer: "消费者/培训学员",
};

interface PendingSubmission {
  title: string;
  text: string;
  user_role: UserRole;
  contract_type: ContractCategory;
}

export function ReviewWorkbench({
  samples,
  health,
  demoMode,
  onToggleDemoMode,
}: ReviewWorkbenchProps) {
  const [activeSampleId, setActiveSampleId] = useState<string>("");
  const [result, setResult] = useState<ReviewResult | null>(null);
  const [selectedClauseId, setSelectedClauseId] = useState<string | null>(null);
  const [onlyRisky, setOnlyRisky] = useState(false);
  const [mobilePane, setMobilePane] = useState<"paper" | "inspector">("paper");
  const [importOpen, setImportOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [stageMessage, setStageMessage] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSubmission, setLastSubmission] = useState<PendingSubmission | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<number>(0);

  // Instant-open preload of the first curated high-risk contract sample
  useEffect(() => {
    if (samples.length > 0 && !result) {
      const first = samples[0];
      setActiveSampleId(first.sample_id);
      setResult(first.preset_review);
      setSelectedClauseId(
        first.preset_review.risks[0]?.clause_id || first.preset_review.clauses[0]?.clause_id || null,
      );
    }
  }, [samples, result]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const risksByClause = useMemo(() => {
    const map: Record<string, RiskItem> = {};
    if (result) {
      for (const r of result.risks) {
        map[r.clause_id] = r;
      }
    }
    return map;
  }, [result]);

  const cancelInFlight = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    seqRef.current += 1;
    setLoading(false);
    setStageMessage("");
  };

  const handleSelectSample = (sampleId: string) => {
    const found = samples.find((s) => s.sample_id === sampleId);
    if (!found) return;
    cancelInFlight();
    setErrorMsg(null);
    setActiveSampleId(found.sample_id);
    setResult(found.preset_review);
    setOnlyRisky(false);
    setSelectedClauseId(
      found.preset_review.risks[0]?.clause_id || found.preset_review.clauses[0]?.clause_id || null,
    );
  };

  const executeReview = async (payload: PendingSubmission, forceDemo: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++seqRef.current;

    setLastSubmission(payload);
    setActiveSampleId("custom");
    setLoading(true);
    setErrorMsg(null);
    setStageMessage("正在准备解析合同...");

    try {
      const reviewRes = await streamReview(
        {
          title: payload.title,
          text: payload.text,
          contract_type: payload.contract_type,
          user_role: payload.user_role,
          demo_mode: forceDemo,
        },
        {
          signal: controller.signal,
          onStage: (_stage, msg) => {
            if (seqRef.current === reqSeq) {
              setStageMessage(msg);
            }
          },
        },
      );
      if (seqRef.current !== reqSeq) return;
      setResult(reviewRes);
      setSelectedClauseId(
        reviewRes.risks[0]?.clause_id || reviewRes.clauses[0]?.clause_id || null,
      );
      setOnlyRisky(false);
      setMobilePane("inspector");
    } catch (err) {
      if (controller.signal.aborted || seqRef.current !== reqSeq) return;
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "审阅失败，请重试或一键切换离线演示模式。",
      );
    } finally {
      if (seqRef.current === reqSeq) {
        setLoading(false);
        setStageMessage("");
      }
    }
  };

  const handleOneClickDemoFallback = () => {
    onToggleDemoMode(true);
    if (lastSubmission) {
      void executeReview(lastSubmission, true);
    } else {
      setErrorMsg(null);
    }
  };

  const handleSelectClause = (clauseId: string) => {
    setSelectedClauseId(clauseId);
    if (window.innerWidth < 1024 && risksByClause[clauseId]) {
      setMobilePane("inspector");
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Slim Editorial Top Action Bar */}
      <header
        className="sticky top-0 z-20 border-b px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 backdrop-blur-md"
        style={{
          backgroundColor: "rgba(246, 243, 236, 0.92)",
          borderColor: "var(--paper-border)",
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="md:hidden font-editorial font-bold text-base text-[#163A2E]">
            明签
          </span>
          <label className="sr-only" htmlFor="sample-select">
            选择示范合同
          </label>
          <select
            id="sample-select"
            value={activeSampleId}
            onChange={(e) => handleSelectSample(e.target.value)}
            className="max-w-[210px] sm:max-w-xs truncate rounded-lg border border-[#DCD5C6] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1C1917] focus:outline-none focus:border-[#163A2E] cursor-pointer"
          >
            {samples.map((s) => (
              <option key={s.sample_id} value={s.sample_id}>
                [{s.badge}] {s.title}
              </option>
            ))}
            {activeSampleId === "custom" && (
              <option value="custom">当前导入：{result?.contract_title || "自定义合同"}</option>
            )}
          </select>
        </div>

        <div className="flex items-center gap-2">
          {/* Online / Demo Status Switch */}
          {health?.mode === "online_ready" ? (
            <button
              type="button"
              onClick={() => onToggleDemoMode(!demoMode)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer inline-flex items-center gap-1 ${
                demoMode
                  ? "bg-white text-[#57534E] border-[#DCD5C6]"
                  : "bg-[#ECFDF5] text-[#163A2E] border-[#A7F3D0]"
              }`}
              title="切换在线AI深度审阅或免Key离线演示模式"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {demoMode ? "离线演示" : "在线 AI"}
            </button>
          ) : (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-[#EFECE3] text-[#57534E]">
              免 Key 演示模式
            </span>
          )}

          {result && (
            <button
              type="button"
              onClick={() => downloadMarkdownReport(result.contract_title, result)}
              title="导出 Markdown 避坑审阅报告"
              className="px-2.5 py-1.5 rounded-lg border border-[#DCD5C6] bg-white hover:bg-[#FBF9F5] text-xs font-medium text-[#44403C] inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">导出报告</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-[#163A2E] hover:bg-[#1F4D3D] text-white text-xs font-semibold inline-flex items-center gap-1 shadow-xs transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            导入合同
          </button>
        </div>
      </header>

      {/* Top Error Banner + One-Click Fallback */}
      {errorMsg && (
        <div
          role="alert"
          className="mx-4 sm:mx-6 mt-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#991B1B]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={handleOneClickDemoFallback}
            className="px-3 py-1.5 rounded-lg bg-[#991B1B] text-white font-semibold hover:bg-[#7F1D1D] cursor-pointer"
          >
            一键切离线演示
          </button>
        </div>
      )}

      {/* SSE Real-Time Stage Progress Bar */}
      {loading && (
        <div className="mx-4 sm:mx-6 mt-3 rounded-xl border border-[#C6E4D6] bg-[#ECFDF5] px-4 py-2.5 flex items-center gap-2.5 text-xs text-[#163A2E]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span className="font-medium">{stageMessage || "正在审阅合同条款..."}</span>
        </div>
      )}

      {/* Mobile Pane Toggle (Paper / Inspector) */}
      {result && (
        <div className="lg:hidden px-4 pt-3">
          <div className="grid grid-cols-2 rounded-xl border border-[#E6E0D3] bg-[#FBF9F5] p-1 text-xs">
            <button
              type="button"
              onClick={() => setMobilePane("paper")}
              className={`py-1.5 rounded-lg font-medium transition ${
                mobilePane === "paper" ? "bg-white text-[#1C1917] shadow-2xs" : "text-[#78716C]"
              }`}
            >
              合同原文 ({result.clauses.length})
            </button>
            <button
              type="button"
              onClick={() => setMobilePane("inspector")}
              className={`py-1.5 rounded-lg font-medium transition ${
                mobilePane === "inspector"
                  ? "bg-white text-[#B91C1C] shadow-2xs"
                  : "text-[#78716C]"
              }`}
            >
              风险批注 ({result.risks.length})
            </button>
          </div>
        </div>
      )}

      {/* Main Split Editorial Workspace (54% Paper / 46% Inspector) */}
      <main className="flex-1 px-4 sm:px-6 py-4 sm:py-5 pb-20 md:pb-6 max-w-[1440px] w-full mx-auto">
        {!result ? (
          <div className="editorial-sheet rounded-2xl p-10 text-center text-sm text-[#78716C]">
            正在加载示范合同与现行官方成文法库...
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div
              className={`lg:col-span-7 ${
                mobilePane === "paper" ? "block" : "hidden lg:block"
              }`}
            >
              <ContractPaper
                title={result.contract_title}
                clauses={result.clauses}
                risksByClause={risksByClause}
                selectedClauseId={selectedClauseId}
                onlyRisky={onlyRisky}
                onToggleOnlyRisky={setOnlyRisky}
                onSelectClause={handleSelectClause}
                roleNotice={result.role_notice}
                effectiveRoleLabel={ROLE_LABELS[result.effective_role] || "自动识别"}
              />
            </div>

            <div
              className={`lg:col-span-5 lg:sticky lg:top-[64px] ${
                mobilePane === "inspector" ? "block" : "hidden lg:block"
              }`}
            >
              <RiskInspector
                result={result}
                selectedClauseId={selectedClauseId}
                onSelectClause={setSelectedClauseId}
                demoMode={demoMode}
              />
            </div>
          </div>
        )}
      </main>

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSubmit={(payload) => void executeReview(payload, demoMode)}
      />
    </div>
  );
}
