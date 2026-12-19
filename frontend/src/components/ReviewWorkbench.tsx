import { isPages, openStudioSampleWord } from "../lib/pages";
import { AlertCircle, Download, FileText, Loader2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { streamReview } from "../lib/api";
import type { SavedContractRecord } from "../lib/contract-vault";
import { downloadDocxReport, downloadMarkdownReport } from "../lib/export-report";
import type {
  ContractCategory,
  ReviewResult,
  RiskItem,
  SampleContract,
  UserRole,
} from "../types/api";
import { ContractPaper } from "./ContractPaper";
import { RiskInspector } from "./RiskInspector";

export interface PendingSubmission {
  title: string;
  text: string;
  user_role: UserRole;
  contract_type: ContractCategory;
}

interface ReviewWorkbenchProps {
  samples: SampleContract[];
  initialSampleId?: string | null;
  initialClauseId?: string;
  wordEntrySampleId?: string;
  initialVaultRecord?: SavedContractRecord | null;
  pendingSubmission?: PendingSubmission | null;
  onConsumePending?: () => void;
  onSavedToVault?: (result: ReviewResult, sourceText: string) => void;
  vaultCount?: number;
  onOpenVault?: () => void;
  demoMode: boolean;
  onToggleDemoMode: (next: boolean) => void;
  onOpenImport: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  auto: "自动识别",
  tenant: "租客",
  employee: "正式入职员工",
  intern: "在校实习生",
  consumer: "消费者/培训学员",
};

const SHORT_SAMPLE_LABELS: Record<string, string> = {
  rental_trap: "租房避坑样例",
  employment_offer_trap: "毕业入职样例",
  intern_training_trap: "在校实习与培训",
};

export function ReviewWorkbench({
  samples,
  initialSampleId,
  initialClauseId,
  wordEntrySampleId,
  initialVaultRecord,
  pendingSubmission,
  onConsumePending,
  onSavedToVault,
  vaultCount = 0,
  onOpenVault,
  demoMode,
  onToggleDemoMode,
  onOpenImport,
}: ReviewWorkbenchProps) {
  const [activeSampleId, setActiveSampleId] = useState<string>("");
  const [result, setResult] = useState<ReviewResult | null>(null);
  const [selectedClauseId, setSelectedClauseId] = useState<string | null>(null);
  const [onlyRisky, setOnlyRisky] = useState(false);
  const [mobilePane, setMobilePane] = useState<"paper" | "inspector">("paper");

  const [loading, setLoading] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [stageMessage, setStageMessage] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSubmission, setLastSubmission] = useState<PendingSubmission | null>(null);

  const [storageWarning, setStorageWarning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<number>(0);
  const inspectorRef = useRef<HTMLDivElement | null>(null);

  const cancelInFlight = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    seqRef.current += 1;
    setLoading(false);
    setStageMessage("");
  };

  const applySample = (found: SampleContract, clauseId?: string) => {
    cancelInFlight();
    setErrorMsg(null);
    setStorageWarning(false);
    setLastSubmission(null);
    setActiveSampleId(found.sample_id);
    setResult(found.preset_review);
    setOnlyRisky(false);
    const focusClause = found.preset_review.risks.find((risk) => risk.clause_id === clauseId);
    setSelectedClauseId(
      focusClause?.clause_id ?? found.preset_review.risks[0]?.clause_id ?? found.preset_review.clauses[0]?.clause_id ?? null,
    );
    setMobilePane(focusClause ? "inspector" : "paper");
  };

  // Load requested vault record immediately when opened from ContractVaultView
  useEffect(() => {
    if (!initialVaultRecord || pendingSubmission) return;
    cancelInFlight();
    setErrorMsg(null);
    setStorageWarning(false);
    setLastSubmission(null);
    setActiveSampleId("custom");
    setResult(initialVaultRecord.result);
    setOnlyRisky(false);
    setSelectedClauseId(
      initialVaultRecord.result.risks[0]?.clause_id ||
        initialVaultRecord.result.clauses[0]?.clause_id ||
        null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialVaultRecord]);

  // Load requested sample (or default first sample) when entering Review Workbench
  useEffect(() => {
    if (samples.length === 0) return;
    if (pendingSubmission || initialVaultRecord) return;
    if (initialSampleId) {
      const target = samples.find((s) => s.sample_id === initialSampleId);
      if (target && (activeSampleId !== target.sample_id || initialClauseId)) {
        applySample(target, initialClauseId);
        return;
      }
    }
    if (!result && activeSampleId !== "custom") {
      applySample(samples[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples, initialSampleId, initialClauseId]);

  useEffect(() => {
    if (result && initialClauseId && selectedClauseId === initialClauseId && activeSampleId === initialSampleId) {
      inspectorRef.current?.focus();
    }
  }, [result, selectedClauseId, activeSampleId, initialSampleId, initialClauseId]);

  const executeReview = async (payload: PendingSubmission, forceDemo: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++seqRef.current;

    setResult(null);
    setSelectedClauseId(null);
    setStorageWarning(false);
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
      try { onSavedToVault?.(reviewRes, payload.text); }
      catch { setStorageWarning(true); }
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

  // Run newly imported contract submitted from global ImportModal
  useEffect(() => {
    if (pendingSubmission) {
      const payload = pendingSubmission;
      onConsumePending?.();
      void executeReview(payload, demoMode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSubmission]);

  useEffect(() => {
    return () => {
      seqRef.current += 1;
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

  const handleOneClickDemoFallback = () => {
    onToggleDemoMode(true);
    if (lastSubmission) {
      void executeReview(lastSubmission, true);
    } else {
      setErrorMsg(null);
    }
  };

  const handleExportWord = async () => {
    if (!result || exportingWord) return;
    setExportingWord(true);
    setErrorMsg(null);
    try {
      await downloadDocxReport(result.contract_title, result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出 Word 批注文档失败，请稍后重试。");
    } finally {
      setExportingWord(false);
    }
  };

  const handleSelectClause = (clauseId: string) => {
    setSelectedClauseId(clauseId);
    if (window.innerWidth < 1024 && risksByClause[clauseId]) {
      setMobilePane("inspector");
    }
  };

  return (
    <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-5">
      {/* Clean Editorial Sample Switch & Export Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#E5DFD2]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <span className="text-[#8C857B]">示范合同：</span>
          {samples.map((s) => {
            const active = activeSampleId === s.sample_id;
            return (
              <button
                key={s.sample_id}
                type="button"
                onClick={() => applySample(s)}
                className={`pb-0.5 transition cursor-pointer ${
                  active
                    ? "text-[#163A2E] font-semibold border-b border-[#163A2E]"
                    : "text-[#57534E] hover:text-[#1C1917]"
                }`}
              >
                {SHORT_SAMPLE_LABELS[s.sample_id] || s.badge}
              </button>
            );
          })}
          {activeSampleId === "custom" && (
            <span className="text-[#163A2E] font-semibold border-b border-[#163A2E] pb-0.5">
              {result ? (storageWarning ? "我的合同（未保存）" : "我的合同（已存本地）") : "我的合同"}
            </span>
          )}
          {vaultCount > 0 && onOpenVault && (
            <button
              type="button"
              onClick={onOpenVault}
              className="text-[#8C857B] hover:text-[#163A2E] transition cursor-pointer"
            >
              合同夹 ({vaultCount}) →
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <button
            type="button"
            onClick={onOpenImport}
            className="text-[#163A2E] font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {isPages ? "魔搭审阅 ↗" : "更换文档 / 拍照"}
          </button>
          {result && (
            <>
              <button
                type="button"
                disabled={exportingWord}
                onClick={isPages ? () => openStudioSampleWord(activeSampleId) : () => void handleExportWord()}
                className="text-[#1C1917] hover:text-[#163A2E] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
              >
                {exportingWord ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                {isPages ? "魔搭导出 Word ↗" : "导出 Word"}
              </button>
              <button
                type="button"
                onClick={() => downloadMarkdownReport(result.contract_title, result)}
                className="text-[#8C857B] hover:text-[#1C1917] inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Markdown
              </button>
            </>
          )}
        </div>
      </div>

      {wordEntrySampleId && activeSampleId === wordEntrySampleId && result && (
        <p role="status" className="text-xs text-[#57534E]">已打开同一份公开样例。点击「导出 Word」下载批注报告。</p>
      )}
      {storageWarning && <p role="alert" className="text-sm text-[#991B1B]">审阅已完成，但未能保存到本地。离开页面前请导出报告，并检查浏览器存储空间。</p>}

      {/* Top Error Banner + One-Click Fallback */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#991B1B]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          {lastSubmission && (
            <button
              type="button"
              onClick={handleOneClickDemoFallback}
              className="px-3.5 py-1.5 rounded-full bg-[#991B1B] text-white font-semibold hover:bg-[#7F1D1D] cursor-pointer"
            >
              一键切离线演示
            </button>
          )}
        </div>
      )}

      {/* SSE Real-Time Stage Progress Bar */}
      {loading && (
        <div className="rounded-xl border border-[#C6E4D6] bg-[#ECFDF5] px-4 py-2.5 flex items-center gap-2.5 text-xs text-[#163A2E]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span className="font-medium">{stageMessage || "正在审阅合同条款..."}</span>
        </div>
      )}

      {/* Mobile Pane Toggle (Paper / Inspector) */}
      {result && (
        <div className="lg:hidden">
          <div className="grid grid-cols-2 rounded-full border border-[#E6E0D3] bg-[#FBF9F5] p-1 text-xs">
            <button
              type="button"
              onClick={() => setMobilePane("paper")}
              aria-pressed={mobilePane === "paper"}
              className={`py-1.5 rounded-full font-medium transition ${
                mobilePane === "paper" ? "bg-white text-[#1C1917] shadow-2xs" : "text-[#78716C]"
              }`}
            >
              合同原文 ({result.clauses.length})
            </button>
            <button
              type="button"
              onClick={() => setMobilePane("inspector")}
              aria-pressed={mobilePane === "inspector"}
              className={`py-1.5 rounded-full font-medium transition ${
                mobilePane === "inspector"
                  ? "bg-white text-[#163A2E] shadow-2xs"
                  : "text-[#78716C]"
              }`}
            >
              风险批注 ({result.risks.length})
            </button>
          </div>
        </div>
      )}

      {/* Editorial Split Workspace */}
      {!result ? (
        <div className="editorial-sheet rounded-2xl p-12 text-center text-sm text-[#78716C]">
          {activeSampleId === "custom" ? (loading ? "等待本次审阅结果…" : "这次审阅暂无报告。") : "正在加载示范合同与现行官方成文法库..."}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div
            className={`lg:col-span-7 ${
              mobilePane === "paper" ? "block" : "hidden lg:block"
            }`}
          >
            <ContractPaper
              title={result.contract_title}
              clauses={result.clauses}
              keyFacts={result.key_facts ?? []}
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
            ref={inspectorRef}
            tabIndex={-1}
            role="region"
            aria-label="风险批注"
            className={`lg:col-span-5 lg:sticky lg:top-[88px] ${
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
  );
}
