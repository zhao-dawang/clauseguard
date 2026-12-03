from __future__ import annotations

import json
import re
import time
from pathlib import Path

from app.llm.prompts import INTERN_ROLE_NOTICE, STANDARD_DISCLAIMER
from app.rag.corpus import LawCorpus
from app.rag.diff_engine import compute_substantive_diffs, count_ignored_noise_clauses
from app.rag.fact_extractor import extract_key_facts
from app.rag.parser import infer_contract_context, normalize_text, split_clauses
from app.rag.retriever import HybridRetriever
from app.rag.verifier import RawLLMRiskItem, hydrate_law_ids, verify_and_hydrate_risks
from app.schemas import (
    ClauseItem,
    ContractCategory,
    DiffChangeItem,
    DiffResult,
    FollowUpRequest,
    FollowUpResponse,
    ReviewResult,
    ReviewStats,
    ReviewSummary,
    RiskItem,
    RiskLevel,
    UserRole,
)

DEFAULT_SAMPLES_PATH = Path(__file__).resolve().parents[2] / "data" / "samples.json"

# High-precision red-flag rule detectors for offline screening & benign-control evaluation
OFFLINE_RED_FLAG_RULES: list[tuple[str, RiskLevel, str, re.Pattern[str], str, str]] = [
    (
        "ZFLZ-2025-07",
        "high",
        "疑似违规出租非居住空间隔断房",
        re.compile(r"(阳台|厨房|卫生间|储藏室|车库|过道).{0,10}(隔断|单间|改造|出租|居住)"),
        "要求更换合法正规卧室房源并核验房屋权属证明。",
        "您好，按最新《住房租赁条例》，阳台/储藏室等非居住空间不能单独出租居住，担心存在消防和被清退风险，请问有正规卧室吗？",
    ),
    (
        "ZFLZ-2025-08",
        "medium",
        "拒绝免费备案或违规收取备案费",
        re.compile(r"(不配合|拒绝|禁止).{0,8}备案|备案.{0,10}(手续费|税费|额外|收费)"),
        "明确双方依法免费办理住房租赁合同备案，不另收备案费用。",
        "房东您好，现在政府平台办理租房备案完全免费，我提取公积金需要用到，麻烦配合提供权属信息登记一下即可。",
    ),
    (
        "ZFLZ-2025-09",
        "high",
        "未经同意擅自入室检查或带看",
        re.compile(r"(随时进入|无需通知.{0,8}(开门|进入)|不经.{0,4}同意.{0,6}进入|备用钥匙.{0,10}(随时|检查|带看))"),
        "改为房东确需入室或带看须提前至少24小时征得承租人书面同意。",
        "房东您好，我比较注重居住安全与隐私，麻烦把随时入室改为提前24小时预约并经我同意后再进入。",
    ),
    (
        "ZFLZ-2025-10",
        "high",
        "无正当理由克扣押金或苛刻退房标准",
        re.compile(r"(押金不退|没收全部押金|无条件没收押金|恢复全新|酌情退还押金|无理由扣留押金|自然磨损.{0,6}扣.{0,4}押金)"),
        "明确自然正常损耗不扣押金，并在结清费用后3-7个工作日内退还全部押金。",
        "房东您好，按2025年最新《住房租赁条例》，押金扣减条件需要明确且合理，自然正常磨损不应扣押金，咱们写清退还时间更安心。",
    ),
    (
        "ZFLZ-2025-12",
        "high",
        "暴力断水断电换锁等非法清场条款",
        re.compile(r"(断水断电|更换门锁|直接换锁|强行清场|自行处置屋内物品|强制腾退)"),
        "删除断水断电、换锁与处置物品条款，改为依法协商并留出合理腾退时间。",
        "房东您好，断水断电和换锁清场违反最新《住房租赁条例》，这条实在无法签署，麻烦删除改为依法协商解决。",
    ),
    (
        "MFD-712",
        "high",
        "房屋主体结构与自然老化维修转嫁租客",
        re.compile(r"(所有|一切).{0,10}(电器|家电|管道|主体结构|设施)?.{0,6}维修.{0,8}(乙方|承租人|租客).{0,6}(承担|自理|负责)"),
        "明确人为损坏由租客负责，自然老化与主体结构/隐蔽管道维修由房东负责。",
        "房东您好，维修责任咱们区分一下：我人为弄坏的我负责，房屋主体结构和家电自然老化坏了还是麻烦房东负责维修。",
    ),
    (
        "MFD-725",
        "high",
        "侵犯“买卖不破租赁”合法居住权",
        re.compile(r"(卖房|出售房屋|产权变更).{0,12}(无条件搬离|自动终止|立即腾房)"),
        "删除出售房屋须无条件搬离的条款，确保租期内合法居住权不受房屋买卖影响。",
        "房东您好，按《民法典》买卖不破租赁原则，租期内即使房屋出售原租约依然有效，麻烦把卖房强制搬离这条删掉。",
    ),
    (
        "LDJS2-2025-19",
        "high",
        "“自愿放弃社保/社保折现”承诺违法无效",
        re.compile(r"(自愿放弃|无需缴纳|不缴纳|自行解决).{0,8}(社保|社会保险|五险一金)|社保.{0,6}(补贴|折现)"),
        "删除放弃社保条款，自入职首月起依法足额缴纳社会保险。",
        "HR您好，按2025年最高法最新司法解释，放弃社保换补贴的约定一律无效，我希望按国家规定正常参保缴纳社保。",
    ),
    (
        "LDHTF-19",
        "high",
        "试用期超过法定上限或允许单方延长",
        re.compile(
            r"(期限.{0,6}(一年|1年).{0,15}试用期.{0,4}(三|四|五|六|3|4|5|6)个月)"
            r"|(单方延长试用期|延长试用期|仅约定试用期|再次约定试用期)"
        ),
        "严格按《劳动合同法》第19条调整试用期上限（1年合同≤2个月，3年以上≤6个月），且不得单方延长。",
        "HR您好，1年期限合同法定试用期最多2个月且不能二次延长，麻烦确认调整至合规时长。",
    ),
    (
        "LDHTF-20",
        "high",
        "试用期工资低于法定80%底线或无薪试岗",
        re.compile(r"(试用期.{0,12}([1-7][0-9]%|一半|减半|五折|六折|七折|无薪))|(试岗.{0,6}(无薪|不发工资))"),
        "试用期工资调整至不低于转正约定工资的80%且不低于当地最低工资标准。",
        "HR您好，按《劳动合同法》第20条试用期工资不得低于转正工资的80%，这条麻烦调整到合规比例。",
    ),
    (
        "LDHTF-09",
        "high",
        "违法扣押证件原件或收取入职保证金",
        re.compile(r"(扣押|统一保管|代为保管).{0,10}(身份证|毕业证|学位证|证件)|(入职押金|风险保证金|担保金|工服押金)"),
        "删除扣押证件原件与收取入职押金条款，入职仅提供证件复印件核验。",
        "您好，按《劳动合同法》第9条公司不能扣押毕业证/身份证原件或收保证金，我提供复印件配合核验即可。",
    ),
    (
        "LDHTF-25",
        "high",
        "正式劳动合同违法约定普通辞职违约金",
        re.compile(r"(不满.{0,4}年.{0,6}(辞职|离职)|提前(辞职|离职)).{0,12}(违约金|赔偿)"),
        "删除除合法专项技术培训服务期和竞业限制以外的劳动者辞职违约金条款。",
        "HR您好，按《劳动合同法》第25条除专项培训和竞业限制外不能约定员工辞职违约金，麻烦删除该条。",
    ),
    (
        "LDHTF-37",
        "medium",
        "非法拉长辞职预告期或设审批前置障碍",
        re.compile(r"(提前(60|90|六十|九十)[日天].{0,8}(离职|辞职))|(经.{0,6}批准方可(离职|辞职))"),
        "改为试用期提前3日通知、转正后提前30日书面通知即可依法解除。",
        "HR您好，按《劳动合同法》第37条正式员工提前30日书面通知即可离职（试用期3日），麻烦按法定标准写。",
    ),
    (
        "LDHTF-87",
        "high",
        "“末位淘汰”或无理由单方无偿辞退",
        re.compile(r"(末位淘汰|随时单方解除.{0,8}不支付.{0,4}补偿|无理由解雇|考核垫底.{0,6}辞退)"),
        "删除末位淘汰无偿辞退条款，严格按法定条件与经济补偿标准执行。",
        "HR您好，“末位淘汰且不支付任何补偿”属于违法解除风险条款，建议改成按国家劳动法规定的考核与解除流程。",
    ),
    (
        "LDJS2-2025-13",
        "high",
        "无涉密人员滥签或范围过宽的竞业限制",
        re.compile(r"(无论.{0,8}是否接触商业秘密|全员竞业|所有互联网|任何.{0,4}相关行业|全球范围禁止)"),
        "明确仅限实际接触核心商业秘密人员，并将竞业范围限缩至具体直接竞争对手名单。",
        "HR您好，按2025年最高法最新解释，普通岗位未接触商业秘密签全行业竞业是不生效或超范围无效的，建议删除或明确具体核心竞品清单。",
    ),
    (
        "LDHTF-24",
        "high",
        "离职竞业限制期限超过法定2年上限",
        re.compile(r"(竞业|不得进入.{0,8}(同行|竞品|行业)).{0,12}(三年|3年|五年|5年)"),
        "竞业限制期限最高不得超过2年（建议争取缩至6-12个月）。",
        "HR您好，《劳动合同法》第24条规定离职竞业期限最长不能超过2年，这条写3年已经超法定上限了，麻烦修改。",
    ),
    (
        "LDHTF-23",
        "high",
        "离职竞业限制未约定按月支付经济补偿",
        re.compile(r"(无经济补偿|工资.{0,6}包含竞业补偿|不再另行支付.{0,6}补偿|不支付竞业补偿)"),
        "明确离职后如启动竞业限制，须按月支付不低于离职前月均工资30%的经济补偿。",
        "HR您好，离职竞业补偿不能混在在职工资里，必须明确离职后按月单独发放标准，否则对员工很不公平。",
    ),
    (
        "XBF-TL-2024-22",
        "high",
        "预付款/培训贷“概不退费”侵害退费权",
        re.compile(r"(培训贷|先学后付|预付款.{0,8}不退|概不退费|搬迁.{0,6}不退|停业.{0,6}不退)"),
        "写明清晰的分阶段退费计算公式，机构降质/搬迁/停业须退还剩余未消费金额。",
        "您好，按2024年《消保法实施条例》第22条，预付服务必须约定明确退费方式，不能写“一经报名概不退费”，麻烦修改后再考虑。",
    ),
    (
        "XBF-26",
        "high",
        "“最终解释权/概不退费”无效霸王格式条款",
        re.compile(r"(最终解释权归|一经售出概不|概不退款|不得以任何理由解除)"),
        "删除“最终解释权”与单方排除消费者权利的格式条款。",
        "您好，“最终解释权归甲方”和禁止解约在消保法下属于无效格式条款，麻烦删掉这部分表述。",
    ),
    (
        "MFD-506",
        "high",
        "人身伤害“生死免责条款”绝对无效",
        re.compile(r"(人身(安全|伤害|损害)|安全事故|伤亡).{0,15}(自负|自行承担|概不负责|与甲方无关)"),
        "删除人身损害全面免责条款，明确保障基本工作/居住环境安全。",
        "您好，《民法典》第506条规定造成人身损害的免责条款一律无效，这条麻烦删掉并明确基本安全保障责任。",
    ),
    (
        "MFD-585",
        "high",
        "明显过高的惩罚性违约金条款",
        re.compile(r"(另行赔偿.{0,8}(3个月|三个月|[2-9]万元|30000|20000|50000))|(违约金.{0,6}(30000|20000|50000|50%|全部剩余费用|10倍))"),
        "将违约金调降至与实际可预见损失相当的合理上限。",
        "您好，这条违约金明显远高于实际损失，按《民法典》第585条过高违约金也可请求调减，咱们定一个双方都能接受的合理上限吧。",
    ),
    (
        "MFD-497",
        "medium",
        "不合理免责或加重对方责任的格式条款",
        re.compile(r"(一切后果自负|放弃一切追责|甲方概不负责|最终解释权)"),
        "删除单方绝对免责表述，明确双方按过错承担相应责任。",
        "您好，这条把责任几乎全部推给了一方，属于不公平格式条款，建议改为按实际过错各自承担责任。",
    ),
]


