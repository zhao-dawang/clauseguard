from __future__ import annotations

import io
import re
from datetime import datetime

from docx import Document
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Pt, RGBColor

from app.schemas import ReviewResult, RiskItem

ROLE_LABELS = {
    "auto": "自动识别",
    "tenant": "租客",
    "employee": "正式入职员工",
    "intern": "在校实习生",
    "consumer": "消费者 / 培训学员",
}

INK_DARK = RGBColor(0x1C, 0x19, 0x17)
INK_MUTED = RGBColor(0x6B, 0x65, 0x5E)
FOREST = RGBColor(0x16, 0x3A, 0x2E)
CRIMSON = RGBColor(0xB9, 0x1C, 0x1C)
AMBER = RGBColor(0xB4, 0x53, 0x09)

_ILLEGAL_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0e-\x1f\x7f\ufffe\uffff]")


def _xml_safe(text: str) -> str:
    if not text:
        return ""
    cleaned = (
        text.replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\x0b", "\n")
        .replace("\x0c", "\n")
    )
    return _ILLEGAL_XML_CTRL_RE.sub("", cleaned)


def _set_run_font(run, *, size: float = 10.5, bold: bool = False, color: RGBColor = INK_DARK) -> None:
    run.font.name = "Microsoft YaHei"
    r_pr = run._r.get_or_add_rPr()
    r_fonts = r_pr.find(qn("w:rFonts"))
    if r_fonts is None:
        r_fonts = OxmlElement("w:rFonts")
        r_pr.insert(0, r_fonts)
    r_fonts.set(qn("w:eastAsia"), "微软雅黑")
    run.font.size = Pt(size)
    run.bold = bold
    run.font.color.rgb = color


def _shade_paragraph(paragraph, hex_color: str) -> None:
    p_pr = paragraph._p.get_or_add_pPr()
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
    p_pr.append(shd)


