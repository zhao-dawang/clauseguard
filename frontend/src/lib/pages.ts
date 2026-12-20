/// <reference types="vite/client" />
export const isPages = import.meta.env.MODE === "pages";
export const studioUrl = "https://www.modelscope.cn/studios/zyynoah/clauseguard";

const PUBLIC_SAMPLES = ["rental_trap", "employment_offer_trap", "intern_training_trap"] as const;
type PublicSample = (typeof PUBLIC_SAMPLES)[number];

export type StudioIntent =
  | { view: "home" }
  | { view: "vault" | "diff" | "import" }
  | { view: "review"; sampleId: PublicSample; word: boolean };

function isPublicSample(value: string | null): value is PublicSample {
  return PUBLIC_SAMPLES.some((id) => id === value);
}

export function readStudioIntent(search: string): StudioIntent {
  const query = new URLSearchParams(search);
  const view = query.get("view");
  if (view === "vault" || view === "diff" || view === "import") return { view };
  const sampleId = query.get("sample");
  if (view === "review" && isPublicSample(sampleId)) {
    return { view, sampleId, word: query.get("word") === "1" };
  }
  return { view: "home" };
}

export function buildStudioEntry(intent: StudioIntent): string {
  if (intent.view === "home") return studioUrl;
  const path = new URLSearchParams({ view: intent.view });
  if (intent.view === "review") {
    path.set("sample", intent.sampleId);
    if (intent.word) path.set("word", "1");
  }
  const url = new URL(studioUrl);
  url.searchParams.set("mode", "full");
  url.searchParams.set("app_path", `/?${path}`);
  return url.toString();
}

export function openStudio() {
  window.open(studioUrl, "_blank", "noopener,noreferrer");
}

export function openStudioAt(intent: StudioIntent) {
  window.open(buildStudioEntry(intent), "_blank", "noopener,noreferrer");
}

export function openStudioSampleReview(sampleId?: string) {
  if (sampleId && isPublicSample(sampleId)) {
    openStudioAt({ view: "review", sampleId, word: false });
    return;
  }
  openStudio();
}

export function openStudioSampleWord(sampleId: string) {
  if (isPublicSample(sampleId)) {
    openStudioAt({ view: "review", sampleId, word: true });
    return;
  }
  openStudio();
}
