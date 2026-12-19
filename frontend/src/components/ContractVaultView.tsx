import { ArrowRight, FileText, FolderOpen, Loader2, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import type { SavedContractRecord } from "../lib/contract-vault";
import { downloadDocxReport } from "../lib/export-report";
import type { UserRole } from "../types/api";

interface ContractVaultViewProps {
  records: SavedContractRecord[];
  onOpenRecord: (record: SavedContractRecord) => void;
  onDeleteRecord: (id: string) => void;
  onClearAll: () => void;
  onOpenImport: () => void;
  onOpenSample: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  auto: "自动识别",
  tenant: "租客",
  employee: "正式入职员工",
  intern: "在校实习生",
  consumer: "消费者/培训学员",
};

function formatSavedTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${y}-${m}-${day} ${hh}:${mm}`;
  } catch {
    return "";
  }
}

export function ContractVaultView({
  records,
  onOpenRecord,
  onDeleteRecord,
  onClearAll,
  onOpenImport,
  onOpenSample,
}: ContractVaultViewProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [writeError, setWriteError] = useState<string | null>(null);
  const changeRecords = (operation: () => void) => {
    try { operation(); setWriteError(null); }
    catch { setWriteError("未能更新合同夹，原记录未删除。请检查浏览器存储设置后重试。"); }
  };

  const handleExportWord = async (record: SavedContractRecord) => {
    if (exportingId) return;
    setExportingId(record.id);
    setExportError(null);
    try {
      await downloadDocxReport(record.result.contract_title, record.result);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "导出 Word 批注文档失败，请稍后重试。");
    } finally {
      setExportingId(null);
    }
  };

  return (
    <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-8">
      {/* Calm Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-[#E5DFD2]">
        <div className="space-y-1.5">
          <h1 className="font-editorial text-2xl sm:text-[28px] font-bold text-[#1C1917] tracking-tight">
            我的合同夹
          </h1>
          <p className="text-xs sm:text-[13px] text-[#78716C] leading-relaxed">
            上传审阅过的合同会自动留存在当前浏览器本地，不上传服务器存储，每个人的合同夹彼此完全独立。
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs">
          {records.length > 0 && (
            confirmClear ? (
              <div className="inline-flex items-center gap-2 text-[#B91C1C]">
                <span>确定清空全部？</span>
                <button
                  type="button"
                  onClick={() => {
                    changeRecords(onClearAll);
                    setConfirmClear(false);
                  }}
                  className="font-semibold underline cursor-pointer"
                >
                  确认
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="text-[#8C857B] hover:text-[#B91C1C] transition cursor-pointer"
              >
                清空全部
              </button>
            )
          )}

          <button
            type="button"
            onClick={onOpenImport}
            className="px-4 py-2 rounded-full bg-[#163A2E] hover:bg-[#1F4D3D] text-white font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            导入新合同
          </button>
        </div>
      </div>

      {writeError && <p role="alert" className="text-sm text-[#991B1B]">{writeError}</p>}
      {exportError && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          {exportError}
        </div>
      )}

      {/* Empty State vs Saved Contract List */}
      {records.length === 0 ? (
        <section className="editorial-sheet rounded-2xl px-6 py-16 text-center space-y-4">
          <FolderOpen className="w-8 h-8 text-[#A8A29E] mx-auto stroke-[1.5]" />
          <div className="space-y-1.5">
            <h2 className="font-editorial text-lg font-semibold text-[#1C1917]">
              合同夹里还是空的
            </h2>
            <p className="text-xs sm:text-[13px] text-[#78716C] max-w-md mx-auto leading-relaxed">
              上传你的租房、入职或实习合同完成审阅后，结果会自动保存在这里，方便随时复看、对比或导出 Word。
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={onOpenImport}
              className="px-5 py-2.5 rounded-full bg-[#163A2E] hover:bg-[#1F4D3D] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              上传第一份合同
            </button>
            <button
              type="button"
              onClick={onOpenSample}
              className="text-xs font-medium text-[#163A2E] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              先看看示范合同
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      ) : (
        <section
          aria-label="已保存的合同列表"
          className="editorial-sheet rounded-2xl px-6 sm:px-9 py-2 divide-y divide-[#EFEAE0]"
        >
          {records.map((record) => {
            const { result } = record;
            const roleLabel = ROLE_LABELS[result.effective_role] || "自动识别";
            const facts = (result.key_facts ?? []).slice(0, 3);
            const isExporting = exportingId === record.id;

            return (
              <article
                key={record.id}
                className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <button
                      type="button"
                      onClick={() => onOpenRecord(record)}
                      className="font-editorial text-[17px] font-bold text-[#1C1917] hover:text-[#163A2E] text-left transition cursor-pointer"
                    >
                      {result.contract_title}
                    </button>
                    <span className="text-[11px] text-[#8C857B]">
                      {roleLabel} · {result.clauses.length} 条条款 · {formatSavedTime(record.saved_at)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {result.summary.high_count > 0 && (
                      <span className="text-[#B91C1C] font-medium">
                        高危 {result.summary.high_count}
                      </span>
                    )}
                    {result.summary.medium_count > 0 && (
                      <span className="text-[#B45309] font-medium">
                        留意 {result.summary.medium_count}
                      </span>
                    )}
                    {result.summary.high_count === 0 && result.summary.medium_count === 0 && (
                      <span className="text-[#163A2E] font-medium">未检出明显风险</span>
                    )}
                    {facts.length > 0 && (
                      <span className="text-[#78716C]">
                        · {facts.map((f) => `${f.label} ${f.value}`).join(" / ")}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-4 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenRecord(record)}
                    className="text-[#163A2E] font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    打开审阅
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(exportingId)}
                    onClick={() => void handleExportWord(record)}
                    className="text-[#57534E] hover:text-[#1C1917] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {isExporting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    导出 Word
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${result.contract_title}`}
                    onClick={() => changeRecords(() => onDeleteRecord(record.id))}
                    className="text-[#A8A29E] hover:text-[#B91C1C] transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </main>
  );
}
