from __future__ import annotations

import json

from app.schemas import ClauseItem, LawEntry, UserRole

STANDARD_DISCLAIMER = (
    "本工具基于现行中国成文法库提供 AI 辅助初审与风险提示，不构成执业律师正式法律意见；"
    "涉及各地差异标准（如当地最低工资、社保基数）请核对所在城市规定。如遇维权纠纷，可免费咨询 "
    "12348 公共法律服务热线 / 12333 劳动保障热线 / 12315 消费者维权热线。"
)

INTERN_ROLE_NOTICE = (
    "【在校生实习法律边界提示】系统识别当前为在校生实习场景：在校大学生实习通常属于劳务/实习关系，"
    "原则上不直接适用《劳动合同法》全部条文（如法定二倍赔偿、试用期强制上限等）。"
    "因此本轮审阅已自动屏蔽正式劳动合同专属法条，重点依据《中华人民共和国民法典》公平原则、格式条款无效与违约金规则为您把关；"
    "若您已毕业入职或实际构成事实劳动关系，可在导入时切换身份为「正式入职员工」复查。"
)


def _format_candidate_laws(laws: list[LawEntry]) -> str:
    blocks = []
    for law in laws:
        blocks.append(
            f"- [{law.law_id}] {law.law_name}{law.article}（{law.effective_date}施行）：{law.official_text}"
        )
    return "\n".join(blocks)


def build_review_prompts(
    clauses: list[ClauseItem],
    candidate_laws: list[LawEntry],
    role: UserRole,
) -> tuple[str, str]:
    role_rule = (
        "当前用户为【在校实习生】，严禁套用《劳动合同法》正式员工条文，仅可使用白名单中的《民法典》等民事法规。"
        if role == "intern"
        else "请结合用户身份与合同条款客观识别侵害权益的违法或显失公平风险，正常合规条款无需强行报错。"
    )
    system_prompt = (
        "你是 ClauseGuard（明签）合同避坑审阅专家，专门帮刚出社会的年轻人看清合同里不合规、不合法、侵害自身权益的条款。\n"
        "严格遵守以下铁律：\n"
        "1. 绝对禁止自行默写或编造任何法律名称、条号或法条原文！每个风险项只能从【合法法条白名单】中挑选最精准的 law_id 填入 cited_law_ids 数组（1~2个为宜）；如果白名单中没有直接对应的法条，cited_law_ids 必须填 []。\n"
        "2. 只输出真正存在高危(high)或注意(medium)风险的条款；公平合理的正常条款不要列入 risks，避免误报制造焦虑。\n"
        "3. 大白话解读（plain_explanation）要一针见血、通俗易懂，直接告诉年轻人“这条为什么坑、签了会吃什么亏”。\n"
        "4. 谈判修改话术（negotiation_script）要礼貌、得体、可直接发微信给房东/HR/机构。\n"
        "5. 底线折中方案（fallback_strategy）要务实：如果对方死活不同意按理想方案改，给一句退一步保底线或书面留证止损的建议（<=55字）。\n"
        f"6. {role_rule}\n"
        "7. 必须仅输出合法 JSON 对象，格式为：\n"
        '{"risks": [{"clause_id": "C01", "risk_level": "high"|"medium", "title": "简短风险标题(<=18字)", '
        '"plain_explanation": "大白话避坑解读", "cited_law_ids": ["LAW-ID"], '
        '"suggested_revision": "具体修改方向", "negotiation_script": "可直接复制的礼貌沟通话术", '
        '"fallback_strategy": "对方不同意时的底线折中或止损建议"}]}'
    )
    clauses_payload = [
        {"clause_id": c.clause_id, "title": c.title, "text": c.text} for c in clauses
    ]
    user_prompt = (
        f"【合法法条白名单（仅允许从中选择 law_id）】\n{_format_candidate_laws(candidate_laws)}\n\n"
        f"【待审阅合同条款】\n{json.dumps(clauses_payload, ensure_ascii=False, indent=2)}"
    )
    return system_prompt, user_prompt


def build_repair_prompts(
    clauses: list[ClauseItem],
    blocked_ids: list[str],
    candidate_laws: list[LawEntry],
) -> tuple[str, str]:
    system_prompt = (
        "你上一次输出的 cited_law_ids 包含不在白名单中的非法编号（已被后端防幻觉拦截）。\n"
        "请严格重新核对以下受影响条款：仅从给定【合法法条白名单】中选择确实适用的 law_id；若确实没有精确匹配条文，请输出空数组 []。\n"
        "必须仅输出合法 JSON 对象：{\"risks\": [{\"clause_id\", \"risk_level\", \"title\", \"plain_explanation\", \"cited_law_ids\", \"suggested_revision\", \"negotiation_script\", \"fallback_strategy\"}]}"
    )
    clauses_payload = [{"clause_id": c.clause_id, "text": c.text} for c in clauses]
    user_prompt = (
        f"【上次被拦截的非法 ID】：{blocked_ids}\n\n"
        f"【本次允许的合法法条白名单】\n{_format_candidate_laws(candidate_laws)}\n\n"
        f"【需重新核验的条款】\n{json.dumps(clauses_payload, ensure_ascii=False, indent=2)}"
    )
    return system_prompt, user_prompt


def build_diff_prompts(
    diff_items_payload: list[dict],
    candidate_laws: list[LawEntry],
) -> tuple[str, str]:
    system_prompt = (
        "你是合同版本对比审阅专家，帮用户抓出对方在新版合同中悄悄改动、侵害权益的“暗改条款”。\n"
        "铁律：cited_law_ids 只能填下方白名单中的 law_id，找不到匹配时填 []，严禁编造法条。\n"
        "仅输出 JSON 对象：{\"changes\": [{\"diff_id\": \"D01\", \"risk_level\": \"high\"|\"medium\"|\"low\", "
        "\"risk_summary\": \"大白话说明对方悄悄改了什么坑\", \"negotiation_tip\": \"如何回复对方\", \"cited_law_ids\": [\"LAW-ID\"]}]}"
    )
    user_prompt = (
        f"【合法法条白名单】\n{_format_candidate_laws(candidate_laws)}\n\n"
        f"【检测到实质改动的条款】\n{json.dumps(diff_items_payload, ensure_ascii=False, indent=2)}"
    )
    return system_prompt, user_prompt


def build_followup_prompts(
    question: str,
    clauses_summary: str,
    candidate_laws: list[LawEntry],
    role: UserRole,
) -> tuple[str, str]:
    role_hint = "注意用户是在校实习生，勿直接援引《劳动合同法》正式员工条文。" if role == "intern" else ""
    system_prompt = (
        "你是 ClauseGuard（明签）合同防坑顾问，请用清晰大白话回答用户关于当前合同的追问，给出可落地的谈判或留证建议。\n"
        "铁律：cited_law_ids 只能从【合法法条白名单】中挑选确实依据的 law_id，没有则填 []，禁止在正文中编造白名单以外的法条条号。\n"
        f"{role_hint}\n"
        '必须仅输出 JSON 对象：{"answer": "清晰通俗的回答与实操建议", "cited_law_ids": ["LAW-ID"]}'
    )
    user_prompt = (
        f"【合法法条白名单】\n{_format_candidate_laws(candidate_laws)}\n\n"
        f"【当前合同摘要】\n{clauses_summary}\n\n"
        f"【用户追问】\n{question}"
    )
    return system_prompt, user_prompt
