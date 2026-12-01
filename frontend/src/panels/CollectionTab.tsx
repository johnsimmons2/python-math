// A collection tab in the outer workspace. It hosts its own inner dock: the list view (fixed)
// plus inspector sub-tabs that can be split, re-tabbed, dragged or maximized within this tab.
import {
  DockviewReact,
  themeAbyss,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from "dockview-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../api/live";
import { setTabDomains } from "../api/instances";
import { currentName } from "../api/props";
import { api } from "../api/client";
import { migrateRules } from "../views/rules";
import { registerInnerDock, scheduleSave, VIEW_PANEL, type CollectionParams } from "../workspace";
import { CollectionPanel } from "./CollectionPanel";
import { InspectorPanel } from "./InspectorPanel";
import { ClosableTab, FixedTab, InnerGroupActions } from "./tabs";
import { TabContext } from "./tabContext";
import { guarded } from "../components/ErrorBoundary";
import { GraphInfoPanel } from "../views/graph/GraphInfoPanel";
import { OeisPanel } from "./OeisPanel";

const innerComponents = {
  view: guarded(CollectionPanel, "list view"),
  inspector: guarded(InspectorPanel, "inspector"),
  graphinfo: guarded(GraphInfoPanel, "graph info"),
  oeis: guarded(OeisPanel, "OEIS"),
};
const innerTabs = { fixed: FixedTab, closable: ClosableTab };

export function CollectionTab(props: IDockviewPanelProps<CollectionParams>) {
  const tabId = props.api.id;
  const [params, setParams] = useState<CollectionParams>(() => ({
    ...props.params,
    rules: migrateRules(props.params),
    colorBy: undefined,
    tileProps: props.params.tileProps ?? [],
    tileLayout: props.params.tileLayout ?? "grid",
  }));
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const update = useCallback(
    (patch: Partial<CollectionParams>) => {
      const next = { ...paramsRef.current, ...patch };
      paramsRef.current = next;
      setParams(next);
      props.api.updateParameters(next);
      scheduleSave();
    },
    [props.api],
  );

  // this tab's instances of parameterized properties, for every picker and view in it
  const domainsKey = JSON.stringify(params.domains ?? {});
  useEffect(() => setTabDomains(tabId, params.spec.cls ?? "integer", params.domains ?? {}), [tabId, domainsKey]);
  useEffect(() => () => setTabDomains(tabId, "", null), [tabId]);

  // keep property references valid when a tab formula is applied to all (renamed) or deleted
  const meta = useApp((st) => st.meta);
  useEffect(() => {
    const all = meta?.props[params.spec.cls ?? "integer"];
    if (!all) return;
    const fix = (names?: string[]) => names?.map((n) => currentName(n, all)).filter((n): n is string => !!n);
    const tableCols = fix(params.tableCols);
    const tileProps = fix(params.tileProps);
    const rules = params.rules?.map((r) => ({ ...r, prop: currentName(r.prop, all) ?? r.prop }));
    const changed =
      JSON.stringify(tableCols) !== JSON.stringify(params.tableCols) ||
      JSON.stringify(tileProps) !== JSON.stringify(params.tileProps) ||
      JSON.stringify(rules) !== JSON.stringify(params.rules);
    if (changed) update({ tableCols, tileProps, rules });
  }, [meta]);

  const inner = useRef<DockviewApi | null>(null);
  useEffect(
    () => () => {
      registerInnerDock(tabId, null);
      inner.current?.panels.forEach((p) => api.cancelOwner(p.id).catch(() => {}));
    },
    [tabId],
  );

  const onReady = (e: DockviewReadyEvent) => {
    inner.current = e.api;
    registerInnerDock(tabId, e.api);
    const saved = paramsRef.current.inner;
    if (saved) {
      try {
        e.api.fromJSON(saved);
      } catch (err) {
        console.warn("could not restore sub-tabs", err);
      }
    }
    if (!e.api.getPanel(VIEW_PANEL)) {
      e.api.addPanel({ id: VIEW_PANEL, component: "view", title: "List", tabComponent: "fixed" });
    }
    e.api.onDidLayoutChange(() => update({ inner: e.api.toJSON() }));
    e.api.onDidRemovePanel((p) => {
      api.cancelOwner(p.id).catch(() => {});
      if (p.id === VIEW_PANEL) queueMicrotask(() => e.api.addPanel({ id: VIEW_PANEL, component: "view", title: "List", tabComponent: "fixed" }));
    });
  };

  return (
    <TabContext.Provider value={{ tabId, params, update }}>
      <div className="inner-dock">
        <DockviewReact
          components={innerComponents}
          tabComponents={innerTabs}
          defaultTabComponent={ClosableTab}
          rightHeaderActionsComponent={InnerGroupActions}
          onReady={onReady}
          theme={themeAbyss}
        />
      </div>
    </TabContext.Provider>
  );
}
