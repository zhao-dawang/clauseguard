from __future__ import annotations

import logging
import math
import re
import time
from collections import Counter
from typing import Literal

import httpx
import jieba
import numpy as np
from rank_bm25 import BM25Okapi

from app.config import Settings
from app.rag.corpus import LawCorpus
from app.schemas import ContractCategory, LawEntry, RetrievedLaw, UserRole

jieba.setLogLevel(logging.ERROR)

LEGAL_TERMS = [
    "格式条款",
    "违约金",
    "竞业限制",
    "经济补偿",
    "试用期",
    "服务期",
    "社会保险费",
    "五险一金",
    "非居住空间",
    "住房租赁",
    "租赁备案",
    "优先承租权",
    "买卖不破租赁",
    "无固定期限",
    "二倍工资",
    "两倍工资",
    "书面劳动合同",
    "商业秘密",
    "在职期间",
    "预付款",
    "预付式消费",
    "培训贷",
    "居民身份证",
    "提灯定损",
    "二房东",
    "断水断电",
    "末位淘汰",
    "押一付三",
    "概不退费",
    "最终解释权",
]

for _term in LEGAL_TERMS:
    jieba.add_word(_term)

STOPWORDS = {
    "的",
    "了",
    "和",
    "与",
    "或",
    "及",
    "等",
    "在",
    "为",
    "对",
    "由",
    "向",
    "把",
    "被",
    "将",
    "该",
    "本",
    "其",
    "之",
    "所",
    "以",
    "于",
    "而",
    "但",
    "且",
    "如",
    "若",
    "则",
    "应当",
    "可以",
    "甲方",
    "乙方",
    "双方",
    "协议",
    "合同",
    "每月",
    "每年",
    "每日",
    "公司",
    "员工",
    "规定",
    "按照",
    "或者",
    "下列",
    "情形",
    "之一",
    "有关",
    "人民",
    "法院",
    "依法",
    "予以",
    "支持",
    "请求",
    "约定",
}

