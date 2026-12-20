import { AlertTriangle, GitCompareArrows, Info, Loader2, Scale, ShieldAlert, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { parseDocument, runDiff } from "../lib/api";
import type { ContractCategory, DiffResult, DiffSample, UserRole } from "../types/api";

interface DiffViewProps {
  diffSample: DiffSample | null;
  demoMode: boolean;
}

const ROLE_OPTIONS: Array<{ id: UserRole; label: string }> = [
  { id: "auto", label: "自动识别" },
  { id: "tenant", label: "租客" },
  { id: "employee", label: "正式入职" },
  { id: "intern", label: "在校实习" },
  { id: "consumer", label: "消费/培训" },
];

export function DiffView({ diffSample, demoMode }: DiffViewProps) {
  const [oldText, setOldText] = useState(diffSample?.old_text || "");
  const [newText, setNewText] = useState(diffSample?.new_text || "");
  const [selectedRole, setSelectedRole] = useState<UserRole>("auto");
  const [result, setResult] = useState<DiffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [parsing, setParsing] = useState<{ old: boolean; new: boolean }>({
    old: false,
    new: false,
  });
  const [error, setError] = useState<string | null>(null);
  const oldFileRef = useRef<HTMLInputElement | null>(null);
  const newFileRef = useRef<HTMLInputElement | null>(null);

  const request = useRef<AbortController | null>(null);
  const parseControllers = useRef<{ old: AbortController | null; new: AbortController | null }>({
    old: null,
    new: null,
  });
  const parseSeq = useRef({ old: 0, new: 0 });
  const userTouchedRef = useRef(false);
  const isParsing = parsing.old || parsing.new;

  const invalidate = () => {
    request.current?.abort();
    setLoading(false);
    setResult(null);
    setError(null);
  };
  const editText = (side: "old" | "new", value: string) => {
    userTouchedRef.current = true;
    parseSeq.current[side]++;
    parseControllers.current[side]?.abort();
    parseControllers.current[side] = null;
    setParsing((prev) => (prev[side] ? { ...prev, [side]: false } : prev));
    invalidate();
    (side === "old" ? setOldText : setNewText)(value);
  };
  useEffect(() => () => {
    request.current?.abort();
    parseControllers.current.old?.abort();
    parseControllers.current.new?.abort();
    parseSeq.current.old++;
    parseSeq.current.new++;
  }, []);

  const executeDiff = async (o: string, n: string, roleOverride?: UserRole) => {
    invalidate();
    if (!o.trim() || !n.trim()) {
      setError("请同时提供旧版和新版两份合同文本。");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const isPresetUnchanged = Boolean(
      diffSample && o === diffSample.old_text && n === diffSample.new_text,
    );
    const effectiveRole = roleOverride ?? selectedRole;
    const reqCategory: ContractCategory = isPresetUnchanged
      ? diffSample?.category || "auto"
      : "auto";
    const reqRole: UserRole =
      effectiveRole !== "auto"
        ? effectiveRole
        : isPresetUnchanged
          ? diffSample?.role || "auto"
          : "auto";
    try {
      const res = await runDiff({
        old_text: o,
        new_text: n,
        contract_type: reqCategory,
        user_role: reqRole,
        demo_mode: demoMode,
      }, controller.signal);
      if (!controller.signal.aborted) setResult(res);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "合同对比失败，请稍后重试。");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (diffSample && !result && !userTouchedRef.current) {
      setOldText(diffSample.old_text);
      setNewText(diffSample.new_text);
      void executeDiff(diffSample.old_text, diffSample.new_text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diffSample]);

  const handleFileUpload = async (file: File, target: "old" | "new") => {
    userTouchedRef.current = true;
    const seq = ++parseSeq.current[target];
    parseControllers.current[target]?.abort();
    const controller = new AbortController();
    parseControllers.current[target] = controller;
    invalidate();
    setParsing((prev) => ({ ...prev, [target]: true }));
    try {
      const parsed = await parseDocument(file, controller.signal);
      if (seq !== parseSeq.current[target] || controller.signal.aborted) return;
      if (target === "old") setOldText(parsed.text);
      else setNewText(parsed.text);
    } catch (err) {
      if (seq === parseSeq.current[target] && !controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "解析文件失败。");
      }
    } finally {
      if (seq === parseSeq.current[target]) {
        parseControllers.current[target] = null;
        setParsing((prev) => ({ ...prev, [target]: false }));
      }
    }
  };

  return (
    <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-6xl w-full mx-auto space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b border-[#E6E0D3]">
        <div>
          <h1 className="font-editorial text-xl font-bold text-[#163A2E] flex items-center gap-2">
            <GitCompareArrows className="w-5 h-5" />
            版本抓鬼 · 合同暗改对比
          </h1>
          <p className="text-xs text-[#57534E] mt-1">
            自动忽略空格与标点变动，只把对方在新版合同里悄悄塞进去的实质风险条款抓出来。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 text-xs">
            {ROLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => { if (opt.id !== selectedRole) { invalidate(); setSelectedRole(opt.id); } }}
                className={`px-2.5 py-1.5 rounded-lg border transition cursor-pointer ${
                  selectedRole === opt.id
                    ? "bg-[#163A2E] text-white border-[#163A2E] font-medium"
                    : "bg-white text-[#57534E] border-[#E6E0D3] hover:border-[#163A2E]/40"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              userTouchedRef.current = true;
              void executeDiff(oldText, newText);
            }}
            disabled={loading || isParsing}
            className="px-4 py-2 rounded-lg bg-[#163A2E] hover:bg-[#1F4D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {loading || isParsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitCompareArrows className="w-3.5 h-3.5" />}
            {isParsing ? "正在解析文件..." : loading ? "正在比对..." : "开始抓鬼对比"}
          </button>
        </div>
      </header>

      {/* Dual Text Input Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="editorial-sheet rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1C1917]">旧版 / 之前谈好的初版合同</span>
            <input
              ref={oldFileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.html,.htm,.rtf,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f, "old");
                e.target.value = "";
              }}
            />
            <button
              type="button"
              aria-busy={parsing.old}
              onClick={() => oldFileRef.current?.click()}
              className="inline-flex items-center gap-1 text-[#163A2E] hover:underline cursor-pointer"
            >
              {parsing.old ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" /> 正在解析...
                </>
              ) : (
                <>
                  <Upload className="w-3 h-3" /> 导入文件
                </>
              )}
            </button>
          </div>
          <textarea
            rows={6}
            value={oldText}
            onChange={(e) => editText("old", e.target.value)}
            placeholder="粘贴初版合同条款..."
            className="w-full rounded-xl border border-[#E6E0D3] bg-[#FBF9F5] p-3 text-xs leading-relaxed text-[#1C1917] focus:outline-none focus:border-[#163A2E]"
          />
        </div>

        <div className="editorial-sheet rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1C1917]">新版 / 对方改完发来的终版合同</span>
            <input
              ref={newFileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.html,.htm,.rtf,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f, "new");
                e.target.value = "";
              }}
            />
            <button
              type="button"
              aria-busy={parsing.new}
              onClick={() => newFileRef.current?.click()}
              className="inline-flex items-center gap-1 text-[#163A2E] hover:underline cursor-pointer"
            >
              {parsing.new ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" /> 正在解析...
                </>
              ) : (
                <>
                  <Upload className="w-3 h-3" /> 导入文件
                </>
              )}
            </button>
          </div>
          <textarea
            rows={6}
            value={newText}
            onChange={(e) => editText("new", e.target.value)}
            placeholder="粘贴对方修改后的合同条款..."
            className="w-full rounded-xl border border-[#E6E0D3] bg-[#FBF9F5] p-3 text-xs leading-relaxed text-[#1C1917] focus:outline-none focus:border-[#163A2E]"
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {result.role_notice && (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs leading-relaxed text-[#92400E] flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
              <span>{result.role_notice}</span>
            </div>
          )}

          <div className="rounded-xl border border-[#E6E0D3] bg-[#FBF9F5] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#1C1917]">{result.overall_alert}</span>
            <span className="text-[#78716C] font-mono">
              实质改动 {result.substantive_change_count} 处 · 自动忽略排版噪声 {result.ignored_noise_count} 处
            </span>
          </div>

          {result.changes.map((chg) => (
            <article
              key={chg.diff_id}
              className="editorial-sheet rounded-2xl p-5 space-y-3 border-l-[3px]"
              style={{
                borderLeftColor:
                  chg.risk_level === "high"
                    ? "var(--risk-high)"
                    : chg.risk_level === "medium"
                      ? "var(--risk-med)"
                      : "var(--risk-safe)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-[#F6F3EC] text-[#57534E]">
                    {chg.diff_id}
                  </span>
                  <h2 className="font-semibold text-sm text-[#1C1917]">{chg.clause_title}</h2>
                </div>
                {chg.risk_level === "high" ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-[#B91C1C] text-white">
                    <ShieldAlert className="w-3.5 h-3.5" /> 高危暗改
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-[#B45309] text-white">
                    <AlertTriangle className="w-3.5 h-3.5" /> 实质变动
                  </span>
                )}
              </div>

              {/* Inline Diff Highlight */}
              <div className="rounded-xl bg-[#FBF9F5] border border-[#EAE4D8] p-3.5 text-[13px] leading-[1.8] whitespace-pre-line">
                {chg.tokens.map((tok, i) => {
                  if (tok.op === "delete") {
                    return (
                      <del
                        key={i}
                        className="bg-[#FEE2E2] text-[#991B1B] px-0.5 rounded-xs line-through"
                      >
                        {tok.text}
                      </del>
                    );
                  }
                  if (tok.op === "insert") {
                    return (
                      <ins
                        key={i}
                        className="bg-[#DCFCE7] text-[#14532D] px-0.5 rounded-xs no-underline font-medium"
                      >
                        {tok.text}
                      </ins>
                    );
                  }
                  return <span key={i}>{tok.text}</span>;
                })}
              </div>

              <p className="text-xs leading-relaxed text-[#292524]">{chg.risk_summary}</p>

              {chg.citations.length > 0 && (
                <div className="rounded-xl bg-[#F5F1E7] border border-[#DFD8C8] p-3 space-y-1.5">
                  <div className="text-xs font-semibold text-[#163A2E] flex items-center gap-1">
                    <Scale className="w-3.5 h-3.5" />
                    官方现行法规依据
                  </div>
                  {chg.citations.map((c) => (
                    <div key={c.law_id} className="text-xs text-[#44403C]">
                      <span className="font-semibold text-[#163A2E]">
                        {c.law_name} {c.article}（{c.effective_date}施行）：
                      </span>
                      {c.official_text}
                    </div>
                  ))}
                </div>
              )}

              <div className="text-xs text-[#57534E] bg-[#FBF9F5] rounded-lg px-3 py-2 border border-[#EFEAE0]">
                <span className="font-semibold text-[#163A2E]">沟通建议：</span>
                {chg.negotiation_tip}
              </div>
            </article>
          ))}

          <p className="text-[11px] leading-relaxed text-[#78716C] pt-1">{result.disclaimer}</p>
        </div>
      )}
    </main>
  );
}
