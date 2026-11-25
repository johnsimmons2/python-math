// Holds the dockview API and helpers to open panels; persists the layout to the backend.
import type { DockviewApi } from "dockview-react";
import { api, type CollectionSpec } from "./api/client";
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
