import type { ReviewResult } from "../types/api";

export interface SavedContractRecord {
  id: string;
  saved_at: string;
  source_text: string;
  result: ReviewResult;
}

const VAULT_STORAGE_KEY = "clauseguard_contract_vault_v1";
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

function makeFingerprint(title: string, text: string): string {
  const normalized = `${title.trim()}::${text.trim().slice(0, 400)}`;
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `vault_${(hash >>> 0).toString(36)}`;
}

export function loadContractVault(): SavedContractRecord[] {
  const storage = safeLocalStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedContractRecord =>
        Boolean(
          item &&
            typeof item.id === "string" &&
            typeof item.saved_at === "string" &&
            typeof item.source_text === "string" &&
            item.result &&
            typeof item.result.contract_title === "string" &&
            Array.isArray(item.result.clauses),
        ),
    );
  } catch {
    return [];
  }
}

function persistVault(records: SavedContractRecord[]): boolean {
  const storage = safeLocalStorage();
  if (!storage) return false;
  let list = records.slice(0, MAX_VAULT_ITEMS);
  while (list.length >= 0) {
    try {
      storage.setItem(VAULT_STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch {
      if (list.length <= 1) return false;
      // Trim oldest record if browser storage quota is tight
      list = list.slice(0, list.length - 1);
    }
  }
  return false;
}

export function saveContractToVault(
  result: ReviewResult,
  sourceText: string,
): { record: SavedContractRecord; records: SavedContractRecord[] } {
  const existing = loadContractVault();
  const id = makeFingerprint(result.contract_title, sourceText);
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
  const next = loadContractVault().filter((item) => item.id !== id);
  persistVault(next);
  return next;
}

export function clearContractVault(): SavedContractRecord[] {
  const storage = safeLocalStorage();
  try {
    storage?.removeItem(VAULT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return [];
}
