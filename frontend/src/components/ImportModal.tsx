import {
  Camera,
  FileText,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { parseContractImages, parseDocument } from "../lib/api";
import { compressContractPhoto } from "../lib/image-compress";
import type { ContractCategory, UserRole } from "../types/api";

interface ImportModalProps {
  open: boolean;
  demoMode?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    text: string;
    user_role: UserRole;
    contract_type: ContractCategory;
  }) => void;
}

const ROLE_OPTIONS: Array<{ id: UserRole; label: string; hint: string }> = [
  { id: "auto", label: "自动识别", hint: "按内容判断" },
  { id: "tenant", label: "租客", hint: "租房/合租" },
  { id: "employee", label: "正式入职", hint: "劳动/竞业" },
  { id: "intern", label: "在校实习", hint: "隔离正式劳动法" },
  { id: "consumer", label: "消费/培训", hint: "办卡/培训贷" },
];

const MAX_PHOTOS = 6;
const ACCEPTED_DOCS = ".pdf,.docx,.txt,.md,.html,.htm,.rtf,.csv";

export function ImportModal({
  open,
  demoMode = true,
  onClose,
  onSubmit,
}: ImportModalProps) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [role, setRole] = useState<UserRole>("auto");
  const [category, setCategory] = useState<ContractCategory>("auto");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedHint, setParsedHint] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  // Single-entry photo source chooser (Camera / Album) + thumbnails
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [ocrRunning, setOcrRunning] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);
  const parseAbortRef = useRef<AbortController | null>(null);
  const parseSeqRef = useRef<number>(0);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const ocrSeqRef = useRef<number>(0);
  const photoSeqRef = useRef<number>(0);

  const cancelPendingRequests = () => {
    parseSeqRef.current += 1;
    parseAbortRef.current?.abort();
    parseAbortRef.current = null;
    ocrSeqRef.current += 1;
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    photoSeqRef.current += 1;
    setParsing(false);
    setOcrRunning(false);
  };

  useEffect(() => {
    cancelPendingRequests();
    if (open) {
      setTitle("");
      setText("");
      setRole("auto");
      setCategory("auto");
      setParseError(null);
      setParsedHint(null);
      setPhotoMenuOpen(false);
      setPhotos([]);
      setDragging(false);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      parseSeqRef.current += 1;
      parseAbortRef.current?.abort();
      parseAbortRef.current = null;
      ocrSeqRef.current += 1;
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
      photoSeqRef.current += 1;
    };
  }, []);

  if (!open) return null;

  const handleFile = async (file: File) => {
    // If user drags or selects an image via file box, route smoothly to photo list
    if (file.type.startsWith("image/")) {
      await handlePhotoFiles([file]);
      return;
    }
    parseAbortRef.current?.abort();
    const controller = new AbortController();
    parseAbortRef.current = controller;
    const reqSeq = ++parseSeqRef.current;

    setParsing(true);
    setParseError(null);
    setParsedHint(null);
    try {
      const res = await parseDocument(file, controller.signal);
      if (parseSeqRef.current !== reqSeq || controller.signal.aborted) return;
      setTitle(file.name.replace(/\.(pdf|docx|txt|md|html|htm|rtf|csv)$/i, ""));
      setText(res.text);
      setCategory(res.inferred_category);
      if (res.intern_auto_detected) {
        setRole("intern");
        setParsedHint(
          `已解析 ${res.clause_count} 条条款，并自动识别为「在校生实习协议」（已自动开启实习法律边界保护）。`,
        );
      } else {
        setParsedHint(
          `已从 ${res.filename} 内存中提取 ${res.char_count} 字，共切分 ${res.clause_count} 条条款。`,
        );
      }
    } catch (err) {
      if (parseSeqRef.current !== reqSeq || controller.signal.aborted) return;
      setParseError(
        err instanceof Error ? err.message : "解析文件失败，请尝试直接复制粘贴文本。",
      );
    } finally {
      if (parseSeqRef.current === reqSeq) {
        parseAbortRef.current = null;
        setParsing(false);
      }
    }
  };

  const handlePhotoFiles = async (fileList: File[] | FileList) => {
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (incoming.length === 0) return;
    setPhotoMenuOpen(false);
    setParseError(null);
    const remaining = MAX_PHOTOS - photos.length;
    if (remaining <= 0) {
      setParseError(`最多支持同时添加 ${MAX_PHOTOS} 页合同照片。`);
      return;
    }
    const reqSeq = ++photoSeqRef.current;
    try {
      const compressed = await Promise.all(
        incoming.slice(0, remaining).map((f) => compressContractPhoto(f)),
      );
      if (photoSeqRef.current !== reqSeq) return;
      setPhotos((prev) => [...prev, ...compressed].slice(0, MAX_PHOTOS));
    } catch (err) {
      if (photoSeqRef.current !== reqSeq) return;
      setParseError(err instanceof Error ? err.message : "处理照片失败，请重试。");
    }
  };

  const handleRunPhotoOcr = async () => {
    if (photos.length === 0 || ocrRunning) return;
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    const reqSeq = ++ocrSeqRef.current;

    setOcrRunning(true);
    setParseError(null);
    setParsedHint(null);
    try {
      const res = await parseContractImages(photos, demoMode, controller.signal);
      if (ocrSeqRef.current !== reqSeq || controller.signal.aborted) return;
      setTitle(title.trim() || res.filename);
      setText(res.text);
      setCategory(res.inferred_category);
      if (res.intern_auto_detected) {
        setRole("intern");
        setParsedHint(
          `已识别 ${photos.length} 页合同照片（共 ${res.clause_count} 条条款），并自动开启在校生实习边界保护。`,
        );
      } else {
        setParsedHint(
          `已从 ${photos.length} 页合同照片中提取 ${res.char_count} 字，可核对文字后点击开始审阅。`,
        );
      }
    } catch (err) {
      if (ocrSeqRef.current !== reqSeq || controller.signal.aborted) return;
      setParseError(
        err instanceof Error ? err.message : "识别合同照片失败，请重试或粘贴文本。",
      );
    } finally {
      if (ocrSeqRef.current === reqSeq) {
        ocrAbortRef.current = null;
        setOcrRunning(false);
      }
    }
  };

  const handleSubmit = () => {
    if (!text.trim()) {
      setParseError("请先上传合同文件、识别照片文字，或在下方直接粘贴合同正文。");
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
        className="w-full max-w-2xl rounded-2xl border p-5 sm:p-7 shadow-2xl max-h-[90vh] overflow-y-auto"
        style={{
          backgroundColor: "var(--paper-sheet)",
          borderColor: "var(--paper-border-strong)",
        }}
      >
        <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-[#E6E0D3]">
          <div>
            <h2 className="font-editorial text-xl font-bold text-[#163A2E]">
              导入你的待签合同
            </h2>
            <p className="text-xs text-[#57534E] mt-1 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#163A2E]" />
              仅在内存中即时解析，绝不保存到硬盘或用于模型训练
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

        {/* Hidden Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          accept={`${ACCEPTED_DOCS},image/*`}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
            e.target.value = "";
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void handlePhotoFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={albumInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void handlePhotoFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {/* Dual Clean Import Channels: Multi-Format File + Single-Entry Photo/Album */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            className={`rounded-xl border border-dashed px-4 py-4 text-left transition cursor-pointer flex items-start gap-3 ${
              dragging
                ? "border-[#163A2E] bg-[#ECFDF5]"
                : "border-[#C7BFA9] bg-[#FBF9F5] hover:bg-[#F6F3EC]"
            }`}
          >
            <Upload className="w-4 h-4 text-[#163A2E] mt-0.5 shrink-0" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-[#1C1917]">
                {parsing ? "正在内存中解析文档..." : "上传 / 拖入合同文件"}
              </div>
              <div className="text-[11px] text-[#78716C]">
                支持 PDF · Word(.docx) · TXT · MD · HTML · RTF（≤5MB）
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setPhotoMenuOpen((v) => !v)}
            className={`rounded-xl border border-dashed px-4 py-4 text-left transition cursor-pointer flex items-start gap-3 ${
              photoMenuOpen || photos.length > 0
                ? "border-[#163A2E] bg-[#F5F1E7]"
                : "border-[#C7BFA9] bg-[#FBF9F5] hover:bg-[#F6F3EC]"
            }`}
          >
            <Camera className="w-4 h-4 text-[#163A2E] mt-0.5 shrink-0" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-[#1C1917]">
                拍照 / 相册拍纸质合同
              </div>
              <div className="text-[11px] text-[#78716C]">
                纸质租房或 Offer 合同直接拍照 / 选图（最多 {MAX_PHOTOS} 页）
              </div>
            </div>
          </button>
        </div>

        {/* Single-Entry Camera / Album Inline Action Sheet */}
        {photoMenuOpen && (
          <div className="mt-2.5 rounded-xl border border-[#DFD8C8] bg-[#FBF9F5] p-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#57534E]">选择合同照片来源：</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="px-3.5 py-1.5 rounded-full bg-[#163A2E] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1F4D3D] cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                现场拍照
              </button>
              <button
                type="button"
                onClick={() => albumInputRef.current?.click()}
                className="px-3.5 py-1.5 rounded-full border border-[#DCD5C6] bg-white text-[#1C1917] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#F6F3EC] cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#163A2E]" />
                从相册选择
              </button>
            </div>
          </div>
        )}

        {/* Selected Contract Photos Strip + OCR Trigger */}
        {photos.length > 0 && (
          <div className="mt-3 rounded-xl border border-[#E6E0D3] bg-[#FBF9F5] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#1C1917]">
                已添加 {photos.length}/{MAX_PHOTOS} 页合同照片
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPhotoMenuOpen(true)}
                  className="text-xs text-[#163A2E] hover:underline cursor-pointer"
                >
                  + 继续添页
                </button>
                <button
                  type="button"
                  disabled={ocrRunning}
                  onClick={() => void handleRunPhotoOcr()}
                  className="px-3 py-1.5 rounded-full bg-[#163A2E] text-white text-xs font-medium inline-flex items-center gap-1 hover:bg-[#1F4D3D] disabled:opacity-60 cursor-pointer"
                >
                  {ocrRunning && <Loader2 className="w-3 h-3 animate-spin" />}
                  {ocrRunning ? "正在识字..." : "识别照片文字"}
                </button>
              </div>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {photos.map((src, idx) => (
                <div
                  key={idx}
                  className="relative w-16 h-20 rounded-lg overflow-hidden border border-[#DCD5C6] shrink-0 bg-white"
                >
                  <img
                    src={src}
                    alt={`合同第 ${idx + 1} 页`}
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`移除第 ${idx + 1} 页照片`}
                    onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 p-0.5 rounded bg-black/60 text-white hover:bg-black/80 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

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
            你的签约身份（选对身份，法律边界更精准）：
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ROLE_OPTIONS.map((opt) => {
              const active = role === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRole(opt.id)}
                  className={`px-3 py-1.5 rounded-full text-xs border transition cursor-pointer ${
                    active
                      ? "bg-[#163A2E] text-white border-[#163A2E] font-medium"
                      : "bg-white text-[#44403C] border-[#E6E0D3] hover:border-[#163A2E]/40"
                  }`}
                >
                  {opt.label}
                  <span
                    className={`ml-1 text-[10px] ${
                      active ? "text-emerald-200" : "text-[#78716C]"
                    }`}
                  >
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
            className="w-full rounded-xl border border-[#E6E0D3] bg-[#FBF9F5] px-3.5 py-2 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#163A2E]"
          />
          <textarea
            rows={6}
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
              className="px-4 py-2 rounded-full text-xs font-medium text-[#57534E] hover:bg-[#F6F3EC] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="px-5 py-2 rounded-full text-xs font-semibold bg-[#163A2E] text-white hover:bg-[#1F4D3D] transition cursor-pointer"
            >
              开始审阅
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
