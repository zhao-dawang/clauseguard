import { isPages } from "./pages";
import laws from "../../../backend/data/laws.json";
import type {
  ClauseItem,
  ContractCategory,
  DiffResult,
  EvalRunResult,
  FollowUpResponse,
  HealthInfo,
  LawEntry,
  ParseResponse,
  ReviewResult,
  RiskItem,
  SamplesPayload,
  UserRole,
} from "../types/api";

async function extractErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const json = await res.json();
    if (typeof json?.detail === "string" && json.detail.trim()) return json.detail;
    if (typeof json?.message === "string" && json.message.trim()) return json.message;
  } catch {
    // ignore non-json error bodies
  }
  return fallback;
}

export async function fetchHealth(): Promise<HealthInfo> {
  if (isPages) return { status: "ok", mode: "demo_only", laws_count: laws.length, retrieval_engine: "local" };
  const res = await fetch("/api/health");
  if (!res.ok) throw new Error("无法连接审阅服务，请确认后端已启动。");
  return res.json();
}

export async function fetchSamples(): Promise<SamplesPayload> {
  const res = await fetch(isPages ? import.meta.env.BASE_URL + "samples.json" : "/api/samples");
  if (!res.ok) throw new Error("加载预置样例失败。");
  return res.json();
}

export async function fetchLaws(
  params?: {
    category?: string;
    q?: string;
  },
  signal?: AbortSignal,
): Promise<{ total: number; laws: LawEntry[] }> {
  if (isPages) {
    const category = params?.category;
    const term = params?.q?.trim().toLowerCase();
    const matches = laws.filter((law) => {
      if (category && category !== "all" && !law.categories.includes(category)) return false;
      return !term || [law.law_id, law.law_name, law.article, law.official_text,
        law.plain_summary, law.scope_note, ...law.risk_patterns].join(" ").toLowerCase().includes(term);
    });
    return { total: matches.length, laws: matches as LawEntry[] };
  }
  const search = new URLSearchParams();
  if (params?.category && params.category !== "all") search.set("category", params.category);
  if (params?.q?.trim()) search.set("q", params.q.trim());
  const qs = search.toString();
  const res = await fetch(`/api/laws${qs ? `?${qs}` : ""}`, { signal });
  if (!res.ok) throw new Error("加载现行官方成文法库失败。");
  return res.json();
}

export async function parseDocument(file: File, signal?: AbortSignal): Promise<ParseResponse> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/parse", { method: "POST", body: fd, signal });
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res, "解析合同文件失败，请检查格式后重试。"));
  }
  return res.json();
}

export async function parseContractImages(
  images: string[],
  demoMode: boolean,
  signal?: AbortSignal,
): Promise<ParseResponse> {
  const res = await fetch("/api/parse-images", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ images, demo_mode: demoMode }),
  });
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res, "识别合同照片文字失败，请稍后重试或粘贴文本。"));
  }
  return res.json();
}

export interface StreamReviewParams {
  text: string;
  title?: string;
  contract_type?: ContractCategory;
  user_role?: UserRole;
  demo_mode?: boolean;
}

export async function streamReview(
  params: StreamReviewParams,
  options?: {
    signal?: AbortSignal;
    onStage?: (stage: string, message: string) => void;
  },
): Promise<ReviewResult> {
  const res = await fetch("/api/review/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: options?.signal,
  });

  if (!res.ok) {
    throw new Error(await extractErrorDetail(res, "合同审阅请求失败，可一键切换离线演示模式体验。"));
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("浏览器不支持流式读取响应。");
  }

  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finalResult: ReviewResult | null = null;
  let streamError: string | null = null;

  const processBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const payload = JSON.parse(dataLines.join("\n"));
    if (eventName === "stage") {
      options?.onStage?.(payload.stage, payload.message);
    } else if (eventName === "result") {
      finalResult = payload as ReviewResult;
    } else if (eventName === "error") {
      streamError = payload.message || "审阅过程发生异常。";
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      if (part.trim()) processBlock(part);
    }
  }
  if (buffer.trim()) {
    processBlock(buffer);
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finalResult) {
    throw new Error("审阅提前中断，未收到完整结果，请重试。");
  }
  return finalResult;
}

export async function runDiff(params: {
  old_text: string;
  new_text: string;
  contract_type?: ContractCategory;
  user_role?: UserRole;
  demo_mode?: boolean;
}, signal?: AbortSignal): Promise<DiffResult> {
  const res = await fetch("/api/diff", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res, "合同对比失败，请稍后重试。"));
  }
  return res.json();
}

export async function askFollowUp(
  params: {
    question: string;
    clauses: ClauseItem[];
    risks: RiskItem[];
    user_role: UserRole;
    contract_type: ContractCategory;
    demo_mode: boolean;
  },
  signal?: AbortSignal,
): Promise<FollowUpResponse> {
  const res = await fetch("/api/followup", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res, "追问请求失败，请稍后重试。"));
  }
  return res.json();
}

export async function runLocalEval(): Promise<EvalRunResult> {
  const res = await fetch("/api/eval/run", { method: "POST" });
  if (!res.ok) throw new Error("运行评测实验台失败。");
  return res.json();
}

export async function exportAnnotatedDocx(result: ReviewResult): Promise<Blob> {
  const res = await fetch("/api/export/docx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ result }),
  });
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res, "导出 Word 批注文档失败，请稍后重试。"));
  }
  return res.blob();
}
