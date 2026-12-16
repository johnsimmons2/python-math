// Operator nodes of the matrix lab. Each one declares its inputs, a shape rule (checked before a
// connection is accepted, so a bad wire is rejected without computing anything) and its evaluation.
import * as T from "./tensor";
import type { Shape, Tensor } from "./tensor";
import { ShapeError } from "./tensor";

export type OpParam = { key: string; label: string; default: string; hint: string };

export type OpDef = {
  key: string;
  name: string;
  symbol: string; // shown on the node
  group: "binary" | "unary" | "reduce";
  inputs: string[]; // port names, in order
  params?: OpParam[];
  doc: string;
  shape: (ins: Shape[], p: Record<string, string>) => Shape;
  run: (ins: Tensor[], p: Record<string, string>) => Tensor;
  /** Caption such as "A·B" or "det(A)", from the input labels. */
  caption: (labels: string[], p: Record<string, string>) => string;
};

const wrap = (s: string) => (/^[A-Za-z0-9_]+$/.test(s) ? s : `(${s})`);
const int = (raw: string, what: string): number => {
  const v = raw.trim();
  if (!/^-?\d+$/.test(v)) throw new ShapeError(`${what} must be a whole number, got “${raw}”`);
  return Number(v);
};
const ints = (raw: string, what: string): number[] =>
  raw
    .split(/[\s,×x*]+/)
    .filter(Boolean)
    .map((s) => int(s, what));

function elementwise(a: Shape, b: Shape, what: string): Shape {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  if (!T.sameShape(a, b)) throw new ShapeError(`cannot ${what} ${T.shapeText(a)} and ${T.shapeText(b)}: shapes must match`);
  return a;
}
const square = (s: Shape, what: string) => (T.squareSize(s, what), s);
const matrix = (s: Shape, what: string) => {
  if (s.length !== 2) throw new ShapeError(`${what} needs a matrix, not ${T.shapeText(s)}`);
  return s;
};

