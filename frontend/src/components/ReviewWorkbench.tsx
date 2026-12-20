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

export interface ReviewWorkbenchSnapshot {
  activeSampleId: string;
  result: ReviewResult;
  selection: { clauseId: string | null; riskIndex: number };
  onlyRisky: boolean;
  lastSubmission: PendingSubmission | null;
  vaultRecordId: string | null;
  storageWarning: boolean;
}

interface ReviewWorkbenchProps {
  samples: SampleContract[];
  initialSampleId?: string | null;
  initialClauseId?: string;
  onConsumeRequestedSample?: () => void;
  wordEntrySampleId?: string;
  onConsumeWordEntry?: () => void;
  initialVaultRecord?: SavedContractRecord | null;
  onConsumeVaultRecord?: () => void;
  pendingSubmission?: PendingSubmission | null;
  onConsumePending?: () => void;
  initialSnapshot?: ReviewWorkbenchSnapshot | null;
  onSnapshotChange?: (snapshot: ReviewWorkbenchSnapshot | null) => void;
  onSavedToVault?: (result: ReviewResult, sourceText: string) => string | void;
  vaultRecords?: SavedContractRecord[];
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

type SelectedRisk = { clauseId: string | null; riskIndex: number };
type ReviewJump =
  | { pane: "inspector"; scroll?: boolean }
  | { pane: "paper"; clauseId: string; moveFocus: boolean };

function isMobileViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(max-width: 1023px)").matches;
  }
  return window.innerWidth < 1024;
}

function riskSelection(report: ReviewResult, clauseId?: string | null, preferred = -1): SelectedRisk {
  const target = report.clauses.find((clause) => clause.clause_id === clauseId)?.clause_id
    ?? report.clauses.find((clause) => clause.clause_id === report.risks[0]?.clause_id)?.clause_id
    ?? report.clauses[0]?.clause_id ?? null;
  const riskIndex = report.risks[preferred]?.clause_id === target
    ? preferred : report.risks.findIndex((risk) => risk.clause_id === target);
  return { clauseId: target, riskIndex };
}

const SHORT_SAMPLE_LABELS: Record<string, string> = {
  rental_trap: "租房避坑样例",
  employment_offer_trap: "毕业入职样例",
  intern_training_trap: "在校实习与培训",
};

