import { useEffect, useState } from "react";
import { DiffView } from "./components/DiffView";
import { EvalView } from "./components/EvalView";
import { LawsView } from "./components/LawsView";
import { NavRail } from "./components/NavRail";
import { ReviewWorkbench } from "./components/ReviewWorkbench";
import { fetchHealth, fetchSamples } from "./lib/api";
import type { DiffSample, HealthInfo, NavTab, SampleContract } from "./types/api";

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("review");
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [samples, setSamples] = useState<SampleContract[]>([]);
  const [diffSample, setDiffSample] = useState<DiffSample | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [bootError, setBootError] = useState<string | null>(null);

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

  return (
    <div
      className="min-h-screen flex flex-col md:flex-row"
      style={{ backgroundColor: "var(--paper-canvas)" }}
    >
      <NavRail
        activeTab={activeTab}
        onSelect={setActiveTab}
        lawsCount={health?.laws_count ?? 40}
      />

      {bootError ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="editorial-sheet rounded-2xl p-6 max-w-md text-center space-y-2">
            <h2 className="font-editorial text-lg font-bold text-[#B91C1C]">
              暂未连接到后端服务
            </h2>
            <p className="text-xs text-[#57534E] leading-relaxed">{bootError}</p>
          </div>
        </div>
      ) : activeTab === "review" ? (
        <ReviewWorkbench
          samples={samples}
          health={health}
          demoMode={demoMode}
          onToggleDemoMode={setDemoMode}
        />
      ) : activeTab === "diff" ? (
        <DiffView diffSample={diffSample} demoMode={demoMode} />
      ) : activeTab === "laws" ? (
        <LawsView />
      ) : (
        <EvalView />
      )}
    </div>
  );
}