export const OPS: OpDef[] = [
  {
    key: "add",
    name: "Add",
    symbol: "+",
    group: "binary",
    inputs: ["a", "b"],
    doc: "A + B, entry by entry. Shapes must match; a scalar is added to every entry.",
    shape: ([a, b]) => elementwise(a, b, "add"),
    run: ([a, b]) => T.add(a, b),
    caption: ([a, b]) => `${a} + ${b}`,
  },
  {
    key: "sub",
    name: "Subtract",
    symbol: "−",
    group: "binary",
    inputs: ["a", "b"],
    doc: "A − B, entry by entry. Shapes must match; a scalar applies to every entry.",
    shape: ([a, b]) => elementwise(a, b, "subtract"),
    run: ([a, b]) => T.sub(a, b),
    caption: ([a, b]) => `${a} − ${wrap(b)}`,
  },
  {
    key: "mul",
    name: "Multiply",
    symbol: "·",
    group: "binary",
    inputs: ["a", "b"],
    doc:
      "A·B. With a scalar on either side it scales. Otherwise A's last axis is summed against B's first, " +
      "so an m×k matrix times a k×n matrix is m×n, a matrix times a vector is a vector, and the same rule extends to any rank.",
    shape: ([a, b]) => T.mulShape(a, b),
    run: ([a, b]) => T.mul(a, b),
    caption: ([a, b]) => `${wrap(a)}·${wrap(b)}`,
  },
  {
    key: "hadamard",
    name: "Entrywise product",
    symbol: "∘",
    group: "binary",
    inputs: ["a", "b"],
    doc: "Hadamard product A∘B: multiply matching entries. Shapes must match.",
    shape: ([a, b]) => elementwise(a, b, "multiply entrywise"),
    run: ([a, b]) => T.hadamard(a, b),
    caption: ([a, b]) => `${wrap(a)}∘${wrap(b)}`,
  },
  {
    key: "kron",
    name: "Kronecker product",
    symbol: "⊗",
    group: "binary",
    inputs: ["a", "b"],
    doc: "Kronecker product: an m×n and a p×q matrix give an mp×nq block matrix. Both sides need the same rank.",
    shape: ([a, b]) => T.kronShape(a, b),
    run: ([a, b]) => T.kron(a, b),
    caption: ([a, b]) => `${wrap(a)}⊗${wrap(b)}`,
  },
  {
    key: "outer",
    name: "Tensor product",
    symbol: "⊗ₜ",
    group: "binary",
    inputs: ["a", "b"],
    doc: "Outer (tensor) product: shapes are joined, so 2×3 with 4 gives a 2×3×4 tensor. Always allowed.",
    shape: ([a, b]) => {
      const s = [...a, ...b];
      if (T.size(s) > T.MAX_ENTRIES) throw new ShapeError(`result would have ${T.size(s).toLocaleString()} entries`);
      return s;
    },
    run: ([a, b]) => T.outer(a, b),
    caption: ([a, b]) => `${wrap(a)}⊗ₜ${wrap(b)}`,
  },
  {
    key: "dsum",
    name: "Direct sum",
    symbol: "⊕",
    group: "binary",
    inputs: ["a", "b"],
    doc: "Block-diagonal matrix with A in the top left and B in the bottom right.",
    shape: ([a, b]) => {
      matrix(a, "direct sum");
      matrix(b, "direct sum");
      return [a[0] + b[0], a[1] + b[1]];
    },
    run: ([a, b]) => T.directSum(a, b),
    caption: ([a, b]) => `${wrap(a)}⊕${wrap(b)}`,
  },
  {
    key: "comm",
    name: "Commutator",
    symbol: "[,]",
    group: "binary",
    inputs: ["a", "b"],
    doc: "[A, B] = AB − BA. Both products must exist and have the same shape.",
    shape: ([a, b]) => T.commShape(a, b, "commutator"),
    run: ([a, b]) => T.commutator(a, b),
    caption: ([a, b]) => `[${a}, ${b}]`,
  },
  {
    key: "acomm",
    name: "Anticommutator",
    symbol: "{,}",
    group: "binary",
    inputs: ["a", "b"],
    doc: "{A, B} = AB + BA. Both products must exist and have the same shape.",
    shape: ([a, b]) => T.commShape(a, b, "anticommutator"),
    run: ([a, b]) => T.anticommutator(a, b),
    caption: ([a, b]) => `{${a}, ${b}}`,
  },
  {
    key: "neg",
    name: "Negate",
    symbol: "−x",
    group: "unary",
    inputs: ["a"],
    doc: "−A.",
    shape: ([a]) => a,
    run: ([a]) => T.neg(a),
    caption: ([a]) => `−${wrap(a)}`,
  },
  {
    key: "transpose",
    name: "Transpose",
    symbol: "ᵀ",
    group: "unary",
    inputs: ["a"],
    doc: "Swap rows and columns. For a higher-rank tensor the axis order is reversed; a vector is unchanged.",
    shape: ([a]) => [...a].reverse(),
    run: ([a]) => T.transpose(a),
    caption: ([a]) => `${wrap(a)}ᵀ`,
  },
  {
    key: "dagger",
    name: "Conjugate transpose",
    symbol: "†",
    group: "unary",
    inputs: ["a"],
    doc: "Hermitian adjoint: transpose and take the complex conjugate of every entry.",
    shape: ([a]) => [...a].reverse(),
    run: ([a]) => T.dagger(a),
    caption: ([a]) => `${wrap(a)}†`,
  },
  {
    key: "conj",
    name: "Conjugate",
    symbol: "z̄",
    group: "unary",
    inputs: ["a"],
    doc: "Complex conjugate of every entry.",
    shape: ([a]) => a,
    run: ([a]) => T.conj(a),
    caption: ([a]) => `conj(${a})`,
  },
  {
    key: "inverse",
    name: "Inverse",
    symbol: "⁻¹",
    group: "unary",
    inputs: ["a"],
    doc: "A⁻¹, exact. Needs a square matrix with nonzero determinant.",
    shape: ([a]) => square(a, "inverse"),
    run: ([a]) => T.inverse(a),
    caption: ([a]) => `${wrap(a)}⁻¹`,
  },
  {
    key: "power",
    name: "Power",
    symbol: "xᵏ",
    group: "unary",
    inputs: ["a"],
    params: [{ key: "k", label: "k", default: "2", hint: "whole number; negative uses the inverse" }],
    doc: "Aᵏ for a square matrix (or a scalar). Negative k uses the inverse.",
    shape: ([a], p) => {
      int(p.k ?? "2", "k");
      return a.length === 0 ? a : square(a, "a matrix power");
    },
    run: ([a], p) => T.power(a, BigInt(int(p.k ?? "2", "k"))),
    caption: ([a], p) => `${wrap(a)}^${p.k ?? "2"}`,
  },
  {
    key: "rref",
    name: "Row reduce",
    symbol: "rref",
    group: "unary",
    inputs: ["a"],
    doc: "Reduced row echelon form.",
    shape: ([a]) => matrix(a, "row reduction"),
    run: ([a]) => T.rref(a),
    caption: ([a]) => `rref(${a})`,
  },
  {
    key: "permute",
    name: "Permute axes",
    symbol: "σ",
    group: "unary",
    inputs: ["a"],
    params: [{ key: "axes", label: "axes", default: "1 0", hint: "new order of the axes, e.g. 2 0 1" }],
    doc: "Reorder the axes of a tensor. 1 0 is the transpose of a matrix.",
    shape: ([a], p) => T.permuteShape(a, ints(p.axes ?? "", "axes")),
    run: ([a], p) => T.permute(a, ints(p.axes ?? "", "axes")),
    caption: ([a], p) => `${wrap(a)}[${p.axes}]`,
  },
  {
    key: "reshape",
    name: "Reshape",
    symbol: "⤨",
    group: "unary",
    inputs: ["a"],
    params: [{ key: "shape", label: "shape", default: "4", hint: "new sizes, e.g. 2 2 or 2×3×4" }],
    doc: "Read the entries in row-major order into a new shape with the same number of entries.",
    shape: ([a], p) => T.reshapeShape(a, ints(p.shape ?? "", "shape")),
    run: ([a], p) => T.reshape(a, ints(p.shape ?? "", "shape")),
    caption: ([a], p) => `${wrap(a)} as ${ints(p.shape ?? "", "shape").join("×")}`,
  },
  {
    key: "det",
    name: "Determinant",
    symbol: "det",
    group: "reduce",
    inputs: ["a"],
    doc: "Determinant of a square matrix (a scalar).",
    shape: ([a]) => (square(a, "determinant"), []),
    run: ([a]) => T.det(a),
    caption: ([a]) => `det ${wrap(a)}`,
  },
  {
    key: "trace",
    name: "Trace",
    symbol: "tr",
    group: "reduce",
    inputs: ["a"],
    doc: "Sum of the diagonal of a square matrix (a scalar).",
    shape: ([a]) => (square(a, "trace"), []),
    run: ([a]) => T.trace(a),
    caption: ([a]) => `tr ${wrap(a)}`,
  },
  {
    key: "rank",
    name: "Rank",
    symbol: "rk",
    group: "reduce",
    inputs: ["a"],
    doc: "Number of linearly independent rows of a matrix (a scalar).",
    shape: ([a]) => (matrix(a, "rank"), []),
    run: ([a]) => T.rank(a),
    caption: ([a]) => `rank ${wrap(a)}`,
  },
  {
    key: "contract",
    name: "Contract axes",
    symbol: "Σᵢᵢ",
    group: "reduce",
    inputs: ["a"],
    params: [
      { key: "i", label: "axis i", default: "0", hint: "first axis (from 0)" },
      { key: "j", label: "axis j", default: "1", hint: "second axis, same length" },
    ],
    doc: "Sum over two axes of equal length, removing both (the trace generalised to any rank).",
    shape: ([a], p) => T.contractShape(a, int(p.i ?? "0", "axis i"), int(p.j ?? "1", "axis j")),
    run: ([a], p) => T.contract(a, int(p.i ?? "0", "axis i"), int(p.j ?? "1", "axis j")),
    caption: ([a], p) => `tr₍${p.i},${p.j}₎ ${wrap(a)}`,
  },
];

export const OP_BY_KEY = new Map(OPS.map((o) => [o.key, o]));
export const defaultParams = (op: OpDef) => Object.fromEntries((op.params ?? []).map((p) => [p.key, p.default]));