OFFLINE_FALLBACK_BY_LAW: dict[str, str] = {
    "ZFLZ-2025-07": "违规隔断房存在随时被拆清退与消防隐患，这条没有妥协空间，建议直接换正规卧室房源。",
    "ZFLZ-2025-08": "若房东不愿主动跑腿，可约定你自行线上免费备案，房东只需提供租赁合同和权属信息照片即可。",
    "ZFLZ-2025-09": "底线是入住后经沟通自行更换门锁芯（退租换回），并在微信上让房东书面确认“带看提前24小时预约”。",
    "ZFLZ-2025-10": "若房东不肯删“自然磨损”字样，入住当天务必录一镜到底验收视频发到微信留证，退房时按原状比对。",
    "ZFLZ-2025-12": "暴力断水断电换锁涉及人身和财物底线，对方坚持保留建议直接不签；如已签遇侵权可立即报警并拨打 12345。",
    "MFD-712": "如果房东嫌改条款麻烦，退一步可手写补充一行：“单次 200 元以内小耗材租客修，200 元以上及大件自然老化房东修”并双方签字。",
    "MFD-725": "哪怕合同没删，法定“买卖不破租赁”依然有效；留好租房合同和转账凭证，遇强制赶人可依法拒绝或要求赔偿。",
    "LDJS2-2025-19": "不缴社保不仅违法还影响落户/买房/医保，原则上不建议妥协；若暂时签了，保存工资条与微信记录，离职时仍可依法追缴并主张补偿。",
    "LDHTF-19": "如果 HR 称制式模板改不了，底线是让 HR 在企业微信/邮件里书面确认实际试用期为 2 个月；超期部分依法可主张赔偿。",
    "LDHTF-20": "若对方以模板固定为由推脱，务必保留 Offer 邮件里的薪资约定；入职后实发低于 80% 可向劳动监察（12333）投诉补差。",
    "LDHTF-09": "证件原件绝对不能交！最多当面核验后只给标有“仅限入职存档”水印的复印件，保证金一分不要交。",
    "LDHTF-25": "普通员工辞职违约金本身就违法无效；实在想先拿 Offer 也要确认没签虚假“专项技术培训费收据”，以免日后扯皮。",
    "LDHTF-37": "法律规定提前 30 天（试用期 3 天）书面通知即生效；若 HR 不肯改字面，离职时发正式邮件+EMS 邮寄通知即可，无需等审批。",
    "LDHTF-87": "若公司拒绝改格式模板，平时务必留存好周报、绩效沟通邮件与工作成果截图，防止被随意贴“不胜任”标签。",
    "LDJS2-2025-13": "普通岗位被要求签全行业竞业，先问清是否能不签；实在躲不过，务必要求书面写清核心竞品名单（如不超过 5 家）及不低于 30% 月补偿。",
    "LDHTF-24": "超过 2 年的部分依法自动无效，但建议签约前就在补充协议里把期限压到 6–12 个月，避免离职后择业受限。",
    "LDHTF-23": "如对方坚持不写具体补偿比例，至少在邮件中确认“离职后若未按月发放竞业补偿，则竞业限制自动免除”。",
    "XBF-TL-2024-22": "凡是打着实习/招聘名义办分期贷款的，底线是立刻离开绝不签字、绝不刷脸授权任何消费贷平台。",
    "XBF-26": "若确需参加正规培训，底线是把销售口头承诺的“不满意退费比例”一字不差写进补充条款并加盖公章再付款。",
    "MFD-506": "如果对方不肯改正文，至少要求公司在入职前为你购买一份保额明确的雇主责任险或意外险并查看保单。",
    "MFD-585": "若对方坚持保留违约金，底线是协商明确封顶上限（如不超过半个月补贴或实际直接损失），不要签上万元空白责任。",
    "MFD-497": "遇明显单方免责模板，至少把对方承诺的服务/交付标准通过微信文字确认并留档，争议时可作为显失公平证据。",
}


