import { exportAnnotatedDocx } from "./api";
import type { ReviewResult } from "../types/api";

export function buildMarkdownReport(contractTitle: string, result: ReviewResult): string {
  const lines: string[] = [
    `# ${contractTitle} — 明签（ClauseGuard）避坑审阅报告`,
    "",
    `- **风险结论**：${result.summary.headline}`,
    `- **统计概览**：高危 ${result.summary.high_count} 条 · 注意 ${result.summary.medium_count} 条 · 正常 ${result.summary.safe_count} 条 · 已核验官方现行法条 ${result.summary.verified_citation_count} 处`,
    `- **检索引擎**：${result.stats.retrieval_engine}`,
    "",
  ];

  if (result.key_facts && result.key_facts.length > 0) {
    lines.push("## 核心要素速览", "");
    for (const fact of result.key_facts) {
      lines.push(`- **${fact.label}**：${fact.value}`);
    }
    lines.push("");
  }

  if (result.role_notice) {
    lines.push(`> ${result.role_notice}`, "");
  }

  lines.push("## 逐条风险解析与官方现行依据", "");

  if (result.risks.length === 0) {
    lines.push("暂未检出明显高危或霸王条款，建议仍仔细核对金额、日期与签章信息。", "");
  } else {
    for (const risk of result.risks) {
      const clause = result.clauses.find((c) => c.clause_id === risk.clause_id);
      const badge = risk.risk_level === "high" ? "🔴 高危" : "🟡 注意";
      lines.push(`### ${badge} ${risk.title}（${clause ? clause.title : risk.clause_id}）`, "");
      if (clause) {
        lines.push(`**合同原文**：> ${clause.text.replace(/\n/g, " ")}`, "");
      }
      lines.push(`**为什么是坑**：${risk.plain_explanation}`, "");
      if (risk.citations.length > 0) {
        lines.push("**官方现行法规依据（100% 核验原文）**：");
        for (const cit of risk.citations) {
          lines.push(
            `- **${cit.law_name}${cit.article}**（${cit.effective_date} 施行 · ${cit.status}）：${cit.official_text}`,
          );
        }
        lines.push("");
      } else if (risk.citation_notice) {
        lines.push(`> ${risk.citation_notice}`, "");
      }
      lines.push(`**修改建议**：${risk.suggested_revision}`, "");
      lines.push(`**可直接发给对方的谈判话术**：`, `> ${risk.negotiation_script}`, "");
      if (risk.fallback_strategy?.trim()) {
        lines.push(`**底线折中方案**：${risk.fallback_strategy.trim()}`, "");
      }
      lines.push("---", "");
    }
  }

  lines.push("## 法律边界与免费维权热线", "", result.disclaimer, "");
  return lines.join("\n");
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadMarkdownReport(contractTitle: string, result: ReviewResult): void {
  const md = buildMarkdownReport(contractTitle, result);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const safeName = contractTitle.replace(/[\\/:*?"<>|]/g, "_").slice(0, 40) || "合同审阅报告";
  triggerBlobDownload(blob, `${safeName}_明签避坑报告.md`);
}

export async function downloadDocxReport(contractTitle: string, result: ReviewResult): Promise<void> {
  const blob = await exportAnnotatedDocx(result);
  const safeName = contractTitle.replace(/[\\/:*?"<>|]/g, "_").slice(0, 40) || "合同审阅报告";
  triggerBlobDownload(blob, `${safeName}_明签批注版.docx`);
}
