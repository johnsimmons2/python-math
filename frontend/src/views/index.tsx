// View registry. A view declares which collection shapes/classes it can render; the
// collection tab offers only the views that fit. New modules add views here.
import type { ComponentType, MouseEvent } from "react";
import type { Item } from "../api/wire";
import { CsvView } from "./CsvView";
import { NumberLineView } from "./NumberLineView";
import { TilesView } from "./TilesView";

export type ViewProps = {
  cls: string;
  items: Item[];
  offset: number;
  selectedId: string | null;
  colorBy: string | null;
  onSelect: (item: Item, e: MouseEvent) => void;
};

export type ViewDef = {
  id: string;
  label: string;
  shapes: string[]; // "list"
  classes: string[]; // "*" = any
  component: ComponentType<ViewProps>;
};

export const VIEWS: ViewDef[] = [
  { id: "csv", label: "Comma list", shapes: ["list"], classes: ["*"], component: CsvView },
  { id: "tiles", label: "Tiles", shapes: ["list"], classes: ["*"], component: TilesView },
  { id: "line", label: "Number line", shapes: ["list"], classes: ["integer"], component: NumberLineView },
];

export function viewsFor(shape: string, cls: string) {
  return VIEWS.filter((v) => v.shapes.includes(shape) && (v.classes.includes("*") || v.classes.includes(cls)));
}

/** CSS class for an item given the color-by boolean property. */
export function colorClass(rec: Record<string, any> | undefined, prop: string | null) {
  if (!prop) return "";
  const v = rec?.[prop];
  if (v === undefined) return "c-pending";
  if (v === true) return "c-true";
  if (v === false) return "c-false";
  return "c-error";
}