# Everyday colloquial / fresh-grad phrasing mapped to statutory concept tokens
COLLOQUIAL_CONCEPT_MAP: list[tuple[tuple[str, ...], str]] = [
    (("五险一金", "社保补贴", "放弃社保", "不买社保", "不缴社保", "不交社保", "社保折现"), "社会保险费 承诺无需缴纳社会保险费 约定无效"),
    (("隔断", "阳台", "储藏室", "地下室", "厨房改", "车库", "群租"), "非居住空间 单独出租 居住 住房租赁条例"),
    (("提灯定损", "找茬扣押金", "正常损耗", "自然磨损", "不退押金", "没收押金", "押一付三"), "收取押金 扣减押金 返还时间 无正当理由"),
    (("断水断电", "换锁", "换门锁", "清场", "赶人", "扔行李", "暴力赶走"), "暴力 威胁 非法方式 迫使承租人 腾退租赁住房"),
    (("偷开门", "备用钥匙", "随时看房", "查房", "私自进屋", "未经同意进入"), "不得擅自进入租赁住房 承租人同意 出示权属证书"),
    (("不给备案", "备案收费", "公积金提取", "居住证", "房产证不给看"), "住房租赁合同备案 不得收取任何费用 承租人可以办理备案"),
    (("卖房赶人", "房子卖了", "把房子卖了", "无条件搬走", "换房东", "产权变更"), "所有权变动 不影响租赁合同的效力 买卖不破租赁 占有期限 租赁物"),
    (("坏了自费修", "家电维修", "水管漏水", "空调坏", "自然老化", "维修费全担"), "出租人应当履行租赁物的维修义务 自行维修 减少租金"),
    (("二房东", "转租", "私下转租"), "经出租人同意 转租给第三人 解除合同"),
    (("试岗无薪", "试用期打折", "试用期发一半", "试用期70%", "试用期60%", "试用期工资低"), "试用期的工资 不得低于百分之八十 最低工资标准"),
    (("试用期太长", "延长试用期", "半年试用期", "一年合同试用期", "只签试用期"), "劳动合同期限 试用期不得超过 只能约定一次 试用期不成立"),
    (("压身份证", "交毕业证", "收押金", "风险保证金", "工服押金", "入职收费"), "不得扣押居民身份证 担保 收取财物 责令限期退还 罚款"),
    (("不签合同", "转正再签", "口头入职", "没签书面合同"), "订立书面劳动合同 用工之日起一个月 二倍工资 两倍工资"),
    (("辞职赔钱", "离职辞职", "提前离职", "未满一年赔", "不满一年提前离职", "离职罚款", "辞职违约金"), "除本法第二十二条和第二十三条规定的情形外 不得与劳动者约定由劳动者承担违约金 第二十五条 劳动者承担违约金"),
    (("岗前培训费", "入职培训赔钱", "培养费", "带教费"), "专项培训费用 专业技术培训 服务期 未履行部分分摊"),
    (("不批不准走", "提前60天辞职", "提前90天离职", "卡离职"), "提前三十日 书面形式通知 试用期内提前三日 解除劳动合同"),
    (("末位淘汰", "随便辞退", "无偿解雇", "单方开除"), "违反本法规定解除 二倍 赔偿金 经济补偿标准"),
    (("拖欠工资", "克扣工资", "发不出工资", "不发薪水"), "未及时足额支付劳动报酬 解除劳动合同 经济补偿"),
    (("基层签竞业", "全员竞业", "所有互联网公司", "全行业禁止", "没接触机密"), "未知悉接触商业秘密 竞业限制条款不生效 超过合理比例部分无效"),
    (("竞业不给钱", "工资含竞业", "竞业无补偿", "没写竞业补偿"), "竞业限制期限内按月给予经济补偿 十二个月平均工资30%"),
    (("竞业3年", "竞业5年", "竞业期限超长"), "竞业限制期限 不得超过二年 高级管理人员"),
    (("中途取消竞业", "随时解除竞业"), "解除竞业限制协议 额外支付三个月 经济补偿"),
    (("边上班边兼职同行", "在职做竞品", "在职竞业"), "在职期间竞业限制条款 未支付经济补偿"),
    (("培训贷", "先学后付", "健身房跑路", "搬店不退卡", "充值不退", "课缩水"), "预付款 书面合同 退还预付款 停业 迁移服务场所 余额"),
    (("概不退费", "最终解释权", "一经售出", "霸王条款", "不准起诉"), "格式条款 排除或者限制消费者权利 减轻或者免除责任 无效 提示说明"),
    (("人身安全自负", "受伤概不负责", "工伤自理", "安全事故无关"), "造成对方人身损害 免责条款无效 故意或者重大过失"),
    (("高额违约金", "赔三个月房租", "天价违约金", "双重违约金"), "违约金过分高于造成的损失 适当减少"),
    (("加班费免除", "自愿放弃加班", "无偿加班", "任意降薪"), "免除自己的法定责任 排除劳动者权利 劳动合同无效"),
]


def _tokenize_bm25(text: str) -> list[str]:
    tokens = []
    for tok in jieba.lcut(text.lower()):
        cleaned = re.sub(r"[^\u4e00-\u9fff0-9a-zA-Z]+", "", tok)
        if not cleaned or cleaned in STOPWORDS:
            continue
        if len(cleaned) == 1 and not cleaned.isdigit():
            continue
        tokens.append(cleaned)
    return tokens or ["合同"]


def _extract_char_ngrams(text: str) -> Counter[str]:
    compact = re.sub(r"[^\u4e00-\u9fff0-9a-zA-Z]+", "", text.lower())
    counts: Counter[str] = Counter()
    for n in (2, 3):
        for i in range(max(0, len(compact) - n + 1)):
            counts[compact[i : i + n]] += 1
    for tok in _tokenize_bm25(text):
        counts[f"w:{tok}"] += 2
    return counts


