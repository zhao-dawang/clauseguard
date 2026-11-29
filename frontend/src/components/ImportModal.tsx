import { FileText, ShieldCheck, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { parseDocument } from "../lib/api";
import type { ContractCategory, UserRole } from "../types/api";

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    text: string;
    user_role: UserRole;
    contract_type: ContractCategory;
  }) => void;
}

const ROLE_OPTIONS: Array<{ id: UserRole; label: string; hint: string }> = [
  { id: "auto", label: "自动识别", hint: "按合同内容判断" },
  { id: "tenant", label: "租客", hint: "租房/合租" },
  { id: "employee", label: "正式入职", hint: "劳动/竞业合同" },
  { id: "intern", label: "在校实习", hint: "自动隔离正式劳动法" },
  { id: "consumer", label: "消费/培训", hint: "办卡/培训贷/外包" },
];

export function ImportModal({ open, onClose, onSubmit }: ImportModalProps) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [role, setRole] = useState<UserRole>("auto");
  const [category, setCategory] = useState<ContractCategory>("auto");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedHint, setParsedHint] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reset transient import form state whenever modal is freshly opened
  useEffect(() => {
    if (open) {
      setTitle("");
      setText("");
      setRole("auto");
      setCategory("auto");
      setParseError(null);
      setParsedHint(null);
    }
  }, [open]);

  if (!open) return null;

  const handleFile = async (file: File) => {
    setParsing(true);
    setParseError(null);
    setParsedHint(null);
    try {
      const res = await parseDocument(file);
      setTitle(file.name.replace(/\.(pdf|docx|txt|md)$/i, ""));
      setText(res.text);
      setCategory(res.inferred_category);
      if (res.intern_auto_detected) {
        setRole("intern");
        setParsedHint(
          `已解析 ${res.clause_count} 条条款，并自动识别为「在校生实习协议」（已自动开启实习法律边界保护）。`,
        );
      } else {
        setParsedHint(`已从 ${res.filename} 内存中提取 ${res.char_count} 字，共切分 ${res.clause_count} 条条款。`);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "解析文件失败，请尝试直接复制粘贴文本。");
    } finally {
      setParsing(false);
    }
  };

  const handleSubmit = () => {
    if (!text.trim()) {
      setParseError("请先上传合同文件，或在下方粘贴合同正文。");
      return;
    }
    onSubmit({
      title: title.trim() || "我的待签合同",
      text: text.trim(),
      user_role: role,
      contract_type: category,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="导入合同审阅"
    >
      <div
        className="w-full max-w-2xl rounded-2xl border p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        style={{
          backgroundColor: "var(--paper-sheet)",
          borderColor: "var(--paper-border-strong)",
        }}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E6E0D3]">
          <div>
            <h2 className="font-editorial text-lg font-bold text-[#163A2E]">
              导入你的待签合同
            </h2>
            <p className="text-xs text-[#57534E] mt-0.5 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#163A2E]" />
              合同仅在内存中即时解析，绝不保存到硬盘或用于模型训练
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导入弹窗"
            className="p-1.5 rounded-lg text-[#78716C] hover:bg-[#F6F3EC] hover:text-[#1C1917] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Upload Dropzone */}
        <div className="mt-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={parsing}
            className="w-full rounded-xl border border-dashed border-[#C7BFA9] bg-[#FBF9F5] hover:bg-[#F6F3EC] px-4 py-4 flex flex-col sm:flex-row items-center justify-center gap-2.5 text-sm text-[#44403C] transition cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#163A2E]" />
            <span>
              {parsing
                ? "正在内存中解析文档..."
                : "点击上传 PDF / Word (.docx) / TXT 合同（≤ 5MB）"}
            </span>
          </button>
        </div>

        {parseError && (
          <div className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
            {parseError}
          </div>
        )}
        {parsedHint && (
          <div className="mt-3 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs text-[#166534]">
            {parsedHint}
          </div>
        )}

        {/* Role Selector */}
        <div className="mt-4">
          <div className="text-xs font-medium text-[#57534E] mb-2">
            你的签约身份（选对身份，法律适用更精准）：
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ROLE_OPTIONS.map((opt) => {
              const active = role === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRole(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs border transition cursor-pointer ${
                    active
                      ? "bg-[#163A2E] text-white border-[#163A2E] font-medium"
                      : "bg-white text-[#44403C] border-[#E6E0D3] hover:border-[#163A2E]/40"
                  }`}
                >
                  {opt.label}
                  <span className={`ml-1 text-[10px] ${active ? "text-emerald-200" : "text-[#78716C]"}`}>
                    · {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Title & Paste Text */}
        <div className="mt-4 space-y-2.5">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="合同名称（可选，如：某小区租房合同 / 某科技公司Offer）"
            className="w-full rounded-lg border border-[#E6E0D3] bg-[#FBF9F5] px-3 py-2 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#163A2E]"
          />
          <textarea
            rows={7}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCategory("auto");
              setParseError(null);
            }}
            placeholder="或直接粘贴合同全文 / 让你心里发毛的几条关键条款（支持最多 30,000 字）..."
            className="w-full rounded-xl border border-[#E6E0D3] bg-white px-3.5 py-2.5 text-sm leading-relaxed text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#163A2E]"
          />
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-xs text-[#78716C] flex items-center gap-1">
            <FileText className="w-3.5 h-3.5" />
            当前 {text.length} 字
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-[#57534E] hover:bg-[#F6F3EC] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#163A2E] text-white hover:bg-[#1F4D3D] transition cursor-pointer"
            >
              开始审阅
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
