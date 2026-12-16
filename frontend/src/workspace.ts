// Holds the dockview API and helpers to open panels; persists the layout to the backend.
import type { DockviewApi } from "dockview-react";
import { api, type CollectionSpec, type Metric } from "./api/client";
import type { Domains } from "./api/instances";
import type { Item } from "./api/wire";
import { shortText } from "./api/wire";
import type { Rule } from "./views/rules";
import type { GraphSettings } from "./views/graph/GraphView";

export const WORKSPACE_ID = "default";

let dock: DockviewApi | null = null;
let saveTimer: number | undefined;

export function setDock(d: DockviewApi) {
  dock = d;
  if (import.meta.env.DEV) (window as any).__dock = d; // debugging aid in dev builds only
}
export function getDock() {
  return dock;
}

let autosavePaused: string | null = null;
const pauseListeners = new Set<(reason: string) => void>();

/** Stop autosaving (after a crash) so a half torn-down layout never overwrites the saved one. */
export function pauseAutosave(reason: string) {
  if (autosavePaused) return;
  autosavePaused = reason;
  window.clearTimeout(saveTimer);
  console.warn("[numlab] autosave paused:", reason);
  pauseListeners.forEach((f) => f(reason));
}
export function onAutosavePaused(f: (reason: string) => void) {
  pauseListeners.add(f);
  if (autosavePaused) f(autosavePaused);
  return () => pauseListeners.delete(f);
}
window.addEventListener("error", (e) => pauseAutosave(e.message || "uncaught error"));