def load_samples(corpus: LawCorpus) -> dict:
    raw = json.loads(DEFAULT_SAMPLES_PATH.read_text(encoding="utf-8"))
    hydrated_contracts = []
    for item in raw["contracts"]:
        clauses = split_clauses(item["text"])
        raw_risks = [RawLLMRiskItem.model_validate(r) for r in item["preset_risks"]]
        allowed_ids = {law.law_id for law in corpus.filter_for_role(item["role"])}
        report = verify_and_hydrate_risks(
            raw_risks=raw_risks,
            clauses=clauses,
            allowed_law_ids=allowed_ids,
            corpus=corpus,
            role=item["role"],
        )
        summary = build_review_summary(clauses, report.verified_risks)
        review_result = ReviewResult(
            contract_title=item["title"],
            effective_category=item["category"],
            effective_role=item["role"],
            role_notice=INTERN_ROLE_NOTICE if item["role"] == "intern" else None,
            disclaimer=STANDARD_DISCLAIMER,
            key_facts=extract_key_facts(item["text"], item["category"]),
            clauses=clauses,
            risks=report.verified_risks,
            summary=summary,
            stats=ReviewStats(
                duration_ms=42,
                clause_count=len(clauses),
                retrieved_laws_count=sum(len(r.citations) for r in report.verified_risks),
                hallucinations_blocked=0,
                analysis_source="offline_demo",
                retrieval_engine="BM25 + Local Semantic Vector (RRF)",
                model_used="offline-preset",
            ),
        )
        hydrated_contracts.append(
            {
                "sample_id": item["sample_id"],
                "title": item["title"],
                "badge": item["badge"],
                "category": item["category"],
                "role": item["role"],
                "description": item["description"],
                "text": item["text"],
                "preset_review": review_result.model_dump(),
            }
        )
    return {
        "contracts": hydrated_contracts,
        "diff_sample": raw["diff_sample"],
    }


