import { isPages, openStudioAt, readStudioIntent, type StudioIntent } from "./lib/pages";
import { useEffect, useState } from "react";
import { ContractVaultView } from "./components/ContractVaultView";
import { DiffView } from "./components/DiffView";
import { HomePage } from "./components/HomePage";
import { ImportModal } from "./components/ImportModal";
import { LawsView } from "./components/LawsView";
import { ReviewWorkbench, type PendingSubmission } from "./components/ReviewWorkbench";
import { SiteFooter } from "./components/SiteFooter";
import { SiteHeader } from "./components/SiteHeader";
import { fetchHealth, fetchSamples } from "./lib/api";
import {
  VAULT_STORAGE_KEY,
  clearContractVault,
  loadContractVault,
  removeContractFromVault,
  saveContractToVault,
  type SavedContractRecord,
} from "./lib/contract-vault";
import type { DiffSample, HealthInfo, NavTab, ReviewResult, SampleContract } from "./types/api";

export default function App() {
  const [entry] = useState<StudioIntent>(() =>
    isPages ? { view: "home" } : readStudioIntent(window.location.search),
  );
  const [activeTab, setActiveTab] = useState<NavTab>(entry.view === "import" ? "home" : entry.view);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [samples, setSamples] = useState<SampleContract[]>([]);
  const [diffSample, setDiffSample] = useState<DiffSample | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [vaultRecords, setVaultRecords] = useState<SavedContractRecord[]>(() =>
    loadContractVault(),
  );
  // The browser sends storage events to the other tabs, not the tab that wrote.
  useEffect(() => {
    const syncVault = (event: StorageEvent) => {
      if (event.storageArea === window.localStorage && (event.key === VAULT_STORAGE_KEY || event.key === null)) {
        setVaultRecords(loadContractVault());
      }
    };
    window.addEventListener("storage", syncVault);
    return () => window.removeEventListener("storage", syncVault);
  }, []);

  const [importOpen, setImportOpen] = useState(entry.view === "import");
  const [requestedSample, setRequestedSample] = useState<{ id: string; clauseId?: string } | null>(
    entry.view === "review" ? { id: entry.sampleId } : null,
  );
  const [requestedVaultRecord, setRequestedVaultRecord] =
    useState<SavedContractRecord | null>(null);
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

  const openImport = () => isPages ? openStudioAt({ view: "import" }) : setImportOpen(true);
  const selectTab = (tab: NavTab) => {
    if (isPages && (tab === "diff" || tab === "vault")) return openStudioAt({ view: tab });
    setActiveTab(tab);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const handleOpenSample = (sampleId: string, clauseId?: string) => {
    setRequestedVaultRecord(null);
    setRequestedSample({ id: sampleId, clauseId });
    setActiveTab("review");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const handleOpenVaultRecord = (record: SavedContractRecord) => {
    setRequestedSample(null);
    setRequestedVaultRecord(record);
    setActiveTab("review");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const handleImportSubmit = (payload: PendingSubmission) => {
    setRequestedSample(null);
    setRequestedVaultRecord(null);
    setPendingSubmission(payload);
    setActiveTab("review");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const handleSavedToVault = (result: ReviewResult, sourceText: string) => {
    const { records } = saveContractToVault(result, sourceText);
    setVaultRecords(records);
  };

  const handleDeleteVaultRecord = (id: string) => {
    setVaultRecords(removeContractFromVault(id));
    if (requestedVaultRecord?.id === id) {
      setRequestedVaultRecord(null);
    }
  };

  const handleClearVault = () => {
    setVaultRecords(clearContractVault());
    setRequestedVaultRecord(null);
  };

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--paper-canvas)" }}
    >
      <SiteHeader
        activeTab={activeTab}
        onSelect={selectTab}
        onOpenImport={openImport}
        vaultCount={isPages ? 0 : vaultRecords.length}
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
          onOpenImport={openImport}
          onOpenSample={handleOpenSample}
        />
      ) : activeTab === "review" ? (
        <ReviewWorkbench
          samples={samples}
          initialSampleId={requestedSample?.id}
          initialClauseId={requestedSample?.clauseId}
          wordEntrySampleId={entry.view === "review" && entry.word ? entry.sampleId : undefined}
          initialVaultRecord={requestedVaultRecord}
          pendingSubmission={pendingSubmission}
          onConsumePending={() => setPendingSubmission(null)}
          onSavedToVault={handleSavedToVault}
          vaultCount={isPages ? 0 : vaultRecords.length}
          onOpenVault={() => selectTab("vault")}
          demoMode={demoMode}
          onToggleDemoMode={setDemoMode}
          onOpenImport={openImport}
        />
      ) : activeTab === "vault" ? (
        <ContractVaultView
          records={vaultRecords}
          onOpenRecord={handleOpenVaultRecord}
          onDeleteRecord={handleDeleteVaultRecord}
          onClearAll={handleClearVault}
          onOpenImport={openImport}
          onOpenSample={() => handleOpenSample(samples[0]?.sample_id || "rental_trap")}
        />
      ) : activeTab === "diff" ? (
        <DiffView diffSample={diffSample} demoMode={demoMode} />
      ) : (
        <LawsView />
      )}

      <SiteFooter
        onSelect={selectTab}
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
