import { DockviewReact, themeAbyss, type DockviewReadyEvent, type IDockviewHeaderActionsProps } from "dockview-react";
import { useEffect } from "react";
import { api } from "./api/client";
import { loadSettings } from "./api/settings";
import { connectLive, useApp } from "./api/live";
import { guarded } from "./components/ErrorBoundary";
import { JobsBar } from "./components/JobsBar";
import { CollectionTab } from "./panels/CollectionTab";
import { CompareTab } from "./panels/CompareTab";
import { OptionsTab } from "./panels/OptionsTab";
import { PropDocTab } from "./panels/PropDocTab";
import { PropExplorer } from "./panels/PropExplorer";
import { MatrixTab } from "./matrix/MatrixTab";
import { OpDocTab } from "./matrix/OpDocPage";
import { InspectorPanel } from "./panels/InspectorPanel";
import { LauncherPanel } from "./panels/LauncherPanel";
import { ClosableTab } from "./panels/tabs";
import { migrateOuterInspectors, openLauncher, scheduleSave, setDock, WORKSPACE_ID } from "./workspace";

const components = {
  launcher: guarded(LauncherPanel, "new tab"),
  collection: guarded(CollectionTab, "collection tab"),
  inspector: guarded(InspectorPanel, "inspector"),
  compare: guarded(CompareTab, "comparison"),
  options: guarded(OptionsTab, "options"),
  propdoc: guarded(PropDocTab, "property page"),
  propexplorer: guarded(PropExplorer, "properties explorer"),
  matrixlab: guarded(MatrixTab, "matrix lab"),
  opdoc: guarded(OpDocTab, "operator page"),
};

function GroupActions(props: IDockviewHeaderActionsProps) {
  return (
    <div className="group-actions">
      <button
        title="New tab in this group"
        onClick={() => props.activePanel && openLauncher(props.activePanel.id)}
      >
        +
      </button>
      <button
        title="Split right"
        onClick={() =>
          props.containerApi.addPanel({
            id: `new-${Math.random().toString(36).slice(2, 9)}`,
            component: "launcher",
            title: "New tab",
            position: { referenceGroup: props.group, direction: "right" },
          })
        }
      >
        ◫
      </button>
      <button
        title="Split down"
        onClick={() =>
          props.containerApi.addPanel({
            id: `new-${Math.random().toString(36).slice(2, 9)}`,
            component: "launcher",
            title: "New tab",
            position: { referenceGroup: props.group, direction: "below" },
          })
        }
      >
        ⬓
      </button>
    </div>
  );
}

function Watermark() {
  return (
    <div className="watermark">
      <button className="primary" onClick={() => openLauncher()}>
        + New tab
      </button>
    </div>
  );
}

export function App() {
  useEffect(() => {
    connectLive();
    api.meta().then(useApp.getState().setMeta);
    loadSettings().catch(() => {});
  }, []);

  const onReady = async (e: DockviewReadyEvent) => {
    setDock(e.api);
    try {
      const ws = await api.workspace(WORKSPACE_ID);
      if (ws.state?.layout) e.api.fromJSON(ws.state.layout);
    } catch (err) {
      console.warn("could not restore workspace", err);
    }
    if (e.api.panels.length === 0) openLauncher();
    // inner docks mount asynchronously; then move legacy outer inspectors into their tabs
    setTimeout(migrateOuterInspectors, 500);
    e.api.onDidLayoutChange(scheduleSave);
    e.api.onDidRemovePanel((p) => {
      api.cancelOwner(p.id).catch(() => {});
    });
  };

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">numlab</span>
        <button onClick={() => openLauncher()}>+ New tab</button>
        <span className="muted small">
          Click a number to inspect it · Ctrl+click opens another inspector tab · drag tabs to split
        </span>
      </header>
      <main className="dock">
        <DockviewReact
          components={components}
          onReady={onReady}
          theme={themeAbyss}
          rightHeaderActionsComponent={GroupActions}
          watermarkComponent={Watermark}
          defaultTabComponent={ClosableTab}
        />
      </main>
      <JobsBar />
    </div>
  );
}