def _set_cell_shading(cell, hex_color: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
    tc_pr.append(shd)


def _add_styled_paragraph(
    doc: Document,
    text: str,
    *,
    size: float = 10.5,
    bold: bool = False,
    color: RGBColor = INK_DARK,
    space_before: float = 0,
    space_after: float = 4,
    left_indent_pt: float = 0,
    shading: str | None = None,
):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(space_before)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.35
    if left_indent_pt:
        p.paragraph_format.left_indent = Pt(left_indent_pt)
    if shading:
        _shade_paragraph(p, shading)
    run = p.add_run(_xml_safe(text))
    _set_run_font(run, size=size, bold=bold, color=color)
    return p


def _append_risk_annotation(doc: Document, risk: RiskItem) -> None:
    is_high = risk.risk_level == "high"
    tag_color = CRIMSON if is_high else AMBER
    bg_hex = "FDF2F2" if is_high else "FFFBEB"
    badge = "高危陷阱" if is_high else "需要留意"

    _add_styled_paragraph(
        doc,
        f"【审阅批注 · {badge}】{risk.title}",
        size=10.5,
        bold=True,
        color=tag_color,
        space_before=4,
        space_after=2,
        left_indent_pt=12,
        shading=bg_hex,
    )
    _add_styled_paragraph(
        doc,
        f"风险解读：{risk.plain_explanation}",
        size=9.5,
        color=INK_DARK,
        space_after=2,
        left_indent_pt=12,
        shading=bg_hex,
    )
    if risk.citations:
        for cit in risk.citations:
            _add_styled_paragraph(
                doc,
                f"现行官方依据：{cit.law_name}{cit.article}（{cit.effective_date}施行 · {cit.status}）—— “{cit.official_text}”",
                size=9.0,
                color=FOREST,
                space_after=2,
                left_indent_pt=12,
                shading=bg_hex,
            )
    elif risk.citation_notice:
        _add_styled_paragraph(
            doc,
            f"依据说明：{risk.citation_notice}",
            size=9.0,
            color=AMBER,
            space_after=2,
            left_indent_pt=12,
            shading=bg_hex,
        )

    _add_styled_paragraph(
        doc,
        f"建议修改：{risk.suggested_revision}",
        size=9.5,
        color=INK_DARK,
        space_after=2,
        left_indent_pt=12,
        shading=bg_hex,
    )
    _add_styled_paragraph(
        doc,
        f"协商话术：{risk.negotiation_script}",
        size=9.5,
        color=INK_DARK,
        space_after=2,
        left_indent_pt=12,
        shading=bg_hex,
    )
    if risk.fallback_strategy.strip():
        _add_styled_paragraph(
            doc,
            f"底线折中方案：{risk.fallback_strategy.strip()}",
            size=9.5,
            color=INK_MUTED,
            space_after=6,
            left_indent_pt=12,
            shading=bg_hex,
        )


def build_annotated_docx(result: ReviewResult) -> bytes:
    """Build a clean, annotated Word (.docx) review document strictly in memory."""
    doc = Document()

    # Title & summary header
    _add_styled_paragraph(
        doc,
        f"{result.contract_title}",
        size=16,
        bold=True,
        color=INK_DARK,
        space_after=3,
    )
    role_text = ROLE_LABELS.get(result.effective_role, "自动识别")
    export_time = datetime.now().strftime("%Y-%m-%d %H:%M")
    _add_styled_paragraph(
        doc,
        f"明签 ClauseGuard 审阅批注版 · 签约身份：{role_text} · 高危 {result.summary.high_count} 处 / 留意 {result.summary.medium_count} 处 · 生成于 {export_time}",
        size=9.0,
        color=INK_MUTED,
        space_after=8,
    )
    _add_styled_paragraph(
        doc,
        f"总体结论：{result.summary.headline}",
        size=10.5,
        bold=True,
        color=FOREST,
        space_after=8,
        shading="F5F1E7",
    )

    # Key facts table (capped at 8 columns to prevent malformed wide tables)
    key_facts = result.key_facts[:8]
    if key_facts:
        _add_styled_paragraph(
            doc,
            "一、合同核心要素速览",
            size=12,
            bold=True,
            color=FOREST,
            space_before=4,
            space_after=4,
        )
        table = doc.add_table(rows=1, cols=len(key_facts))
        table.autofit = True
        for idx, fact in enumerate(key_facts):
            cell = table.rows[0].cells[idx]
            _set_cell_shading(cell, "FBF9F5")
            p1 = cell.paragraphs[0]
            p1.paragraph_format.space_after = Pt(2)
            r1 = p1.add_run(_xml_safe(fact.label))
            _set_run_font(r1, size=8.5, color=INK_MUTED)
            p2 = cell.add_paragraph()
            p2.paragraph_format.space_after = Pt(0)
            r2 = p2.add_run(_xml_safe(fact.value))
            _set_run_font(r2, size=10.0, bold=True, color=INK_DARK)

    # Role boundary notice (e.g. student intern)
    if result.role_notice:
        _add_styled_paragraph(
            doc,
            result.role_notice,
            size=9.5,
            color=AMBER,
            space_before=8,
            space_after=6,
            left_indent_pt=8,
            shading="FFFBEB",
        )

    # Clause-by-clause original text + inline risk annotations
    _add_styled_paragraph(
        doc,
        "二、合同原文与逐条风险批注",
        size=12,
        bold=True,
        color=FOREST,
        space_before=10,
        space_after=6,
    )

    risks_by_clause = {r.clause_id: r for r in result.risks}
    for idx, clause in enumerate(result.clauses, start=1):
        risk = risks_by_clause.get(clause.clause_id)
        prefix = f"{idx:02d}. {clause.title}"
        if risk:
            prefix += "  [高危]" if risk.risk_level == "high" else "  [留意]"
        _add_styled_paragraph(
            doc,
            prefix,
            size=11,
            bold=True,
            color=CRIMSON if (risk and risk.risk_level == "high") else (AMBER if risk else INK_DARK),
            space_before=6,
            space_after=2,
        )
        body = clause.text
        if body.startswith(f"{clause.title}\n"):
            body = body[len(clause.title) + 1 :]
        _add_styled_paragraph(
            doc,
            body,
            size=10.0,
            color=INK_DARK,
            space_after=4,
        )
        if risk:
            _append_risk_annotation(doc, risk)

    # Disclaimer footer
    _add_styled_paragraph(
        doc,
        "三、法律边界与免费维权热线",
        size=11,
        bold=True,
        color=FOREST,
        space_before=10,
        space_after=3,
    )
    _add_styled_paragraph(
        doc,
        result.disclaimer,
        size=9.0,
        color=INK_MUTED,
        space_after=4,
    )

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
