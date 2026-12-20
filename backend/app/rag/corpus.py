from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from app.schemas import ContractCategory, LawEntry, UserRole

DEFAULT_LAWS_PATH = Path(__file__).resolve().parents[2] / "data" / "laws.json"


class LawCorpus:
    """Verified current PRC statutory law corpus with role-boundary isolation."""

    def __init__(self, laws: list[LawEntry]) -> None:
        seen: set[str] = set()
        for law in laws:
            if law.law_id in seen:
                raise ValueError(f"Duplicate law_id in corpus: {law.law_id}")
            if not law.official_text.strip():
                raise ValueError(f"Empty official_text for law_id: {law.law_id}")
            if "《中华人民共和国合同法》" in law.law_name:
                raise ValueError(f"Abolished statute detected: {law.law_id}")
            seen.add(law.law_id)
        self._laws: list[LawEntry] = list(laws)
        self._by_id: dict[str, LawEntry] = {law.law_id: law for law in self._laws}

    @classmethod
    def from_json_file(cls, path: Path = DEFAULT_LAWS_PATH) -> "LawCorpus":
        raw = json.loads(path.read_text(encoding="utf-8"))
        entries = [LawEntry.model_validate(item) for item in raw]
        return cls(entries)

    def all_laws(self) -> list[LawEntry]:
        return list(self._laws)

    def get(self, law_id: str) -> LawEntry | None:
        return self._by_id.get(law_id)

    def is_allowed_for_role(self, law: LawEntry, role: UserRole) -> bool:
        if role == "auto":
            return True
        if role == "intern":
            # Hard-exclude formal labor law & labor dispute judicial interpretations
            # so student interns are never misled into formal employment claims.
            if "intern" in law.applicable_roles:
                return True
            return False
        if "all" in law.applicable_roles or role in law.applicable_roles:
            return True
        return False

    def filter_for_role(self, role: UserRole) -> list[LawEntry]:
        if role == "auto":
            return self.all_laws()
        return [law for law in self._laws if self.is_allowed_for_role(law, role)]

    def search(
        self,
        category: ContractCategory | str | None = None,
        q: str | None = None,
    ) -> list[LawEntry]:
        results = self._laws
        if category and category != "auto" and category != "all":
            results = [law for law in results if category in law.categories]
        if q and q.strip():
            term = q.strip().lower()
            filtered: list[LawEntry] = []
            for law in results:
                haystack = " ".join(
                    [
                        law.law_id,
                        law.law_name,
                        law.article,
                        law.official_text,
                        law.plain_summary,
                        law.scope_note,
                        " ".join(law.risk_patterns),
                    ]
                ).lower()
                if term in haystack:
                    filtered.append(law)
            results = filtered
        return list(results)


@lru_cache(maxsize=1)
def load_default_corpus() -> LawCorpus:
    return LawCorpus.from_json_file(DEFAULT_LAWS_PATH)