export function ReviewWorkbench({
  samples,
  initialSampleId,
  initialClauseId,
  onConsumeRequestedSample,
  wordEntrySampleId,
  onConsumeWordEntry,
  initialVaultRecord,
  onConsumeVaultRecord,
  pendingSubmission,
  onConsumePending,
  initialSnapshot,
  onSnapshotChange,
  onSavedToVault,
  vaultRecords,
  onOpenVault,
  demoMode,
  onToggleDemoMode,
  onOpenImport,
}: ReviewWorkbenchProps) {
  const canRestoreSnapshot = Boolean(
    initialSnapshot && !initialSampleId && !initialVaultRecord && !pendingSubmission,
  );
  const [activeSampleId, setActiveSampleId] = useState<string>(
    canRestoreSnapshot ? initialSnapshot!.activeSampleId : "",
  );
  const [result, setResult] = useState<ReviewResult | null>(
    canRestoreSnapshot ? initialSnapshot!.result : null,
  );
  const [{ clauseId: selectedClauseId, riskIndex: selectedRiskIndex }, setSelection] =
    useState<SelectedRisk>(
      canRestoreSnapshot ? initialSnapshot!.selection : { clauseId: null, riskIndex: -1 },
    );
  const [jump, setJump] = useState<ReviewJump | null>(null);
  const [onlyRisky, setOnlyRisky] = useState(
    canRestoreSnapshot ? initialSnapshot!.onlyRisky : false,
  );
  const [mobilePane, setMobilePane] = useState<"paper" | "inspector">("paper");

  const [loading, setLoading] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [stageMessage, setStageMessage] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSubmission, setLastSubmission] = useState<PendingSubmission | null>(
    canRestoreSnapshot ? initialSnapshot!.lastSubmission : null,
  );

  const [vaultRecordId, setVaultRecordId] = useState<string | null>(
    canRestoreSnapshot ? initialSnapshot!.vaultRecordId : null,
  );
  const [storageWarning, setStorageWarning] = useState(
    canRestoreSnapshot ? initialSnapshot!.storageWarning : false,
  );
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<number>(0);
  const consumedSampleReqRef = useRef<string | null>(null);
  const inspectorRef = useRef<HTMLDivElement | null>(null);
  const paperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!jump || !result) return;
    const target = jump.pane === "inspector"
      ? inspectorRef.current
      : Array.from(paperRef.current?.querySelectorAll<HTMLElement>("[data-clause-id]") ?? [])
        .find((node) => node.dataset.clauseId === jump.clauseId);
    if (!target) return;
    if (jump.pane === "inspector" || jump.moveFocus) target.focus({ preventScroll: true });
    if (jump.pane !== "inspector" || jump.scroll !== false) {
      target.scrollIntoView?.({ block: "nearest" });
    }
    setJump(null);
  }, [jump, result]);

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
    setVaultRecordId(null);
    setLastSubmission(null);
    setActiveSampleId(found.sample_id);
    setResult(found.preset_review);
    setOnlyRisky(false);
    const selection = riskSelection(found.preset_review, clauseId);
    setSelection(selection);
    const focusedTarget = Boolean(clauseId && clauseId === selection.clauseId);
    setJump(focusedTarget ? { pane: "inspector", scroll: false } : null);
    setMobilePane(focusedTarget && selection.riskIndex >= 0 ? "inspector" : "paper");
  };

  // Load requested vault record immediately when opened from ContractVaultView
  useEffect(() => {
    if (!initialVaultRecord || pendingSubmission) return;
    cancelInFlight();
    setErrorMsg(null);
    setStorageWarning(false);
    setVaultRecordId(initialVaultRecord.id);
    setLastSubmission(null);
    setActiveSampleId("custom");
    setResult(initialVaultRecord.result);
    setOnlyRisky(false);
    setSelection(riskSelection(initialVaultRecord.result));
    setJump(null);
    setMobilePane("paper");
    onConsumeVaultRecord?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialVaultRecord]);

  // Load requested sample (or default first sample) when entering Review Workbench
  useEffect(() => {
    if (samples.length === 0) return;
    if (pendingSubmission || initialVaultRecord) return;
    if (initialSampleId) {
      const reqKey = `${initialSampleId}:${initialClauseId ?? ""}`;
      if (consumedSampleReqRef.current === reqKey) {
        return;
      }
      consumedSampleReqRef.current = reqKey;
      onConsumeRequestedSample?.();
      const target = samples.find((s) => s.sample_id === initialSampleId);
      if (target) {
        applySample(target, initialClauseId);
        return;
      }
    } else {
      consumedSampleReqRef.current = null;
    }
    if (!result && activeSampleId !== "custom") {
      applySample(samples[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples, initialSampleId, initialClauseId, pendingSubmission, initialVaultRecord]);

  const executeReview = async (payload: PendingSubmission, forceDemo: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++seqRef.current;

    onSnapshotChange?.(null);
    setResult(null);
    setSelection({ clauseId: null, riskIndex: -1 });
    setJump(null);
    setStorageWarning(false);
    setVaultRecordId(null);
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
      try {
        const savedId = onSavedToVault?.(reviewRes, payload.text);
        setVaultRecordId(typeof savedId === "string" ? savedId : null);
      } catch {
        setVaultRecordId(null);
        setStorageWarning(true);
      }
      setSelection(riskSelection(reviewRes));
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

  const vaultCount = vaultRecords?.length ?? 0;
  const removedFromVault = Boolean(
    vaultRecordId && vaultRecords && !vaultRecords.some((record) => record.id === vaultRecordId),
  );

  useEffect(() => {
    if (!result || removedFromVault) return;
    onSnapshotChange?.({
      activeSampleId,
      result,
      selection: { clauseId: selectedClauseId, riskIndex: selectedRiskIndex },
      onlyRisky,
      lastSubmission,
      vaultRecordId,
      storageWarning,
    });
  }, [
    activeSampleId,
    result,
    selectedClauseId,
    selectedRiskIndex,
    onlyRisky,
    lastSubmission,
    vaultRecordId,
    storageWarning,
    removedFromVault,
    onSnapshotChange,
  ]);

  useEffect(() => {
    return () => {
      seqRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  const risksByClause = useMemo(() => {
    const map: Record<string, RiskItem> = Object.create(null);
    if (result) {
      for (const r of result.risks) {
        const prior = map[r.clause_id];
        if (!prior || (r.risk_level === "high" && prior.risk_level !== "high")) {
          map[r.clause_id] = r;
        }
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
    onConsumeWordEntry?.();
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
    if (!result) return;
    const selection = riskSelection(result, clauseId, selectedRiskIndex);
    setSelection(selection);
    if (selection.riskIndex >= 0) {
      setMobilePane("inspector");
      if (isMobileViewport()) {
        setJump({ pane: "inspector" });
      }
    }
  };

  const handleSelectRisk = (riskIndex: number) => {
    const risk = result?.risks[riskIndex];
    if (!risk || !result) return;
    const clause = result.clauses.find((item) => item.clause_id === risk.clause_id);
    setSelection({ clauseId: clause?.clause_id ?? null, riskIndex });
    if (clause && !isMobileViewport()) {
      setJump({ pane: "paper", clauseId: clause.clause_id, moveFocus: false });
    }
  };

  const handleShowOriginal = () => {
    if (!selectedClauseId) return;
    setMobilePane("paper");
    setJump({ pane: "paper", clauseId: selectedClauseId, moveFocus: true });
  };

  const handleToggleOnlyRisky = (only: boolean) => {
    setOnlyRisky(only);
    if (!result) return;
    if (only && (!selectedClauseId || !risksByClause[selectedClauseId])) {
      const first = result.clauses.find((clause) => Boolean(risksByClause[clause.clause_id]));
      setSelection(first ? riskSelection(result, first.clause_id) : { clauseId: null, riskIndex: -1 });
    } else if (!only && !selectedClauseId) {
      setSelection(riskSelection(result));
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
                onClick={() => {
                  onConsumeWordEntry?.();
                  applySample(s);
                }}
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
              {result ? (storageWarning || removedFromVault ? "我的合同（未保存）" : "我的合同（已存本地）") : "我的合同"}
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
      {removedFromVault && <p role="status" className="text-sm text-[#991B1B]">此记录已从合同夹移除。若要保留报告，请在离开前导出。</p>}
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
            ref={paperRef}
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
              onToggleOnlyRisky={handleToggleOnlyRisky}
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
            className={`scroll-mt-24 lg:col-span-5 lg:sticky lg:top-[88px] ${
              mobilePane === "inspector" ? "block" : "hidden lg:block"
            }`}
          >
            <RiskInspector
              result={result}
              sampleId={activeSampleId}
              selectedClauseId={selectedClauseId}
              selectedRiskIndex={selectedRiskIndex}
              onSelectRisk={handleSelectRisk}
              onShowOriginal={handleShowOriginal}
              demoMode={demoMode}
            />
          </div>
        </div>
      )}
    </main>
  );
}
