from __future__ import annotations

import asyncio
import json
import re
import time
from collections.abc import Awaitable, Callable
from typing import Any

from openai import AsyncOpenAI

from app.config import Settings
from app.llm.demo_fallback import (
    build_review_summary,
    diff_offline_demo,
    followup_offline_demo,
    review_offline_demo,
)
from app.llm.prompts import (
    INTERN_ROLE_NOTICE,
    STANDARD_DISCLAIMER,
    build_diff_prompts,
    build_followup_prompts,
    build_repair_prompts,
    build_review_prompts,
)
from app.rag.corpus import LawCorpus
from app.rag.diff_engine import compute_substantive_diffs, count_ignored_noise_clauses
from app.rag.fact_extractor import extract_key_facts
from app.rag.parser import infer_contract_context, split_clauses
from app.rag.retriever import HybridRetriever
from app.rag.verifier import RawLLMRiskItem, hydrate_law_ids, verify_and_hydrate_risks
from app.schemas import (
    ClauseItem,
    ContractCategory,
    DiffChangeItem,
    DiffResult,
    FollowUpRequest,
    FollowUpResponse,
    LawEntry,
    ReviewResult,
    ReviewStats,
    RiskItem,
    UserRole,
)

StageCallback = Callable[[str, str], Awaitable[None]]

BATCH_SIZE = 25


