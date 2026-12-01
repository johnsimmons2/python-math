// View registry. A view declares which collection shapes/classes it can render; the
// collection tab offers only the views that fit. New modules add views here.
import type { ComponentType, MouseEvent } from "react";
import type { PropMeta } from "../api/client";
import type { Item } from "../api/wire";
import { CsvView } from "./CsvView";
import { GraphView } from "./graph/GraphView";
import { NumberLineView } from "./NumberLineView";
import type { Row } from "./rules";
import { TableView } from "./TableView";
import { TilesView } from "./TilesView";

export type ViewProps = {
  cls: string;
  rows: Row[]; // visible (non-hidden) items with their decorations
  selectedId: string | null;
  onSelect: (item: Item, e: MouseEvent) => void;
  tileProps: PropMeta[]; // properties shown as sub-tiles
  tileLayout: "grid" | "row";
};

export type ViewDef = {
  id: string;
  label: string;
  shapes: string[]; // "list"
  classes: string[]; // "*" = any
  component: ComponentType<ViewProps> | null; // null = special view handled by the panel (stats)
};

export const VIEWS: ViewDef[] = [
  { id: "csv", label: "Comma list", shapes: ["list"], classes: ["*"], component: CsvView },
  { id: "tiles", label: "Tiles", shapes: ["list"], classes: ["*"], component: TilesView },
  { id: "table", label: "Table", shapes: ["list"], classes: ["*"], component: TableView },
  { id: "line", label: "Number line", shapes: ["list"], classes: ["integer"], component: NumberLineView },
  { id: "graph", label: "Node graph", shapes: ["list"], classes: ["*"], component: GraphView },
  { id: "stats", label: "Statistics", shapes: ["list"], classes: ["*"], component: null },
];

export function viewsFor(shape: string, cls: string) {
  return VIEWS.filter((v) => v.shapes.includes(shape) && (v.classes.includes("*") || v.classes.includes(cls)));
}
