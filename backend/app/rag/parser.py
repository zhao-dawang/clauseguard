from __future__ import annotations

import html
import io
import re
from pathlib import Path

import docx
from pypdf import PdfReader

from app.schemas import ClauseItem, ContractCategory, UserRole

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".html", ".htm", ".rtf", ".csv"}

CLAUSE_HEADER_RE = re.compile(
    r"^(?:"
    r"第[一二三四五六七八九十百零两0-9]{1,5}[条款]"
    r"|[一二三四五六七八九十]{1,3}[、\.．]"
    r"|[（(][一二三四五六七八九十0-9]{1,3}[）)]"
    r"|[0-9]{1,2}[\.、．](?!\d)"
    r")"
)


class DocumentParseError(Exception):
    """Base error for document parsing failures."""

    status_code: int = 422


class FileTooLargeError(DocumentParseError):
    status_code: int = 413


class UnsupportedFileTypeError(DocumentParseError):
    status_code: int = 415


class ScannedPDFError(DocumentParseError):
    status_code: int = 422


class TextTooLongError(DocumentParseError):
    status_code: int = 422


class EmptyContractError(DocumentParseError):
    status_code: int = 422


class CorruptedDocumentError(DocumentParseError):
    status_code: int = 422


_ILLEGAL_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0e-\x1f\x7f]")


def normalize_text(text: str) -> str:
    cleaned = (
        text.replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\x0b", "\n")
        .replace("\x0c", "\n")
        .replace("\ufeff", "")
    )
    cleaned = _ILLEGAL_XML_CTRL_RE.sub("", cleaned)
    lines = [re.sub(r"[ \t\u3000]+", " ", line).strip() for line in cleaned.split("\n")]
    out_lines: list[str] = []
    blank_run = 0
    for line in lines:
        if not line:
            blank_run += 1
            if blank_run <= 1 and out_lines:
                out_lines.append("")
        else:
            blank_run = 0
            out_lines.append(line)
    return "\n".join(out_lines).strip()


def extract_text_from_bytes(
    filename: str,
    data: bytes,
    max_bytes: int = 5 * 1024 * 1024,
    max_chars: int = 30_000,
) -> str:
    if len(data) > max_bytes:
        raise FileTooLargeError(
            f"文件大小超过限制（最大支持 {max_bytes // (1024 * 1024)} MB），请压缩后再上传或直接粘贴关键条款文字。"
        )
    if not data:
        raise EmptyContractError("上传的文件为空，请检查后重试。")

    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise UnsupportedFileTypeError(
            "暂支持 PDF（.pdf）、Word（.docx）、网页/富文本（.html / .rtf）、表格文本（.csv）与纯文本（.txt / .md）；合同照片请直接点击「拍照 / 相册」入口上传。"
        )

    if ext == ".pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            pages = [(page.extract_text() or "") for page in reader.pages]
        except Exception as exc:
            raise CorruptedDocumentError(
                "PDF 文件损坏或已加密，无法解析。请先解除密码或直接复制合同文字粘贴审阅。"
            ) from exc
        extracted = normalize_text("\n\n".join(pages))
        non_ws = re.sub(r"\s+", "", extracted)
        if len(non_ws) < 30:
            raise ScannedPDFError(
                "检测到这份 PDF 可能是纯图片扫描件（几乎无法提取可选中文字）。为保障审阅准确度，请先用手机/微信提取文字后直接粘贴到输入框审阅。"
            )
    elif ext == ".docx":
        try:
            doc = docx.Document(io.BytesIO(data))
            parts = [p.text for p in doc.paragraphs if p.text and p.text.strip()]
            for table in doc.tables:
                for row in table.rows:
                    row_cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if row_cells:
                        parts.append(" | ".join(row_cells))
            extracted = normalize_text("\n".join(parts))
        except Exception as exc:
            raise CorruptedDocumentError(
                "Word（.docx）文件格式损坏或非标准 .docx 文档（若是旧版 .doc 请另存为 .docx 或直接复制正文粘贴）。"
            ) from exc
    else:
        decoded: str | None = None
        for encoding in ("utf-8-sig", "utf-8", "gb18030"):
            try:
                decoded = data.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        if decoded is None:
            raise CorruptedDocumentError("文本文件编码无法识别，请另存为 UTF-8 格式或直接复制粘贴正文。")
        if ext in (".html", ".htm"):
            no_script = re.sub(r"<(script|style)[^>]*>[\s\S]*?</\1>", " ", decoded, flags=re.I)
            block_breaks = re.sub(r"</?(?:p|div|br|li|tr|h[1-6])[^>]*>", "\n", no_script, flags=re.I)
            stripped = html.unescape(re.sub(r"<[^>]+>", " ", block_breaks))
            extracted = normalize_text(stripped)
        elif ext == ".rtf":
            # Strip RTF control groups/words while preserving readable text and \par line breaks
            rtf_text = re.sub(r"\\par[d]?\b", "\n", decoded)
            rtf_text = re.sub(r"\\'[0-9a-fA-F]{2}", "", rtf_text)
            rtf_text = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", rtf_text)
            rtf_text = rtf_text.replace("{", "").replace("}", "")
            extracted = normalize_text(rtf_text)
        else:
            extracted = normalize_text(decoded)

    if not extracted:
        raise EmptyContractError("未能从文件中提取到有效合同正文，请检查文件内容或直接粘贴文本。")
    if len(extracted) > max_chars:
        raise TextTooLongError(
            f"合同正文共 {len(extracted)} 字，超过单次最大限制（{max_chars} 字）。请拆分为核心章节后分批审阅。"
        )
    return extracted


