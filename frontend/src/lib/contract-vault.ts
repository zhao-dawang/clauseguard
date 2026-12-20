import type { ReviewResult } from "../types/api";

export interface SavedContractRecord {
  id: string;
  saved_at: string;
  source_text: string;
  result: ReviewResult;
}

export const VAULT_STORAGE_KEY = "clauseguard_contract_vault_v1";
const MAX_VAULT_ITEMS = 20;

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readVault(): SavedContractRecord[] {
  const storage = safeLocalStorage();
  if (!storage) throw new Error("浏览器存储不可用");

  const raw = storage.getItem(VAULT_STORAGE_KEY);
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is SavedContractRecord =>
      Boolean(
        item &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.saved_at === "string" &&
          typeof item.source_text === "string" &&
          item.result &&
          typeof item.result === "object" &&
          typeof item.result.contract_title === "string" &&
          Array.isArray(item.result.clauses) &&
          Array.isArray(item.result.risks) &&
          Boolean(
            item.result.summary &&
              typeof item.result.summary === "object" &&
              !Array.isArray(item.result.summary),
          ),
      ),
  );
}

export function loadContractVault(): SavedContractRecord[] {
  try { return readVault(); } catch { return []; }
}

function persistVault(records: SavedContractRecord[]): void {
  const storage = safeLocalStorage();
  if (!storage) throw new Error("浏览器存储不可用");
  storage.setItem(VAULT_STORAGE_KEY, JSON.stringify(records));
}

export function saveContractToVault(
  result: ReviewResult,
  sourceText: string,
): { record: SavedContractRecord; records: SavedContractRecord[] } {
  const existing = readVault();
  const title = result.contract_title.trim();
  const text = sourceText.trim();
  const matching = existing.find(
    (item) => item.result.contract_title.trim() === title && item.source_text.trim() === text,
  );
  const id = matching?.id ?? `vault_${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;
  const record: SavedContractRecord = {
    id,
    saved_at: new Date().toISOString(),
    source_text: sourceText,
    result,
  };
  const next = [record, ...existing.filter((item) => item.id !== id)].slice(0, MAX_VAULT_ITEMS);
  persistVault(next);
  return { record, records: next };
}

export function removeContractFromVault(id: string): SavedContractRecord[] {
  const next = readVault().filter((item) => item.id !== id);
  persistVault(next);
  return next;
}

export function clearContractVault(): SavedContractRecord[] {
  const storage = safeLocalStorage();
  if (!storage) throw new Error("浏览器存储不可用");
  storage.removeItem(VAULT_STORAGE_KEY);
  return [];
}
