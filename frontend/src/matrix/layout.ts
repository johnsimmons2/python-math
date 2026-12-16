// World-space geometry shared by the canvas and its wires.
import type { LabNode, Result } from "./graph";
import { OP_BY_KEY } from "./ops";
import * as T from "./tensor";
import type { Shape, Tensor } from "./tensor";

export const CW = 64; // cell width (world units)
export const CH = 30; // cell height
export const HEAD = 26; // header above the body
export const MAX_CELLS = 12; // rows/columns drawn per node; the rest are summarised
export const DETAIL_ZOOM = 0.5; // below this, nodes collapse to coloured rectangles

/** Rows × columns of the displayed slice: a vector is a column, a scalar one cell. */
export function grid(shape: Shape): { rows: number; cols: number; layers: number } {
  if (shape.length === 0) return { rows: 1, cols: 1, layers: 1 };
  if (shape.length === 1) return { rows: shape[0], cols: 1, layers: 1 };
  const rows = shape[shape.length - 2];
  const cols = shape[shape.length - 1];
  return { rows, cols, layers: T.size(shape.slice(0, -2)) };
}

export type Box = { w: number; h: number; rows: number; cols: number; layers: number; shape: Shape | null };

export function nodeShape(n: LabNode, r?: Result): Shape | null {
  if (n.kind === "value") return n.shape;
  return r?.t?.shape ?? null;
}

export function box(n: LabNode, r?: Result): Box {
  const shape = nodeShape(n, r);
  if (!shape) return { w: CW * 2, h: CH * 2, rows: 0, cols: 0, layers: 1, shape: null };
  const g = grid(shape);
  return {
    w: CW * Math.max(1, Math.min(g.cols, MAX_CELLS)),
    h: CH * Math.max(1, Math.min(g.rows, MAX_CELLS)),
    ...g,
    shape,
  };
}

export const inputs = (n: LabNode) => (n.kind === "op" ? OP_BY_KEY.get(n.op)?.inputs.length ?? 0 : 0);

export function outPort(n: LabNode, b: Box) {
  return { x: n.x + b.w, y: n.y + HEAD + b.h / 2 };
}
export function inPort(n: LabNode, b: Box, k: number) {
  const count = Math.max(1, inputs(n));
  return { x: n.x, y: n.y + HEAD + (b.h * (k + 1)) / (count + 1) };
}

/** Offset of the displayed 2-D slice inside the flat data (leading indices from node.slice). */
export function sliceOffset(shape: Shape, slice: number[] | undefined): { offset: number; index: number[] } {
  const lead = Math.max(0, shape.length - 2);
  const st = T.strides(shape);
  const index: number[] = [];
  let offset = 0;
  for (let k = 0; k < lead; k++) {
    const v = Math.min(Math.max(0, slice?.[k] ?? 0), shape[k] - 1);
    index.push(v);
    offset += v * st[k];
  }
  return { offset, index };
}

/** Flat data index of cell (i, j) in the displayed slice. */
export function cellIndex(shape: Shape, offset: number, i: number, j: number): number {
  if (shape.length === 0) return 0;
  if (shape.length === 1) return i;
  return offset + i * shape[shape.length - 1] + j;
}

export const cellOf = (t: Tensor, offset: number, i: number, j: number) => t.data[cellIndex(t.shape, offset, i, j)];

/** A stable colour per label for value objects. */
export function hue(label: string): number {
  let h = 0;
  for (const c of label) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (h * 137) % 360;
}

export function sizeText(shape: Shape | null): string {
  if (!shape) return "no value";
  if (shape.length === 1) return `vector ${shape[0]}`;
  return T.shapeText(shape);
}