export function scheduleSave() {
  if (!dock || autosavePaused) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (dock && !autosavePaused) api.putWorkspace(WORKSPACE_ID, { layout: dock.toJSON() }).catch(() => {});
  }, 600);
}

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 9)}`;

export type CollectionParams = {
  spec: CollectionSpec;
  title: string;
  view: string;
  page: number;
  pageSize: number;
  colorBy?: string | null; // legacy, migrated into rules
  rules?: Rule[];
  tileProps?: string[];
  tileLayout?: "grid" | "row";
  statsScope?: { scope: "page" | "all"; sample: number };
  graph?: Partial<GraphSettings>;
  domains?: Domains; // this tab's instances of parameterized properties
  tableCols?: string[]; // table view columns (property names)
  metrics?: Metric[]; // tab metrics shown under the toolbar
  inner?: any; // serialized inner dock layout (list view + inspector sub-tabs)
};

export type InspectorParams = {
  cls: string;
  item: Item;
  source: string | null;
  sourceTitle: string;
};

export function openLauncher(referencePanel?: string) {
  if (!dock) return;
  const ref = referencePanel ?? dock.activePanel?.id;
  dock.addPanel({
    id: uid("new"),
    component: "launcher",
    title: "New tab",
    position: ref ? { referencePanel: ref, direction: "within" } : undefined,
  });
}

export function openCollection(spec: CollectionSpec, title: string, replacePanelId?: string) {
  if (!dock) return;
  const params: CollectionParams = { spec, title, view: "tiles", page: 0, pageSize: 500, rules: [], tileProps: [], tileLayout: "grid" };
  const ref = replacePanelId ?? dock.activePanel?.id;
  dock.addPanel({
    id: uid("col"),
    component: "collection",
    title,
    params,
    position: ref ? { referencePanel: ref, direction: "within" } : undefined,
  });
  if (replacePanelId) dock.getPanel(replacePanelId)?.api.close();
}

// Each collection tab hosts its own inner dock (the list view + its inspector sub-tabs).
const innerDocks = new Map<string, DockviewApi>();
if (import.meta.env.DEV) (window as any).__inner = innerDocks; // debugging aid in dev builds only
export function registerInnerDock(tabId: string, api: DockviewApi | null) {
  if (api) innerDocks.set(tabId, api);
  else innerDocks.delete(tabId);
}
export const VIEW_PANEL = "view";

/**
 * Open (or retarget) an inspector sub-tab inside the collection tab it came from. The first one
 * splits to the right of the list; newTab adds another sub-tab beside the existing inspector.
 */
export function openInspector(sourceId: string, sourceTitle: string, cls: string, item: Item, newTab = false) {
  const inner = innerDocks.get(sourceId);
  if (!inner) return;
  const params: InspectorParams = { cls, item, source: sourceId, sourceTitle };
  const title = `${shortText(item.v, 14)}`;
  const mainId = `${sourceId}:insp`;
  const existing = inner.getPanel(mainId) ?? inner.panels.find((p) => p.id !== VIEW_PANEL);
  if (existing && !newTab) {
    existing.api.updateParameters(params);
    existing.api.setTitle(title);
    existing.api.setActive();
    scheduleSave();
    return;
  }
  inner.addPanel({
    id: existing ? `${sourceId}:${uid("insp")}` : mainId,
    component: "inspector",
    title,
    params,
    position: existing ? { referencePanel: existing.id, direction: "within" } : { referencePanel: VIEW_PANEL, direction: "right" },
  });
}

/** Open (or focus) a sub-tab inside a collection tab, to the right of its list view. */
export function openInnerPanel(tabId: string, p: { id: string; component: string; title: string; params?: object }) {
  const inner = innerDocks.get(tabId);
  if (!inner) return;
  const existing = inner.getPanel(p.id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const beside = inner.panels.find((x) => x.id !== VIEW_PANEL);
  inner.addPanel({
    id: p.id,
    component: p.component,
    title: p.title,
    params: p.params ?? {},
    position: beside ? { referencePanel: beside.id, direction: "within" } : { referencePanel: VIEW_PANEL, direction: "right" },
  });
}

/** Inspector panels saved by older versions lived in the outer dock; move them into their tab. */
export function migrateOuterInspectors() {
  if (!dock) return;
  for (const p of [...dock.panels]) {
    if (p.api.component !== "inspector") continue;
    const params = p.params as InspectorParams | undefined;
    if (!params?.source || !innerDocks.has(params.source)) continue; // tab not mounted yet: leave as is
    openInspector(params.source, params.sourceTitle, params.cls, params.item, true);
    p.api.close();
  }
}

export type CompareParams = {
  a: { title: string; spec: CollectionSpec };
  b: { title: string; spec: CollectionSpec };
  sample: number;
  skipExpensive: boolean;
};

/** Open a comparison tab for two collection tabs (their specs are copied, so it outlives them). */
export function openCompare(aId: string, bId: string) {
  if (!dock) return;
  const pa = dock.getPanel(aId)?.params as CollectionParams | undefined;
  const pb = dock.getPanel(bId)?.params as CollectionParams | undefined;
  if (!pa || !pb) return;
  const params: CompareParams = {
    a: { title: pa.title, spec: pa.spec },
    b: { title: pb.title, spec: pb.spec },
    sample: 10_000,
    skipExpensive: true,
  };
  dock.addPanel({
    id: uid("cmp"),
    component: "compare",
    title: `${pa.title} vs ${pb.title}`,
    params,
    position: { referencePanel: aId, direction: "within" },
  });
}

/** Open (or focus) the property page for cls.name. */
export function openPropDoc(cls: string, name: string, mode: "view" | "edit" = "view") {
  if (!dock) return;
  const id = `doc:${cls}:${name}`;
  const existing = dock.getPanel(id);
  if (existing) {
    existing.api.updateParameters({ cls, name, mode });
    existing.api.setActive();
    return;
  }
  dock.addPanel({
    id,
    component: "propdoc",
    title: `ⓘ ${name}`,
    params: { cls, name, mode },
    position: dock.activePanel ? { referencePanel: dock.activePanel.id, direction: "within" } : undefined,
  });
}

/** Open (or focus) the properties explorer; replaces the "New tab" page it was opened from. */
export function openPropExplorer(replacePanelId?: string) {
  if (!dock) return;
  const existing = dock.getPanel("propexplorer");
  if (existing) {
    existing.api.setActive();
  } else {
    const ref = replacePanelId ?? dock.activePanel?.id;
    dock.addPanel({
      id: "propexplorer",
      component: "propexplorer",
      title: "ⓘ Properties",
      params: {},
      position: ref ? { referencePanel: ref, direction: "within" } : undefined,
    });
  }
  if (replacePanelId) dock.getPanel(replacePanelId)?.api.close();
}

/** Open (or focus) the Options tab, optionally searching for something in it. */
export function openOptions(query = "") {
  if (!dock) return;
  const existing = dock.getPanel("options");
  if (existing) {
    existing.api.updateParameters({ query });
    existing.api.setActive();
    return;
  }
  dock.addPanel({
    id: "options",
    component: "options",
    title: "⚙ Options",
    params: { query },
    position: dock.activePanel ? { referencePanel: dock.activePanel.id, direction: "within" } : undefined,
  });
}

/** Open a comparison tab for two collection specs (e.g. a tab vs an OEIS sequence). */
export function openCompareSpecs(a: { title: string; spec: CollectionSpec }, b: { title: string; spec: CollectionSpec }) {
  if (!dock) return;
  dock.addPanel({
    id: uid("cmp"),
    component: "compare",
    title: `${a.title} vs ${b.title}`,
    params: { a, b, sample: 10_000, skipExpensive: true },
    position: dock.activePanel ? { referencePanel: dock.activePanel.id, direction: "within" } : undefined,
  });
}

export function collectionTabs(): { id: string; title: string }[] {
  if (!dock) return [];
  return dock.panels.filter((p) => p.api.component === "collection").map((p) => ({ id: p.id, title: p.api.title ?? p.id }));
}

/** Open a new matrix-lab tab; replaces the "New tab" page it was opened from. */
export function openMatrixLab(replacePanelId?: string) {
  if (!dock) return;
  const ref = replacePanelId ?? dock.activePanel?.id;
  dock.addPanel({
    id: uid("mx"),
    component: "matrixlab",
    title: "▦ Matrix lab",
    params: {},
    position: ref ? { referencePanel: ref, direction: "within" } : undefined,
  });
  if (replacePanelId) dock.getPanel(replacePanelId)?.api.close();
}

/** Open (or focus) the wiki page of a matrix-lab operator. */
export function openOpDoc(key: string, mode: "view" | "edit" = "view") {
  if (!dock) return;
  const id = `opdoc:${key}`;
  const existing = dock.getPanel(id);
  if (existing) {
    existing.api.updateParameters({ key, mode });
    existing.api.setActive();
    return;
  }
  dock.addPanel({
    id,
    component: "opdoc",
    title: `ⓘ ${key}`,
    params: { key, mode },
    position: dock.activePanel ? { referencePanel: dock.activePanel.id, direction: "within" } : undefined,
  });
}