def build_review_summary(clauses: list[ClauseItem], risks: list[RiskItem]) -> ReviewSummary:
    high_count = sum(1 for r in risks if r.risk_level == "high")
    medium_count = sum(1 for r in risks if r.risk_level == "medium")
    risky_clause_ids = {r.clause_id for r in risks if r.risk_level in ("high", "medium")}
    safe_count = max(0, len(clauses) - len(risky_clause_ids))
    verified_citation_count = sum(len(r.citations) for r in risks)

    if high_count > 0:
        overall: RiskLevel = "high"
        headline = f"发现 {high_count} 处高危违法/霸王陷阱，签约前强烈建议谈判修改"
    elif medium_count > 0:
        overall = "medium"
        headline = f"未见明显违法红线，但有 {medium_count} 处不公平或模糊条款需留意"
    else:
        overall = "low"
        headline = "暂未检出明显霸王条款，仍建议核对关键金额、日期与双方签章"

    return ReviewSummary(
        overall_level=overall,
        headline=headline,
        high_count=high_count,
        medium_count=medium_count,
        safe_count=safe_count,
        verified_citation_count=verified_citation_count,
    )


def screen_clause_offline(
    clause: ClauseItem,
    *,
    category: ContractCategory,
    role: UserRole,
    corpus: LawCorpus,
    retriever: HybridRetriever,
) -> RawLLMRiskItem | None:
    """Deterministic offline red-flag screener (respects role isolation and avoids benign over-flagging)."""
    matched_ids: list[str] = []
    highest_level: RiskLevel = "low"
    titles: list[str] = []
    revisions: list[str] = []
    scripts: list[str] = []

    for law_id, level, title, pattern, rev, script in OFFLINE_RED_FLAG_RULES:
        entry = corpus.get(law_id)
        if entry is None or not corpus.is_allowed_for_role(entry, role):
            continue
        if pattern.search(clause.text):
            if law_id not in matched_ids:
                matched_ids.append(law_id)
                titles.append(title)
                revisions.append(rev)
                scripts.append(script)
            if level == "high":
                highest_level = "high"
            elif level == "medium" and highest_level != "high":
                highest_level = "medium"

    if not matched_ids:
        return None

    # Use retriever to confirm alignment and provide transparent ranking
    retrieved = retriever.retrieve(clause.text, category=category, role=role, top_k=5)
    retrieved_ids = {r.law.law_id for r in retrieved}
    final_ids = [lid for lid in matched_ids if lid in retrieved_ids] or matched_ids[:2]
    final_ids = final_ids[:3]

    plain_parts = []
    for lid in final_ids:
        entry = corpus.get(lid)
        if entry:
            plain_parts.append(entry.plain_summary)

    return RawLLMRiskItem(
        clause_id=clause.clause_id,
        risk_level=highest_level,
        title=titles[0],
        plain_explanation=" ".join(plain_parts)
        + "（当前为离线规则初筛结果，开启在线 AI 后可结合整份合同语义生成更细致的个性化解析。）",
        cited_law_ids=final_ids,
        suggested_revision=revisions[0],
        negotiation_script=scripts[0],
        fallback_strategy=OFFLINE_FALLBACK_BY_LAW.get(final_ids[0], ""),
    )


