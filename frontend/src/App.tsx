import { useEffect, useState } from "react";
import { DiffView } from "./components/DiffView";
import { EvalView } from "./components/EvalView";
import { HomePage } from "./components/HomePage";
import { ImportModal } from "./components/ImportModal";
import { LawsView } from "./components/LawsView";
import { ReviewWorkbench, type PendingSubmission } from "./components/ReviewWorkbench";
import { SiteFooter } from "./components/SiteFooter";
import { SiteHeader } from "./components/SiteHeader";
import { fetchHealth, fetchSamples } from "./lib/api";
import type { DiffSample, HealthInfo, NavTab, SampleContract } from "./types/api";

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [samples, setSamples] = useState<SampleContract[]>([]);
  const [diffSample, setDiffSample] = useState<DiffSample | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [requestedSampleId, setRequestedSampleId] = useState<string | null>(null);
  const [pendingSubmission, setPendingSubmission] = useState<PendingSubmission | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchHealth(), fetchSamples()])
      .then(([healthData, samplesData]) => {
        if (!active) return;
        setHealth(healthData);
        setSamples(samplesData.contracts);
        setDiffSample(samplesData.diff_sample);
        setDemoMode(healthData.mode !== "online_ready");
      })
      .catch((err) => {
        if (!active) return;
        setBootError(err instanceof Error ? err.message : "初始化服务失败");
      });
    return () => {
      active = false;
    };
  }, []);

  const handleOpenSample = (sampleId: string) => {
    setRequestedSampleId(sampleId);
    setActiveTab("review");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const handleImportSubmit = (payload: PendingSubmission) => {
    setPendingSubmission(payload);
    setActiveTab("review");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--paper-canvas)" }}
    >
      <SiteHeader
        activeTab={activeTab}
        onSelect={(tab) => {
          setActiveTab(tab);
          window.scrollTo?.({ top: 0, behavior: "smooth" });
        }}
        onOpenImport={() => setImportOpen(true)}
        health={health}
        demoMode={demoMode}
        onToggleDemoMode={setDemoMode}
      />

      {bootError ? (
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="editorial-sheet rounded-2xl p-6 max-w-md text-center space-y-2">
            <h2 className="font-editorial text-lg font-bold text-[#B91C1C]">
              暂未连接到后端服务
            </h2>
            <p className="text-xs text-[#57534E] leading-relaxed">{bootError}</p>
          </div>
        </main>
      ) : activeTab === "home" ? (
        <HomePage
          samples={samples}
          lawsCount={health?.laws_count ?? 40}
          onOpenImport={() => setImportOpen(true)}
          onOpenSample={handleOpenSample}
        />
      ) : activeTab === "review" ? (
        <ReviewWorkbench
          samples={samples}
          initialSampleId={requestedSampleId}
          pendingSubmission={pendingSubmission}
          onConsumePending={() => setPendingSubmission(null)}
          demoMode={demoMode}
          onToggleDemoMode={setDemoMode}
          onOpenImport={() => setImportOpen(true)}
        />
      ) : activeTab === "diff" ? (
        <DiffView diffSample={diffSample} demoMode={demoMode} />
      ) : activeTab === "laws" ? (
        <LawsView />
      ) : (
        <EvalView />
      )}

      <SiteFooter
        onSelect={(tab) => {
          setActiveTab(tab);
          window.scrollTo?.({ top: 0, behavior: "smooth" });
        }}
        lawsCount={health?.laws_count ?? 40}
      />

      <ImportModal
        open={importOpen}
        demoMode={demoMode}
        onClose={() => setImportOpen(false)}
        onSubmit={handleImportSubmit}
      />
    </div>
  );
}