def _extract_clause_title(block_text: str, index: int) -> str:
    first_line = block_text.split("\n", 1)[0].strip()
    if len(first_line) <= 28:
        return first_line
    # Try matching header prefix + short summary
    m = re.match(r"^(第[一二三四五六七八九十百零两0-9]{1,5}[条款]|[0-9]{1,2}[\.、．])\s*([^\s：:，,。；;]{2,16})", first_line)
    if m:
        return f"{m.group(1)} {m.group(2)}"
    return f"条款 {index:02d}"


def split_clauses(text: str, max_chars: int = 30_000) -> list[ClauseItem]:
    normalized = normalize_text(text)
    if not normalized:
        raise EmptyContractError("合同内容不能为空，请粘贴或导入合同文本。")
    if len(normalized) > max_chars:
        raise TextTooLongError(
            f"合同正文共 {len(normalized)} 字，超过单次最大限制（{max_chars} 字）。"
        )

    lines = normalized.split("\n")
    header_indices = [
        idx for idx, line in enumerate(lines) if CLAUSE_HEADER_RE.match(line.strip())
    ]

    raw_blocks: list[str] = []
    if len(header_indices) >= 2:
        # Optional preamble before first numbered article
        if header_indices[0] > 0:
            preamble = "\n".join(lines[: header_indices[0]]).strip()
            if len(re.sub(r"\s+", "", preamble)) >= 20:
                raw_blocks.append(preamble)
        for pos, start_idx in enumerate(header_indices):
            end_idx = header_indices[pos + 1] if pos + 1 < len(header_indices) else len(lines)
            block = "\n".join(lines[start_idx:end_idx]).strip()
            if block:
                raw_blocks.append(block)
    else:
        # Paragraph-based split with short heading merging
        paragraphs = [p.strip() for p in re.split(r"\n{2,}", normalized) if p.strip()]
        if len(paragraphs) == 1 and "\n" in paragraphs[0]:
            paragraphs = [line.strip() for line in paragraphs[0].split("\n") if line.strip()]
        merged: list[str] = []
        pending_heading: str | None = None
        for para in paragraphs:
            plain_len = len(re.sub(r"\s+", "", para))
            is_short_heading = plain_len <= 16 and not re.search(r"[。！？；;]", para)
            if is_short_heading:
                pending_heading = f"{pending_heading}\n{para}" if pending_heading else para
            else:
                if pending_heading:
                    merged.append(f"{pending_heading}\n{para}")
                    pending_heading = None
                else:
                    merged.append(para)
        if pending_heading:
            if merged:
                merged[-1] = f"{merged[-1]}\n{pending_heading}"
            else:
                merged.append(pending_heading)
        raw_blocks = merged

    clauses: list[ClauseItem] = []
    cursor = 0
    for idx, block in enumerate(raw_blocks, start=1):
        start_pos = normalized.find(block, cursor)
        if start_pos == -1:
            start_pos = max(cursor, 0)
        end_pos = start_pos + len(block)
        cursor = end_pos
        clauses.append(
            ClauseItem(
                clause_id=f"C{idx:02d}",
                title=_extract_clause_title(block, idx),
                text=block,
                start_char=start_pos,
                end_char=end_pos,
            )
        )
    return clauses


def infer_contract_context(
    text: str,
    requested_category: ContractCategory = "auto",
    requested_role: UserRole = "auto",
) -> tuple[ContractCategory, UserRole, bool]:
    head = text[:400]
    intern_signals = [
        "实习协议",
        "顶岗实习",
        "在校生实习",
        "在校大学生实习",
        "实习生协议",
        "大学生实习",
        "实习津贴",
        "实习期间",
    ]
    is_intern_doc = any(sig in head for sig in intern_signals) or (
        "实习协议" in text and "劳动合同" not in head
    )

    rental_score = sum(
        text.count(kw) for kw in ("出租人", "承租人", "租赁合同", "租房", "租金", "押金", "退租", "房东")
    )
    non_compete_score = sum(
        text.count(kw) for kw in ("竞业限制", "竞业禁止", "商业秘密", "保密协议", "竞业补偿")
    )
    employment_score = sum(
        text.count(kw)
        for kw in ("劳动合同", "用人单位", "劳动者", "试用期", "社会保险", "社保", "入职", "辞职", "实习")
    )
    consumer_score = sum(
        text.count(kw)
        for kw in ("培训协议", "课程费用", "预付款", "健身", "会员卡", "培训费", "消费者", "退费", "分期")
    )

    if requested_category != "auto":
        effective_category = requested_category
    else:
        scores: list[tuple[int, ContractCategory]] = [
            (rental_score, "rental"),
            (non_compete_score * 2 if non_compete_score >= 2 else non_compete_score, "non_compete"),
            (employment_score, "employment"),
            (consumer_score, "consumer_service"),
        ]
        scores.sort(key=lambda pair: pair[0], reverse=True)
        effective_category = scores[0][1] if scores[0][0] > 0 else "general"

    intern_auto_detected = False
    if requested_role != "auto":
        effective_role = requested_role
    elif is_intern_doc:
        effective_role = "intern"
        intern_auto_detected = True
    elif effective_category == "rental":
        effective_role = "tenant"
    elif effective_category in ("employment", "non_compete"):
        effective_role = "employee"
    elif effective_category == "consumer_service":
        effective_role = "consumer"
    else:
        effective_role = "auto"

    return effective_category, effective_role, intern_auto_detected