def review_offline_demo(
    text: str,
    *,
    title: str | None,
    category: ContractCategory,
    role: UserRole,
    corpus: LawCorpus,
    retriever: HybridRetriever,
) -> ReviewResult:
    started = time.perf_counter()
    normalized = normalize_text(text)

    # Check if text matches a built-in curated sample verbatim
    raw_samples = json.loads(DEFAULT_SAMPLES_PATH.read_text(encoding="utf-8"))
    for sample in raw_samples["contracts"]:
        if normalize_text(sample["text"]) == normalized and role in ("auto", sample["role"]):
            hydrated_all = load_samples(corpus)["contracts"]
            for hc in hydrated_all:
                if hc["sample_id"] == sample["sample_id"]:
                    return ReviewResult.model_validate(hc["preset_review"])

    eff_cat, eff_role, _ = infer_contract_context(normalized, category, role)
    clauses = split_clauses(normalized)
    raw_risks: list[RawLLMRiskItem] = []
    allowed_ids: set[str] = set()

    for clause in clauses:
        hits = retriever.retrieve(clause.text, category=eff_cat, role=eff_role, top_k=5)
        for h in hits:
            allowed_ids.add(h.law.law_id)
        screened = screen_clause_offline(
            clause, category=eff_cat, role=eff_role, corpus=corpus, retriever=retriever
        )
        if screened is not None:
            for lid in screened.cited_law_ids:
                allowed_ids.add(lid)
            raw_risks.append(screened)

    report = verify_and_hydrate_risks(
        raw_risks=raw_risks,
        clauses=clauses,
        allowed_law_ids=allowed_ids,
        corpus=corpus,
        role=eff_role,
    )
    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    return ReviewResult(
        contract_title=(title or "").strip() or "自定义合同（离线初筛）",
        effective_category=eff_cat,
        effective_role=eff_role,
        role_notice=INTERN_ROLE_NOTICE if eff_role == "intern" else None,
        disclaimer=STANDARD_DISCLAIMER,
        key_facts=extract_key_facts(normalized, eff_cat),
        clauses=clauses,
        risks=report.verified_risks,
        summary=build_review_summary(clauses, report.verified_risks),
        stats=ReviewStats(
            duration_ms=elapsed_ms,
            clause_count=len(clauses),
            retrieved_laws_count=len(allowed_ids),
            hallucinations_blocked=report.hallucinations_blocked,
            analysis_source="offline_demo",
            retrieval_engine=retriever.engine_label(),
            model_used="offline-rule-screener",
        ),
    )


