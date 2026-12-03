from __future__ import annotations

import re

from app.schemas import ContractCategory, KeyFactItem


def _compact(text: str, limit: int = 24) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip(" ，,。；;：:")
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1] + "…"


def extract_key_facts(
    text: str,
    category: ContractCategory = "auto",
) -> list[KeyFactItem]:
    """Deterministically extract up to 4 concise key contract facts for quick scanning."""
    facts: list[KeyFactItem] = []
    seen_labels: set[str] = set()

    def add(label: str, value: str) -> None:
        val = _compact(value)
        if not val or label in seen_labels or len(facts) >= 4:
            return
        seen_labels.add(label)
        facts.append(KeyFactItem(label=label, value=val))

    # 1. Core monetary figure (rent / salary / training fee)
    rent_m = re.search(r"月租金(?:为|人民币)?\s*([0-9]+(?:\.[0-9]+)?\s*(?:元|万元)(?:/月|每月)?)", text)
    salary_m = re.search(
        r"(?:转正后?月薪|月薪|基本工资|月工资)(?:为|人民币)?\s*([0-9]+(?:\.[0-9]+)?\s*(?:元|万元))",
        text,
    )
    fee_m = re.search(
        r"(?:实训预付款|培训费|学费|服务费|预付款|课程费用?)(?:为|人民币)?\s*([0-9]+(?:\.[0-9]+)?\s*(?:元|万元))",
        text,
    )

    if rent_m:
        pay_mode = re.search(r"(押[一二三1-3]付[一二三六1-6]|月付|季付|年付)", text)
        val = f"{rent_m.group(1)}/月" if "/月" not in rent_m.group(1) else rent_m.group(1)
        if pay_mode:
            val = f"{val} · {pay_mode.group(1)}"
        add("月租金", val)
    elif salary_m:
        prob_pct = re.search(r"试用期工资(?:按转正工资的|为)?\s*([0-9]+%|一半|五折|六折|七折|八折)", text)
        val = f"{salary_m.group(1)}/月"
        if prob_pct:
            val = f"{val}（试用期 {prob_pct.group(1)}）"
        add("约定月薪", val)
    elif fee_m:
        installment = "分期" if ("分期" in text or "先学后付" in text) else ""
        val = f"{fee_m.group(1)}（{installment}）" if installment else fee_m.group(1)
        add("约定费用", val)

    # 2. Deposit / security fee
    deposit_m = re.search(
        r"(?:押金|风险保证金|入职保证金|保证金)(?:为|人民币)?\s*([0-9]+(?:\.[0-9]+)?\s*(?:元|万元))",
        text,
    )
    if deposit_m:
        label = "保证金" if "保证金" in deposit_m.group(0) else "押金"
        add(label, deposit_m.group(1))

    # 3. Term / probation / date range
    date_range_m = re.search(
        r"(\d{4}年\d{1,2}月\d{1,2}日)\s*(?:起至|至|[-—~])\s*(\d{4}年\d{1,2}月\d{1,2}日)",
        text,
    )
    probation_m = re.search(r"试用期(?:为)?\s*([一二三四五六1-9]\s*个月)", text)
    term_m = re.search(
        r"(?:租期|合同期限|期限|实训与实习|实训)(?:为)?\s*([一二三四五六七八九十0-9]+\s*(?:年|个月))",
        text,
    )
    if probation_m and term_m:
        add("期限 / 试用期", f"{term_m.group(1)} · 试用期 {probation_m.group(1)}")
    elif probation_m:
        add("试用期", probation_m.group(1))
    elif date_range_m:
        start = re.sub(r"(\d{4})年(\d{1,2})月(\d{1,2})日", r"\1.\2.\3", date_range_m.group(1))
        end = re.sub(r"(\d{4})年(\d{1,2})月(\d{1,2})日", r"\1.\2.\3", date_range_m.group(2))
        add("租期" if category == "rental" else "合同期限", f"{start} – {end}")
    elif term_m:
        add("租期" if category == "rental" else "合同期限", term_m.group(1))

    # 4. Liquidated damages / refund / non-compete penalty
    penalty_m = re.search(
        r"(?:违约金(?:为)?|另行赔偿(?:甲方|违约金)?)\s*([0-9]+(?:\.[0-9]+)?\s*(?:元|万元)|[一二三四五六1-9]\s*个月租金)",
        text,
    )
    if penalty_m:
        val = penalty_m.group(1)
        if "押金不退" in text and "押金" not in val:
            val = f"没收押金 + {val}"
        add("违约金约定", val)
    elif "概不退费" in text or "概不退款" in text:
        add("退费约定", "写明“概不退费”（高危）")
    elif re.search(r"竞业.{0,12}([一二三四五1-5]\s*年)", text):
        nc_m = re.search(r"竞业.{0,12}([一二三四五1-5]\s*年)", text)
        if nc_m:
            add("竞业期限", nc_m.group(1))

    # Fallback: if < 2 facts found, try generic notice period or social security note
    if len(facts) < 4:
        notice_m = re.search(r"提前\s*([0-9]+|[一二三四五六七八九十]+)\s*[日天].{0,4}(?:离职|辞职|通知)", text)
        if notice_m:
            add("解约预告期", f"提前 {notice_m.group(1)} 天")

    return facts[:4]