def _expand_colloquial_query(query: str) -> str:
    additions: list[str] = []
    lowered = query.lower()
    for triggers, expanded in COLLOQUIAL_CONCEPT_MAP:
        if any(trigger in lowered for trigger in triggers):
            additions.append(expanded)
    if not additions:
        return query
    return f"{query} {' '.join(additions)}"


class HybridRetriever:
    """Dual-channel Hybrid RAG Retriever (BM25 + Pluggable/Local Semantic Vector + RRF)."""

    RRF_K = 60

    def __init__(self, corpus: LawCorpus, settings: Settings | None = None) -> None:
        self._corpus = corpus
        self._settings = settings
        self._laws: list[LawEntry] = corpus.all_laws()

        # Sparse BM25 index over statutory legal wording (title + official text)
        self._bm25_docs = [
            _tokenize_bm25(f"{law.law_name} {law.article} {law.official_text}")
            for law in self._laws
        ]
        self._bm25 = BM25Okapi(self._bm25_docs)

        # Local semantic TF-IDF index over enriched statutory + plain + red-flag corpus
        semantic_texts = [
            f"{law.law_name} {law.article} {law.official_text} {law.plain_summary} {' '.join(law.risk_patterns)} {law.scope_note}"
            for law in self._laws
        ]
        self._vocab: dict[str, int] = {}
        doc_counters = [_extract_char_ngrams(t) for t in semantic_texts]
        df: Counter[str] = Counter()
        for counter in doc_counters:
            for feat in counter:
                df[feat] += 1
        self._vocab = {feat: idx for idx, feat in enumerate(sorted(df.keys()))}
        n_docs = len(self._laws)
        self._idf = np.array(
            [math.log((n_docs + 1) / (df[feat] + 1)) + 1.0 for feat in sorted(df.keys())],
            dtype=np.float32,
        )
        self._local_matrix = np.zeros((n_docs, len(self._vocab)), dtype=np.float32)
        for row_idx, counter in enumerate(doc_counters):
            for feat, cnt in counter.items():
                col_idx = self._vocab[feat]
                self._local_matrix[row_idx, col_idx] = (1.0 + math.log(cnt)) * self._idf[col_idx]
            norm = float(np.linalg.norm(self._local_matrix[row_idx]))
            if norm > 0:
                self._local_matrix[row_idx] /= norm

        self._remote_matrix: np.ndarray | None = None
        self._remote_retry_after: float = 0.0

    def _remote_embedding_configured(self) -> bool:
        return bool(
            self._settings
            and self._settings.embedding_api_key.strip()
            and self._settings.embedding_base_url.strip()
            and self._settings.embedding_model.strip()
            and time.monotonic() >= self._remote_retry_after
        )

    def engine_label(self) -> str:
        if self._remote_embedding_configured():
            return f"BM25 + Remote Embedding ({self._settings.embedding_model}) + RRF"  # type: ignore[union-attr]
        return "BM25 + Local Semantic Vector (RRF)"

    def _embed_remote(self, texts: list[str]) -> np.ndarray | None:
        if not self._remote_embedding_configured() or self._settings is None:
            return None
        url = self._settings.embedding_base_url.rstrip("/") + "/embeddings"
        headers = {
            "Authorization": f"Bearer {self._settings.embedding_api_key.strip()}",
            "Content-Type": "application/json",
        }
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.post(
                    url,
                    headers=headers,
                    json={"model": self._settings.embedding_model.strip(), "input": texts},
                )
                resp.raise_for_status()
                payload = resp.json()
            vectors = [item["embedding"] for item in sorted(payload["data"], key=lambda x: x["index"])]
            arr = np.array(vectors, dtype=np.float32)
            norms = np.linalg.norm(arr, axis=1, keepdims=True)
            norms = np.where(norms == 0, 1.0, norms)
            return arr / norms
        except Exception:
            # 60-second backoff instead of permanent lockout on transient network blip
            self._remote_retry_after = time.monotonic() + 60.0
            return None

    def _local_vector_scores(self, query: str) -> np.ndarray:
        expanded = _expand_colloquial_query(query)
        counter = _extract_char_ngrams(expanded)
        vec = np.zeros(len(self._vocab), dtype=np.float32)
        for feat, cnt in counter.items():
            col_idx = self._vocab.get(feat)
            if col_idx is not None:
                vec[col_idx] = (1.0 + math.log(cnt)) * self._idf[col_idx]
        norm = float(np.linalg.norm(vec))
        if norm > 0:
            vec /= norm
        return self._local_matrix @ vec

    def _semantic_scores(self, query: str) -> np.ndarray:
        if self._remote_embedding_configured():
            if self._remote_matrix is None:
                corpus_texts = [
                    f"{law.law_name}{law.article}：{law.official_text} {law.plain_summary}"
                    for law in self._laws
                ]
                self._remote_matrix = self._embed_remote(corpus_texts)
            if self._remote_matrix is not None:
                q_vec = self._embed_remote([query])
                if q_vec is not None:
                    return self._remote_matrix @ q_vec[0]
        return self._local_vector_scores(query)

    def retrieve(
        self,
        query: str,
        *,
        category: ContractCategory = "auto",
        role: UserRole = "auto",
        top_k: int = 5,
        strategy: Literal["hybrid", "bm25", "vector"] = "hybrid",
    ) -> list[RetrievedLaw]:
        if not query.strip():
            return []

        bm25_raw = np.array(self._bm25.get_scores(_tokenize_bm25(query)), dtype=np.float32)
        vec_raw = self._semantic_scores(query)

        # Apply deterministic role hard-filter first
        allowed_indices = [
            idx for idx, law in enumerate(self._laws) if self._corpus.is_allowed_for_role(law, role)
        ]
        if not allowed_indices:
            return []

        bm25_order = sorted(allowed_indices, key=lambda i: (-float(bm25_raw[i]), i))
        vec_order = sorted(allowed_indices, key=lambda i: (-float(vec_raw[i]), i))

        bm25_rank_map = {idx: rank for rank, idx in enumerate(bm25_order, start=1)}
        vec_rank_map = {idx: rank for rank, idx in enumerate(vec_order, start=1)}

        scored: list[RetrievedLaw] = []
        for idx in allowed_indices:
            law = self._laws[idx]
            b_rank = bm25_rank_map[idx]
            v_rank = vec_rank_map[idx]
            b_score = float(bm25_raw[idx])
            v_score = float(vec_raw[idx])

            if strategy == "bm25":
                fused = b_score
            elif strategy == "vector":
                fused = v_score
            else:
                # Dual-channel Reciprocal Rank Fusion (BM25 + Semantic Vector).
                # Only grant RRF credit to channels with positive signal so zero-match
                # documents do not receive arbitrary tie-break ranks.
                bm25_rrf = (0.9 / (self.RRF_K + b_rank)) if b_score > 0 else 0.0
                vec_rrf = (1.5 / (self.RRF_K + v_rank)) if v_score > 0 else 0.0
                # Include scaled cosine confidence so high-precision semantic hits overcome noisy single-token BM25 matches
                fused = bm25_rrf + vec_rrf + (0.045 * max(0.0, v_score))
                if category not in ("auto", "general") and category in law.categories and fused > 0:
                    fused += 0.002

            scored.append(
                RetrievedLaw(
                    law=law,
                    bm25_score=round(b_score, 4),
                    vector_score=round(v_score, 4),
                    rrf_score=round(fused, 6),
                    bm25_rank=b_rank,
                    vector_rank=v_rank,
                )
            )

        scored.sort(key=lambda item: (-item.rrf_score, item.vector_rank, item.bm25_rank))
        return scored[: max(1, min(top_k, len(scored)))]