def diff_offline_demo(
    old_text: str,
    new_text: str,
    *,
    category: ContractCategory,
    role: UserRole,
    corpus: LawCorpus,
    retriever: HybridRetriever,
) -> DiffResult:
    eff_cat, eff_role, _ = infer_contract_context(new_text, category, role)
    raw_diffs = compute_substantive_diffs(old_text, new_text)
    ignored = count_ignored_noise_clauses(old_text, new_text)

    changes: list[DiffChangeItem] = []
    high_cnt = 0
    for d in raw_diffs:
        probe_text = d.new_text or d.old_text
        pseudo_clause = ClauseItem(
            clause_id=d.diff_id,
            title=d.clause_title,
            text=probe_text,
            start_char=0,
            end_char=len(probe_text),
        )
        hits = retriever.retrieve(probe_text, category=eff_cat, role=eff_role, top_k=5)
        allowed = {h.law.law_id for h in hits}
        screened = screen_clause_offline(
            pseudo_clause, category=eff_cat, role=eff_role, corpus=corpus, retriever=retriever
        )
        if screened:
            for lid in screened.cited_law_ids:
                allowed.add(lid)
            citations, _ = hydrate_law_ids(screened.cited_law_ids, allowed, corpus, eff_role)
            risk_level = screened.risk_level
            if risk_level == "high":
                high_cnt += 1
            summary_text = f"对方改动引入了【{screened.title}】风险：{screened.plain_explanation}"
            tip = screened.negotiation_script
        else:
            top_ids = [hits[0].law.law_id] if hits and hits[0].vector_score >= 0.25 else []
            citations, _ = hydrate_law_ids(top_ids, allowed, corpus, eff_role)
            risk_level = "medium" if d.change_type != "removed" else "low"
            summary_text = "检测到条款实质文字改动，请重点核对数字、期限、金额与责任主体是否向不利于你的一侧倾斜。"
            tip = "请先与对方确认本次修改的具体原因，并要求把不利变动改回初版约定。"

        changes.append(
            DiffChangeItem(
                diff_id=d.diff_id,
                change_type=d.change_type,  # type: ignore[arg-type]
                clause_title=d.clause_title,
                old_text=d.old_text,
                new_text=d.new_text,
                tokens=d.tokens,
                risk_level=risk_level,
                risk_summary=summary_text,
                negotiation_tip=tip,
                citation_status="verified" if citations else "general_fairness_notice",
                citations=citations,
            )
        )

    if not changes:
        alert = "两版合同除空格/标点排版外未检测到实质条款改动。"
    elif high_cnt > 0:
        alert = f"警报！共抓出 {len(changes)} 处实质变动，其中 {high_cnt} 处暗藏高危违法/霸王条款，切勿直接签字！"
    else:
        alert = f"共抓出 {len(changes)} 处实质条款改动，请逐条核对后再签署。"

    return DiffResult(
        effective_category=eff_cat,
        effective_role=eff_role,
        role_notice=INTERN_ROLE_NOTICE if eff_role == "intern" else None,
        substantive_change_count=len(changes),
        ignored_noise_count=ignored,
        changes=changes,
        overall_alert=alert,
        analysis_source="offline_demo",
        disclaimer=STANDARD_DISCLAIMER,
    )