class LLMServiceError(Exception):
    """Sanitized, user-friendly LLM invocation error (never leaks API secrets)."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if fence:
        return fence.group(1).strip()
    return text


def _sanitize_error_message(exc: Exception, secret_key: str) -> LLMServiceError:
    raw = str(exc)
    if secret_key and secret_key in raw:
        raw = raw.replace(secret_key, "***")
    raw = re.sub(r"sk-[A-Za-z0-9_\-]{6,}", "***", raw)
    lowered = raw.lower()

    if "401" in lowered or "unauthorized" in lowered or "invalid_api_key" in lowered or "authentication" in lowered:
        return LLMServiceError(
            "在线大模型 API 密钥无效或已过期，请检查服务端 .env 中的 AI_API_KEY；您也可点击一键切换「离线演示模式」继续体验。",
            status_code=502,
        )
    if "402" in lowered or "insufficient" in lowered or "balance" in lowered or "quota" in lowered:
        return LLMServiceError(
            "大模型账户余额不足或配额已用完，请充值后再试，或先切换「离线演示模式」体验全部功能。",
            status_code=502,
        )
    if "429" in lowered or "rate" in lowered:
        return LLMServiceError(
            "上游大模型接口请求过于频繁，请稍等片刻重试，或先切换「离线演示模式」体验。",
            status_code=429,
        )
    if "timeout" in lowered or "timed out" in lowered:
        return LLMServiceError(
            "在线 AI 审阅响应超时，请稍后重试，或切换「离线演示模式」即时初筛。",
            status_code=504,
        )
    return LLMServiceError(
        "在线 AI 服务暂时不可用，请检查网络或配置后重试；您可随时切换「离线演示模式」流畅体验。",
        status_code=502,
    )


class ContractReviewService:
    """Orchestrates parsing, Hybrid RAG retrieval, LLM review/batching, and strict law verification."""

    def __init__(
        self,
        corpus: LawCorpus,
        retriever: HybridRetriever,
        settings: Settings,
    ) -> None:
        self._corpus = corpus
        self._retriever = retriever
        self._settings = settings
        self._openai_client: AsyncOpenAI | None = None

    def _get_openai_client(self) -> AsyncOpenAI:
        if self._openai_client is None:
            self._openai_client = AsyncOpenAI(
                api_key=self._settings.ai_api_key.strip(),
                base_url=self._settings.ai_base_url.strip(),
                timeout=self._settings.llm_timeout_seconds,
            )
        return self._openai_client

    async def aclose(self) -> None:
        if self._openai_client is not None:
            await self._openai_client.close()
            self._openai_client = None

    async def _raw_openai_request(
        self, system_prompt: str, user_prompt: str
    ) -> tuple[str, int | None, int | None]:
        client = self._get_openai_client()
        resp = await client.chat.completions.create(
            model=self._settings.ai_model.strip(),
            temperature=0.1,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        )
        content = resp.choices[0].message.content or "{}"
        prompt_tokens = resp.usage.prompt_tokens if resp.usage else None
        completion_tokens = resp.usage.completion_tokens if resp.usage else None
        return content, prompt_tokens, completion_tokens

    async def _call_llm_json(
        self, system_prompt: str, user_prompt: str
    ) -> tuple[str, int | None, int | None]:
        try:
            return await self._raw_openai_request(system_prompt, user_prompt)
        except LLMServiceError:
            raise
        except Exception as exc:
            raise _sanitize_error_message(exc, self._settings.ai_api_key) from exc

    def _parse_raw_risks(self, content: str) -> list[RawLLMRiskItem]:
        cleaned = _strip_json_fences(content)
        data: Any = json.loads(cleaned)
        items = data.get("risks", []) if isinstance(data, dict) else []
        parsed: list[RawLLMRiskItem] = []
        for item in items:
            if isinstance(item, dict):
                try:
                    parsed.append(RawLLMRiskItem.model_validate(item))
                except Exception:
                    continue
        return parsed

    async def review_contract(
        self,
        text: str,
        *,
        title: str | None = None,
        contract_type: ContractCategory = "auto",
        user_role: UserRole = "auto",
        demo_mode: bool = False,
        on_stage: StageCallback | None = None,
    ) -> ReviewResult:
        async def emit(stage: str, message: str) -> None:
            if on_stage is not None:
                await on_stage(stage, message)

        use_demo = demo_mode or not self._settings.online_ready
        if use_demo:
            await emit("parsing", "正在解析合同结构并智能切分条款...")
            await emit("retrieving", "正在双路混合检索现行中国官方成文法库...")
            await emit("analyzing", "正在执行离线防坑规则与样本核验...")
            result = review_offline_demo(
                text,
                title=title,
                category=contract_type,
                role=user_role,
                corpus=self._corpus,
                retriever=self._retriever,
            )
            await emit("verifying", "已完成法条 ID 白名单校验与官方原文回填")
            return result

        started = time.perf_counter()
        await emit("parsing", "正在内存中解析合同并切分条款（不落盘）...")
        eff_cat, eff_role, _ = infer_contract_context(text, contract_type, user_role)
        clauses = split_clauses(text, max_chars=self._settings.max_text_chars)

        await emit("retrieving", f"已拆解 {len(clauses)} 条条款，正在双路混合检索现行官方成文法...")
        clause_candidates: dict[str, list[LawEntry]] = {}
        session_law_map: dict[str, LawEntry] = {}
        for clause in clauses:
            hits = await asyncio.to_thread(
                self._retriever.retrieve,
                clause.text,
                category=eff_cat,
                role=eff_role,
                top_k=5,
            )
            clause_candidates[clause.clause_id] = [h.law for h in hits]
            for h in hits:
                session_law_map[h.law.law_id] = h.law

        allowed_law_ids = set(session_law_map.keys())
        total_prompt_tokens = 0
        total_completion_tokens = 0
        total_blocked = 0
        merged_risks: list[RiskItem] = []

        batches = [clauses[i : i + BATCH_SIZE] for i in range(0, len(clauses), BATCH_SIZE)]
        await emit(
            "analyzing",
            f"命中 {len(session_law_map)} 条现行法规，正在由 AI 深度排查侵害权益条款"
            + (f"（长合同自动分 {len(batches)} 批审查）..." if len(batches) > 1 else "..."),
        )

        for batch in batches:
            batch_law_map: dict[str, LawEntry] = {}
            for c in batch:
                for law in clause_candidates.get(c.clause_id, []):
                    batch_law_map[law.law_id] = law
            batch_laws = list(batch_law_map.values())
            sys_p, usr_p = build_review_prompts(batch, batch_laws, eff_role)
            raw_content, p_tok, c_tok = await self._call_llm_json(sys_p, usr_p)
            total_prompt_tokens += p_tok or 0
            total_completion_tokens += c_tok or 0

            try:
                raw_risks = self._parse_raw_risks(raw_content)
            except Exception as exc:
                raise LLMServiceError(
                    "AI 返回结果格式异常，请稍后重试或切换「离线演示模式」。",
                    status_code=502,
                ) from exc

            await emit("verifying", "正在执行法条 ID 白名单防幻觉硬校验与官方原文回填...")
            report = verify_and_hydrate_risks(
                raw_risks=raw_risks,
                clauses=batch,
                allowed_law_ids=allowed_law_ids,
                corpus=self._corpus,
                role=eff_role,
            )
            total_blocked += report.hallucinations_blocked

            # Single targeted repair retry strictly on affected clauses with blocked/missing citations
            risks_by_cid: dict[str, RiskItem] = {r.clause_id: r for r in report.verified_risks}
            if report.clauses_needing_repair and report.blocked_law_ids:
                repair_clause_objs = [
                    c for c in batch if c.clause_id in set(report.clauses_needing_repair)
                ]
                repair_law_map: dict[str, LawEntry] = {}
                for c in repair_clause_objs:
                    for law in clause_candidates.get(c.clause_id, []):
                        repair_law_map[law.law_id] = law
                rep_sys, rep_usr = build_repair_prompts(
                    repair_clause_objs,
                    report.blocked_law_ids,
                    list(repair_law_map.values()),
                )
                try:
                    rep_raw, rp_tok, rc_tok = await self._call_llm_json(rep_sys, rep_usr)
                    total_prompt_tokens += rp_tok or 0
                    total_completion_tokens += rc_tok or 0
                    repaired_items = self._parse_raw_risks(rep_raw)
                    rep_report = verify_and_hydrate_risks(
                        raw_risks=repaired_items,
                        clauses=repair_clause_objs,
                        allowed_law_ids=allowed_law_ids,
                        corpus=self._corpus,
                        role=eff_role,
                    )
                    total_blocked += rep_report.hallucinations_blocked
                    for fixed_item in rep_report.verified_risks:
                        risks_by_cid[fixed_item.clause_id] = fixed_item
                except Exception:
                    # Keep the already-safe downgraded items from pass 1 (never leak unverified laws)
                    pass

            for c in batch:
                if c.clause_id in risks_by_cid:
                    merged_risks.append(risks_by_cid[c.clause_id])

        elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
        return ReviewResult(
            contract_title=(title or "").strip() or "自定义合同审阅报告",
            effective_category=eff_cat,
            effective_role=eff_role,
            role_notice=INTERN_ROLE_NOTICE if eff_role == "intern" else None,
            disclaimer=STANDARD_DISCLAIMER,
            key_facts=extract_key_facts(text, eff_cat),
            clauses=clauses,
            risks=merged_risks,
            summary=build_review_summary(clauses, merged_risks),
            stats=ReviewStats(
                duration_ms=elapsed_ms,
                clause_count=len(clauses),
                retrieved_laws_count=len(session_law_map),
                hallucinations_blocked=total_blocked,
                analysis_source="online_ai",
                retrieval_engine=self._retriever.engine_label(),
                model_used=self._settings.ai_model,
                prompt_tokens=total_prompt_tokens or None,
                completion_tokens=total_completion_tokens or None,
            ),
        )

    async def diff_contracts(
        self,
        old_text: str,
        new_text: str,
        *,
        contract_type: ContractCategory = "auto",
        user_role: UserRole = "auto",
        demo_mode: bool = False,
    ) -> DiffResult:
        if demo_mode or not self._settings.online_ready:
            return diff_offline_demo(
                old_text,
                new_text,
                category=contract_type,
                role=user_role,
                corpus=self._corpus,
                retriever=self._retriever,
            )

        eff_cat, eff_role, _ = infer_contract_context(new_text, contract_type, user_role)
        raw_diffs = compute_substantive_diffs(old_text, new_text)
        ignored = count_ignored_noise_clauses(old_text, new_text)
        if not raw_diffs:
            return DiffResult(
                effective_category=eff_cat,
                effective_role=eff_role,
                role_notice=INTERN_ROLE_NOTICE if eff_role == "intern" else None,
                substantive_change_count=0,
                ignored_noise_count=ignored,
                changes=[],
                overall_alert="两版合同除空格/标点排版外未检测到实质条款改动。",
                analysis_source="online_ai",
                disclaimer=STANDARD_DISCLAIMER,
            )

        law_map: dict[str, LawEntry] = {}
        payload = []
        for d in raw_diffs:
            hits = await asyncio.to_thread(
                self._retriever.retrieve,
                d.new_text or d.old_text,
                category=eff_cat,
                role=eff_role,
                top_k=5,
            )
            for h in hits:
                law_map[h.law.law_id] = h.law
            payload.append(
                {
                    "diff_id": d.diff_id,
                    "change_type": d.change_type,
                    "clause_title": d.clause_title,
                    "old_text": d.old_text,
                    "new_text": d.new_text,
                }
            )

        sys_p, usr_p = build_diff_prompts(payload, list(law_map.values()))
        raw_content, _, _ = await self._call_llm_json(sys_p, usr_p)
        try:
            parsed = json.loads(_strip_json_fences(raw_content))
            if not isinstance(parsed, dict):
                raise ValueError("Expected JSON object")
        except Exception as exc:
            raise LLMServiceError(
                "AI 对比结果格式异常，请稍后重试或切换「离线演示模式」。",
                status_code=502,
            ) from exc
        raw_changes = parsed.get("changes", [])
        by_id = {
            item["diff_id"]: item
            for item in (raw_changes if isinstance(raw_changes, list) else [])
            if isinstance(item, dict) and "diff_id" in item
        }
        allowed = set(law_map.keys())
        changes: list[DiffChangeItem] = []
        high_cnt = 0
        for d in raw_diffs:
            ai_item = by_id.get(d.diff_id, {})
            raw_ids = ai_item.get("cited_law_ids", []) if isinstance(ai_item, dict) else []
            citations, _ = hydrate_law_ids(raw_ids, allowed, self._corpus, eff_role)
            lvl = ai_item.get("risk_level", "medium")
            if lvl not in ("high", "medium", "low"):
                lvl = "medium"
            if lvl == "high":
                high_cnt += 1
            changes.append(
                DiffChangeItem(
                    diff_id=d.diff_id,
                    change_type=d.change_type,  # type: ignore[arg-type]
                    clause_title=d.clause_title,
                    old_text=d.old_text,
                    new_text=d.new_text,
                    tokens=d.tokens,
                    risk_level=lvl,
                    risk_summary=str(ai_item.get("risk_summary", "条款发生实质变动，请仔细核对。")),
                    negotiation_tip=str(ai_item.get("negotiation_tip", "建议向对方确认修改原因并保留初版公平约定。")),
                    citation_status="verified" if citations else "general_fairness_notice",
                    citations=citations,
                )
            )

        alert = (
            f"警报！共抓出 {len(changes)} 处实质变动，其中 {high_cnt} 处暗藏高危陷阱，建议先谈改再签！"
            if high_cnt > 0
            else f"共抓出 {len(changes)} 处实质条款变动，请逐条核对后再签署。"
        )
        return DiffResult(
            effective_category=eff_cat,
            effective_role=eff_role,
            role_notice=INTERN_ROLE_NOTICE if eff_role == "intern" else None,
            substantive_change_count=len(changes),
            ignored_noise_count=ignored,
            changes=changes,
            overall_alert=alert,
            analysis_source="online_ai",
            disclaimer=STANDARD_DISCLAIMER,
        )

    async def extract_text_from_images(self, images: list[str]) -> str:
        """Transcribe verbatim contract clauses from photographed pages via OpenAI-compatible Vision API."""
        client = self._get_openai_client()
        vision_model = self._settings.ai_vision_model.strip() or self._settings.ai_model.strip()
        content_parts: list[dict[str, Any]] = [
            {
                "type": "text",
                "text": (
                    "请逐字、忠实地转录以下合同照片中的全部文字内容，保持原有的条款编号和换行结构。"
                    "只输出识别出的合同原文，不要添加任何解释、点评或遗漏关键数字与违约条款。"
                ),
            }
        ]
        for img_url in images:
            content_parts.append({"type": "image_url", "image_url": {"url": img_url}})

        try:
            resp = await client.chat.completions.create(
                model=vision_model,
                temperature=0.0,
                messages=[{"role": "user", "content": content_parts}],  # type: ignore[list-item]
            )
            text = (resp.choices[0].message.content or "").strip()
            if not text:
                raise LLMServiceError(
                    "未能从照片中识别到清晰的合同文字，请重新对焦拍摄或在光线充足处重试。",
                    status_code=422,
                )
            return text
        except LLMServiceError:
            raise
        except Exception as exc:
            lowered = str(exc).lower()
            if "image" in lowered or "vision" in lowered or "multimodal" in lowered or "400" in lowered:
                raise LLMServiceError(
                    "当前配置的模型暂不支持图片识字，请在服务端 .env 配置支持识图的 AI_VISION_MODEL（如千问 VL / 智谱 GLM-4V / DeepSeek 识图模型），或先将合同文字复制粘贴进来审阅。",
                    status_code=422,
                ) from exc
            raise _sanitize_error_message(exc, self._settings.ai_api_key) from exc

    async def answer_followup(self, req: FollowUpRequest) -> FollowUpResponse:
        if req.demo_mode or not self._settings.online_ready:
            return followup_offline_demo(req, corpus=self._corpus, retriever=self._retriever)

        context_text = "\n".join(c.text for c in req.clauses) + "\n" + req.question
        eff_cat, eff_role, _ = infer_contract_context(context_text, req.contract_type, req.user_role)
        hits = await asyncio.to_thread(
            self._retriever.retrieve,
            req.question,
            category=eff_cat,
            role=eff_role,
            top_k=5,
        )
        law_map = {h.law.law_id: h.law for h in hits}
        for r in req.risks:
            for c in r.citations:
                entry = self._corpus.get(c.law_id)
                if entry and self._corpus.is_allowed_for_role(entry, eff_role):
                    law_map[entry.law_id] = entry

        summary_lines = [f"[{c.clause_id}] {c.title}: {c.text[:140]}" for c in req.clauses[:12]]
        sys_p, usr_p = build_followup_prompts(
            req.question,
            "\n".join(summary_lines) or "（未附完整原文，按用户追问直接检索现行法规回答）",
            list(law_map.values()),
            eff_role,
        )
        raw_content, _, _ = await self._call_llm_json(sys_p, usr_p)
        try:
            parsed = json.loads(_strip_json_fences(raw_content))
            if not isinstance(parsed, dict):
                raise ValueError("Expected JSON object")
        except Exception as exc:
            raise LLMServiceError(
                "AI 追问返回格式异常，请稍后重试或切换「离线演示模式」。",
                status_code=502,
            ) from exc
        answer = str(parsed.get("answer", "")).strip() or "暂未能生成有效答复，请换个问法重试。"
        raw_ids = parsed.get("cited_law_ids", [])
        citations, blocked = hydrate_law_ids(raw_ids, set(law_map.keys()), self._corpus, eff_role)

        return FollowUpResponse(
            answer=answer,
            citation_status="verified" if citations else "general_fairness_notice",
            citations=citations,
            hallucinations_blocked=len(blocked),
            analysis_source="online_ai",
            disclaimer=STANDARD_DISCLAIMER,
        )
