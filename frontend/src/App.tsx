import { useState } from "react";
import { HomePage } from "./components/HomePage";
import { LawsView } from "./components/LawsView";
import { ReviewWorkbench } from "./components/ReviewWorkbench";
import { SiteFooter } from "./components/SiteFooter";
import { SiteHeader } from "./components/SiteHeader";
import type { NavTab, SampleContract } from "./types/api";
import data from "./samples.json";
import laws from "../../backend/data/laws.json";

const samples = data.contracts as SampleContract[];

function openStudio() {
  window.open("https://www.modelscope.cn/studios/zyynoah/clauseguard", "_blank", "noopener,noreferrer");
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [requestedSampleId, setRequestedSampleId] = useState<string | null>(null);

  const selectTab = (tab: NavTab) => {
    if (tab === "vault" || tab === "diff") return openStudio();
    setActiveTab(tab);
    window.scrollTo({ top: 0 });
  };

  const handleOpenSample = (sampleId: string) => {
    setRequestedSampleId(sampleId);
    setActiveTab("review");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--paper-canvas)]">
      <SiteHeader activeTab={activeTab} onSelect={selectTab} onOpenImport={openStudio}
        vaultCount={0} health={null} demoMode={true} onToggleDemoMode={openStudio} />
      {activeTab === "home" ? (
        <HomePage samples={samples} lawsCount={laws.length} onOpenImport={openStudio}
          onOpenSample={handleOpenSample} />
      ) : activeTab === "review" ? (
        <ReviewWorkbench samples={samples} initialSampleId={requestedSampleId}
          demoMode={true} onToggleDemoMode={openStudio} onOpenImport={openStudio} />
      ) : (
        <LawsView />
      )}
      <SiteFooter onSelect={selectTab} lawsCount={laws.length} />
    </div>
  );
}
