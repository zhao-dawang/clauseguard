from __future__ import annotations

import difflib
import re
from pydantic import BaseModel, Field

from app.rag.parser import split_clauses
from app.schemas import DiffToken

NOISE_RE = re.compile(r"[\s,，.。;；:：!！?？、\"'“”‘’（）()\[\]【】《》—\-·]+")


class RawDiffItem(BaseModel):
    diff_id: str
    change_type: str  # "modified" | "added" | "removed"
    clause_title: str
    old_text: str
    new_text: str
    tokens: list[DiffToken] = Field(default_factory=list)


def _strip_noise(text: str) -> str:
    return NOISE_RE.sub("", text)


def _build_inline_tokens(old_text: str, new_text: str) -> list[DiffToken]:
    matcher = difflib.SequenceMatcher(None, old_text, new_text, autojunk=False)
    tokens: list[DiffToken] = []
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            seg = new_text[j1:j2]
            if seg:
                tokens.append(DiffToken(op="equal", text=seg))
        elif tag == "delete":
            seg = old_text[i1:i2]
            if seg:
                tokens.append(DiffToken(op="delete", text=seg))
        elif tag == "insert":
            seg = new_text[j1:j2]
            if seg:
                tokens.append(DiffToken(op="insert", text=seg))
        elif tag == "replace":
            del_seg = old_text[i1:i2]
            ins_seg = new_text[j1:j2]
            if del_seg:
                tokens.append(DiffToken(op="delete", text=del_seg))
            if ins_seg:
                tokens.append(DiffToken(op="insert", text=ins_seg))
    return tokens


def compute_substantive_diffs(
    old_text: str,
    new_text: str,
) -> list[RawDiffItem]:
    """Compare two contract versions by clause, ignoring whitespace/punctuation-only edits."""
    old_clauses = split_clauses(old_text)
    new_clauses = split_clauses(new_text)

    old_sigs = [_strip_noise(c.text) for c in old_clauses]
    new_sigs = [_strip_noise(c.text) for c in new_clauses]

    matcher = difflib.SequenceMatcher(None, old_sigs, new_sigs, autojunk=False)
    diffs: list[RawDiffItem] = []
    counter = 0

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            continue
        if tag == "replace":
            old_slice = old_clauses[i1:i2]
            new_slice = new_clauses[j1:j2]
            pair_len = min(len(old_slice), len(new_slice))
            for k in range(pair_len):
                oc = old_slice[k]
                nc = new_slice[k]
                if _strip_noise(oc.text) == _strip_noise(nc.text):
                    continue
                counter += 1
                diffs.append(
                    RawDiffItem(
                        diff_id=f"D{counter:02d}",
                        change_type="modified",
                        clause_title=nc.title or oc.title,
                        old_text=oc.text,
                        new_text=nc.text,
                        tokens=_build_inline_tokens(oc.text, nc.text),
                    )
                )
            for oc in old_slice[pair_len:]:
                counter += 1
                diffs.append(
                    RawDiffItem(
                        diff_id=f"D{counter:02d}",
                        change_type="removed",
                        clause_title=oc.title,
                        old_text=oc.text,
                        new_text="",
                        tokens=[DiffToken(op="delete", text=oc.text)],
                    )
                )
            for nc in new_slice[pair_len:]:
                counter += 1
                diffs.append(
                    RawDiffItem(
                        diff_id=f"D{counter:02d}",
                        change_type="added",
                        clause_title=nc.title,
                        old_text="",
                        new_text=nc.text,
                        tokens=[DiffToken(op="insert", text=nc.text)],
                    )
                )
        elif tag == "delete":
            for oc in old_clauses[i1:i2]:
                counter += 1
                diffs.append(
                    RawDiffItem(
                        diff_id=f"D{counter:02d}",
                        change_type="removed",
                        clause_title=oc.title,
                        old_text=oc.text,
                        new_text="",
                        tokens=[DiffToken(op="delete", text=oc.text)],
                    )
                )
        elif tag == "insert":
            for nc in new_clauses[j1:j2]:
                counter += 1
                diffs.append(
                    RawDiffItem(
                        diff_id=f"D{counter:02d}",
                        change_type="added",
                        clause_title=nc.title,
                        old_text="",
                        new_text=nc.text,
                        tokens=[DiffToken(op="insert", text=nc.text)],
                    )
                )
    return diffs


def count_ignored_noise_clauses(old_text: str, new_text: str) -> int:
    old_clauses = split_clauses(old_text)
    new_clauses = split_clauses(new_text)
    ignored = 0
    for oc, nc in zip(old_clauses, new_clauses):
        if oc.text != nc.text and _strip_noise(oc.text) == _strip_noise(nc.text):
            ignored += 1
    return ignored
