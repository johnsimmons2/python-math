// Holds the dockview API and helpers to open panels; persists the layout to the backend.
import type { DockviewApi } from "dockview-react";
import { api, type CollectionSpec } from "./api/client";
import type { Item } from "./api/wire";
import { shortText } from "./api/wire";
import type { Rule } from "./views/rules";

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

export function scheduleSave() {
  if (!dock) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (dock) api.putWorkspace(WORKSPACE_ID, { layout: dock.toJSON() }).catch(() => {});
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

/** Open (or retarget) the inspector beside a collection tab. newTab keeps the old one open. */
export function openInspector(sourceId: string, sourceTitle: string, cls: string, item: Item, newTab = false) {
  if (!dock) return;
  const params: InspectorParams = { cls, item, source: sourceId, sourceTitle };
  const title = `${shortText(item.v, 14)}`;
  const mainId = `insp-${sourceId}`;
  const existing = dock.getPanel(mainId);
  if (existing && !newTab) {
    existing.api.updateParameters(params);
    existing.api.setTitle(title);
    existing.api.setActive();
    scheduleSave();
    return;
  }
  dock.addPanel({
    id: existing ? uid("insp") : mainId,
    component: "inspector",
    title,
    params,
    position: existing
      ? { referencePanel: existing.id, direction: "within" }
      : { referencePanel: sourceId, direction: "right" },
  });
}
