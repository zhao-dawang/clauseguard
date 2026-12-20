import io
import docx
import pytest
from pypdf import PdfWriter

from app.rag.parser import (
    CorruptedDocumentError,
    EmptyContractError,
    FileTooLargeError,
    ScannedPDFError,
    TextTooLongError,
    UnsupportedFileTypeError,
    extract_text_from_bytes,
    infer_contract_context,
    normalize_text,
    split_clauses,
)


def test_split_numbered_chinese_and_arabic_clauses():
    raw = (
        "房屋租赁合同\n\n"
        "第一条 租期与租金\n"
        "本合同租期一年，月租金3000元。\n\n"
        "第二条 押金约定\n"
        "乙方须缴纳押金3000元，提前退租押金不退。\n"
    )
    clauses = split_clauses(raw)
    assert len(clauses) >= 2
    assert clauses[0].clause_id == "C01"
    assert any("押金不退" in c.text for c in clauses)
    for c in clauses:
        assert c.start_char >= 0
        assert c.end_char > c.start_char

    arabic = "1. 试用期规定：本合同试用期六个月。\n2. 薪资待遇：试用期按70%发放。"
    arabic_clauses = split_clauses(arabic)
    assert len(arabic_clauses) == 2
    assert arabic_clauses[0].clause_id == "C01"
    assert arabic_clauses[1].clause_id == "C02"


def test_split_unnumbered_paragraphs_merges_short_headings():
    raw = "特别约定\n乙方若提前退租须赔付三个月租金。\n\n房屋维修\n租赁期间所有电器及主体结构维修均由乙方承担。"
    clauses = split_clauses(raw)
    assert len(clauses) == 2
    assert "特别约定" in clauses[0].text
    assert "主体结构维修" in clauses[1].text


def test_extract_docx_in_memory_without_disk_writes():
    doc = docx.Document()
    doc.add_paragraph("第一条 试用期")
    doc.add_paragraph("本合同期限一年，试用期为六个月。")
    buf = io.BytesIO()
    doc.save(buf)

    text = extract_text_from_bytes("offer.docx", buf.getvalue())
    assert "第一条 试用期" in text
    assert "试用期为六个月" in text


def test_scanned_pdf_raises_friendly_error():
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    buf = io.BytesIO()
    writer.write(buf)

    with pytest.raises(ScannedPDFError) as exc_info:
        extract_text_from_bytes("scanned_lease.pdf", buf.getvalue())
    assert "扫描" in str(exc_info.value) or "图片" in str(exc_info.value)


def test_rejects_oversized_file_corrupted_docx_unsupported_and_giant_text():
    with pytest.raises(FileTooLargeError):
        extract_text_from_bytes("huge.txt", b"a" * (5 * 1024 * 1024 + 10))

    with pytest.raises(UnsupportedFileTypeError):
        extract_text_from_bytes("photo.png", b"not-a-doc")

    with pytest.raises(CorruptedDocumentError):
        extract_text_from_bytes("broken.docx", b"not-a-valid-zip-docx")

    with pytest.raises(TextTooLongError):
        split_clauses("第一条 很长的条款。" * 5000, max_chars=30_000)

    with pytest.raises(EmptyContractError):
        split_clauses("   \n\t  ")


def test_auto_detects_intern_agreement_and_rental_category():
    intern_text = "在校大学生顶岗实习协议\n第一条 实习期限为三个月，实习津贴每月2000元。"
    cat, role, auto_intern = infer_contract_context(intern_text)
    assert role == "intern"
    assert auto_intern is True
    assert cat == "employment"

    rental_text = "北京市住房租赁合同\n第一条 出租人将房屋出租给承租人，押一付三，租期一年。"
    r_cat, r_role, r_intern = infer_contract_context(rental_text)
    assert r_cat == "rental"
    assert r_role == "tenant"
    assert r_intern is False


def test_normalize_text_sanitizes_xml_control_characters():
    raw = "第一条\x00押金\x0b第二行\x0c第三行\x07\x1f\x7f正常文字"
    cleaned = normalize_text(raw)
    assert cleaned == "第一条押金\n第二行\n第三行正常文字"
    for ch in ("\x00", "\x07", "\x0b", "\x0c", "\x1f", "\x7f"):
        assert ch not in cleaned