def followup_offline_demo(
    req: FollowUpRequest,
    *,
    corpus: LawCorpus,
    retriever: HybridRetriever,
) -> FollowUpResponse:
    context_text = "\n".join(c.text for c in req.clauses) + "\n" + req.question
    eff_cat, eff_role, _ = infer_contract_context(context_text, req.contract_type, req.user_role)
    hits = retriever.retrieve(
        req.question,
        category=eff_cat,
        role=eff_role,
        top_k=3,
    )
    allowed = {h.law.law_id for h in hits}
    top_ids = [h.law.law_id for h in hits[:2] if h.rrf_score > 0]
    citations, _ = hydrate_law_ids(top_ids, allowed, corpus, eff_role)

    if citations:
        lines = [
            f"针对你的问题，已从现行中国官方成文法库检索到 {len(citations)} 条最直接依据："
        ]
        for idx, c in enumerate(citations, start=1):
            lines.append(f"{idx}. {c.law_name}{c.article}：{c.plain_summary}")
        lines.append(
            "实操建议：沟通时保留微信文字或录音留痕，坚持要求按现行法规修改合同再签字；如需针对当前具体条款定制多轮谈判策略，可切换至「在线 AI」模式。"
        )
        answer = "\n".join(lines)
        status = "verified"
    else:
        answer = (
            "当前离线演示模式暂未在内置全国成文法库中命中精确法条，建议切换到「在线 AI」获得更细致的个案解答，"
            "或直接免费拨打 12348 公共法律服务热线咨询当地执业律师。"
        )
        status = "general_fairness_notice"

    return FollowUpResponse(
        answer=answer,
        citation_status=status,
        citations=citations,
        hallucinations_blocked=0,
        analysis_source="offline_demo",
        disclaimer=STANDARD_DISCLAIMER,
    )
