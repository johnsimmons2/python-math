// Tensors of any rank over exact complex rationals: shape [] is a scalar, [n] a vector, [m,n] a
// matrix, [m,n,p,…] a higher-rank tensor. Data is stored flat in row-major order. Every operation
// checks shapes first and throws ShapeError with a message a person can act on.
import * as N from "./num";
import type { C } from "./num";

export type Shape = number[];
export type Tensor = { shape: Shape; data: C[] };

export class ShapeError extends Error {}
export class MathError extends Error {}

/** Largest tensor the lab will build (entries), so a Kronecker chain cannot freeze the page. */
export const MAX_ENTRIES = 65_536;

export const size = (s: Shape) => s.reduce((a, b) => a * b, 1);
export const shapeText = (s: Shape) => (s.length === 0 ? "scalar" : s.join("×"));
export const sameShape = (a: Shape, b: Shape) => a.length === b.length && a.every((x, k) => x === b[k]);

function guard(s: Shape): Shape {
  const n = size(s);
  if (n > MAX_ENTRIES) throw new ShapeError(`result would have ${n.toLocaleString()} entries (limit ${MAX_ENTRIES.toLocaleString()})`);
  return s;
}

export function tensor(shape: Shape, data?: C[]): Tensor {
  return { shape, data: data ?? new Array(size(shape)).fill(N.ZERO) };
}
export const scalar = (c: C): Tensor => ({ shape: [], data: [c] });
export function identity(n: number): Tensor {
  const t = tensor([n, n]);
  for (let k = 0; k < n; k++) t.data[k * n + k] = N.ONE;
  return t;
}

export function strides(s: Shape): number[] {
  const st = new Array(s.length).fill(1);
  for (let k = s.length - 2; k >= 0; k--) st[k] = st[k + 1] * s[k + 1];
  return st;
}
export function unravel(i: number, s: Shape): number[] {
  const idx = new Array(s.length);
  for (let k = s.length - 1; k >= 0; k--) {
    idx[k] = i % s[k];
    i = Math.floor(i / s[k]);
  }
  return idx;
}

/** Copy into a new shape, keeping the entries whose index exists in both (used when resizing). */
export function resize(t: Tensor, shape: Shape): Tensor {
  const out = tensor(guard(shape));
  const st = strides(t.shape);
  for (let i = 0; i < out.data.length; i++) {
    const idx = unravel(i, shape);
    // dimensions that were added are read at index 0; dimensions that were removed are dropped
    let src = 0;
    let ok = true;
    for (let k = 0; k < t.shape.length; k++) {
      const v = k < idx.length ? idx[k] : 0;
      if (v >= t.shape[k]) {
        ok = false;
        break;
      }
      src += v * st[k];
    }
    if (ok && (t.shape.length >= shape.length || idx.slice(t.shape.length).every((v) => v === 0))) out.data[i] = t.data[src];
  }
  return out;
}

// ------------------------------------------------------------------ elementwise

const isScalar = (t: Tensor) => t.shape.length === 0;

function zip(a: Tensor, b: Tensor, f: (x: C, y: C) => C, what: string): Tensor {
  if (isScalar(a) && !isScalar(b)) return { shape: b.shape, data: b.data.map((y) => f(a.data[0], y)) };
  if (isScalar(b) && !isScalar(a)) return { shape: a.shape, data: a.data.map((x) => f(x, b.data[0])) };
  if (!sameShape(a.shape, b.shape))
    throw new ShapeError(`cannot ${what} ${shapeText(a.shape)} and ${shapeText(b.shape)}: shapes must match`);
  return { shape: a.shape, data: a.data.map((x, k) => f(x, b.data[k])) };
}
export const add = (a: Tensor, b: Tensor) => zip(a, b, N.add, "add");
export const sub = (a: Tensor, b: Tensor) => zip(a, b, N.sub, "subtract");
export const hadamard = (a: Tensor, b: Tensor) => zip(a, b, N.mul, "multiply entrywise");
export const neg = (a: Tensor): Tensor => ({ shape: a.shape, data: a.data.map(N.neg) });
export const conj = (a: Tensor): Tensor => ({ shape: a.shape, data: a.data.map(N.conj) });

export function divide(a: Tensor, b: Tensor): Tensor {
  if (!isScalar(b)) throw new ShapeError(`can only divide by a scalar, not ${shapeText(b.shape)} (use the inverse)`);
  if (N.isZero(b.data[0])) throw new MathError("division by zero");
  const r = N.inv(b.data[0]);
  return { shape: a.shape, data: a.data.map((x) => N.mul(x, r)) };
}

// ------------------------------------------------------------------ products

/**
 * The product A·B: scaling when either side is a scalar, otherwise contraction of A's last axis
 * with B's first (matrix × matrix, matrix × vector, vector · vector, and the same for any rank).
 */
export function mulShape(a: Shape, b: Shape): Shape {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const ka = a[a.length - 1];
  const kb = b[0];
  if (ka !== kb)
    throw new ShapeError(`cannot multiply ${shapeText(a)} by ${shapeText(b)}: inner dimensions ${ka} ≠ ${kb}`);
  return guard([...a.slice(0, -1), ...b.slice(1)]);
}
export function mul(a: Tensor, b: Tensor): Tensor {
  if (isScalar(a)) return { shape: b.shape, data: b.data.map((y) => N.mul(a.data[0], y)) };
  if (isScalar(b)) return { shape: a.shape, data: a.data.map((x) => N.mul(x, b.data[0])) };
  const shape = mulShape(a.shape, b.shape);
  const k = b.shape[0];
  const rows = a.data.length / k; // product of A's leading dims
  const cols = b.data.length / k; // product of B's trailing dims
  const out = new Array<C>(rows * cols);
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      let s = N.ZERO;
      for (let t = 0; t < k; t++) {
        const x = a.data[i * k + t];
        const y = b.data[t * cols + j];
        if (!N.isZero(x) && !N.isZero(y)) s = N.add(s, N.mul(x, y));
      }
      out[i * cols + j] = s;
    }
  return { shape, data: out };
}

/** Outer (tensor) product: shape is the concatenation, entries are all pairwise products. */
export function outer(a: Tensor, b: Tensor): Tensor {
  const shape = guard([...a.shape, ...b.shape]);
  const out = new Array<C>(a.data.length * b.data.length);
  let p = 0;
  for (const x of a.data) for (const y of b.data) out[p++] = N.mul(x, y);
  return { shape, data: out };
}

/** Kronecker product: same rank on both sides (scalars and vectors included), sizes multiply. */
export function kronShape(a: Shape, b: Shape): Shape {
  if (a.length !== b.length)
    throw new ShapeError(`Kronecker product needs equal ranks, got ${shapeText(a)} and ${shapeText(b)} (use ⊗ outer instead)`);
  return guard(a.map((x, k) => x * b[k]));
}
export function kron(a: Tensor, b: Tensor): Tensor {
  const shape = kronShape(a.shape, b.shape);
  const out = tensor(shape);
  const sa = a.shape;
  const sb = b.shape;
  const st = strides(shape);
  for (let i = 0; i < a.data.length; i++) {
    const ia = unravel(i, sa);
    for (let j = 0; j < b.data.length; j++) {
      const ib = unravel(j, sb);
      let p = 0;
      for (let k = 0; k < shape.length; k++) p += (ia[k] * sb[k] + ib[k]) * st[k];
      out.data[p] = N.mul(a.data[i], b.data[j]);
    }
  }
  return out;
}

/** Direct sum A ⊕ B of two matrices: block diagonal. */
export function directSum(a: Tensor, b: Tensor): Tensor {
  if (a.shape.length !== 2 || b.shape.length !== 2)
    throw new ShapeError(`direct sum needs two matrices, got ${shapeText(a.shape)} and ${shapeText(b.shape)}`);
  const [m, n] = a.shape;
  const [p, r] = b.shape;
  const out = tensor(guard([m + p, n + r]));
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) out.data[i * (n + r) + j] = a.data[i * n + j];
  for (let i = 0; i < p; i++) for (let j = 0; j < r; j++) out.data[(m + i) * (n + r) + n + j] = b.data[i * r + j];
  return out;
}

export const commutator = (a: Tensor, b: Tensor) => sub(mul(a, b), mul(b, a));
export const anticommutator = (a: Tensor, b: Tensor) => add(mul(a, b), mul(b, a));

export function commShape(a: Shape, b: Shape, name: string): Shape {
  const ab = mulShape(a, b);
  const ba = mulShape(b, a);
  if (!sameShape(ab, ba))
    throw new ShapeError(`${name} of ${shapeText(a)} and ${shapeText(b)}: AB is ${shapeText(ab)} but BA is ${shapeText(ba)}`);
  return ab;
}

// ------------------------------------------------------------------ axes

/** Reverse the axes (the usual transpose for a matrix; a vector stays as it is). */
export function transpose(a: Tensor): Tensor {
  return permute(a, a.shape.map((_, k) => a.shape.length - 1 - k));
}
export const dagger = (a: Tensor) => conj(transpose(a));

export function permuteShape(s: Shape, axes: number[]): Shape {
  if (axes.length !== s.length || [...axes].sort((x, y) => x - y).some((v, k) => v !== k))
    throw new ShapeError(`axis order [${axes.join(",")}] is not a permutation of 0…${s.length - 1}`);
  return axes.map((k) => s[k]);
}
export function permute(a: Tensor, axes: number[]): Tensor {
  const shape = permuteShape(a.shape, axes);
  const st = strides(a.shape);
  const out = new Array<C>(a.data.length);
  for (let i = 0; i < out.length; i++) {
    const idx = unravel(i, shape);
    let src = 0;
    for (let k = 0; k < idx.length; k++) src += idx[k] * st[axes[k]];
    out[i] = a.data[src];
  }
  return { shape, data: out };
}

export function reshapeShape(s: Shape, to: Shape): Shape {
  if (size(s) !== size(to))
    throw new ShapeError(`cannot reshape ${shapeText(s)} (${size(s)} entries) to ${shapeText(to)} (${size(to)} entries)`);
  return to;
}
export const reshape = (a: Tensor, to: Shape): Tensor => ({ shape: reshapeShape(a.shape, to), data: a.data });

/** Sum over a pair of axes with equal length (the trace, for any rank). */
export function contractShape(s: Shape, i: number, j: number): Shape {
  if (i === j || i < 0 || j < 0 || i >= s.length || j >= s.length)
    throw new ShapeError(`cannot contract axes ${i} and ${j} of a rank-${s.length} tensor`);
  if (s[i] !== s[j]) throw new ShapeError(`cannot contract axes ${i} and ${j}: lengths ${s[i]} ≠ ${s[j]}`);
  return s.filter((_, k) => k !== i && k !== j);
}
export function contract(a: Tensor, i: number, j: number): Tensor {
  const shape = contractShape(a.shape, i, j);
  const out = tensor(shape);
  const st = strides(a.shape);
  const keep = a.shape.map((_, k) => k).filter((k) => k !== i && k !== j);
  for (let o = 0; o < out.data.length; o++) {
    const idx = unravel(o, shape);
    let base = 0;
    keep.forEach((k, p) => (base += idx[p] * st[k]));
    let s = N.ZERO;
    for (let t = 0; t < a.shape[i]; t++) s = N.add(s, a.data[base + t * st[i] + t * st[j]]);
    out.data[o] = s;
  }
  return out;
}

// ------------------------------------------------------------------ square-matrix algebra

export function squareSize(s: Shape, what: string): number {
  if (s.length !== 2 || s[0] !== s[1]) throw new ShapeError(`${what} needs a square matrix, not ${shapeText(s)}`);
  return s[0];
}

export const trace = (a: Tensor) => (squareSize(a.shape, "trace"), contract(a, 0, 1));

/** Row-reduce a copy; returns the reduced rows, pivot columns and the determinant factor. */
function eliminate(rows: C[][], cols: number, reduced: boolean) {
  const m = rows.length;
  let det: C = N.ONE;
  const pivots: number[] = [];
  let r = 0;
  for (let c = 0; c < cols && r < m; c++) {
    let p = r;
    while (p < m && N.isZero(rows[p][c])) p++;
    if (p === m) continue;
    if (p !== r) {
      [rows[p], rows[r]] = [rows[r], rows[p]];
      det = N.neg(det);
    }
    const pv = rows[r][c];
    det = N.mul(det, pv);
    const ip = N.inv(pv);
    rows[r] = rows[r].map((x) => N.mul(x, ip));
    for (let k = 0; k < m; k++) {
      if (k === r || (!reduced && k < r)) continue;
      const f = rows[k][c];
      if (N.isZero(f)) continue;
      rows[k] = rows[k].map((x, j) => N.sub(x, N.mul(f, rows[r][j])));
    }
    pivots.push(c);
    r++;
  }
  return { rows, pivots, det };
}

const toRows = (a: Tensor) => {
  const [m, n] = a.shape;
  return Array.from({ length: m }, (_, i) => a.data.slice(i * n, (i + 1) * n));
};

export function det(a: Tensor): Tensor {
  const n = squareSize(a.shape, "determinant");
  if (n === 0) return scalar(N.ONE);
  const { pivots, det } = eliminate(toRows(a), n, false);
  return scalar(pivots.length < n ? N.ZERO : det);
}

export function inverse(a: Tensor): Tensor {
  const n = squareSize(a.shape, "inverse");
  const aug = toRows(a).map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? N.ONE : N.ZERO))]);
  const { rows, pivots } = eliminate(aug, n, true);
  if (pivots.length < n) throw new MathError("matrix is singular (determinant 0), so it has no inverse");
  return { shape: [n, n], data: rows.flatMap((r) => r.slice(n)) };
}

export function rref(a: Tensor): Tensor {
  if (a.shape.length !== 2) throw new ShapeError(`row reduction needs a matrix, not ${shapeText(a.shape)}`);
  const { rows } = eliminate(toRows(a), a.shape[1], true);
  return { shape: a.shape, data: rows.flat() };
}

export function rank(a: Tensor): Tensor {
  if (a.shape.length !== 2) throw new ShapeError(`rank needs a matrix, not ${shapeText(a.shape)}`);
  return scalar(N.real(BigInt(eliminate(toRows(a), a.shape[1], false).pivots.length)));
}

export function power(a: Tensor, k: bigint): Tensor {
  if (a.shape.length === 0) {
    if (k < 0n) return power(scalar(N.inv(a.data[0])), -k);
    let r = N.ONE;
    for (let t = 0n; t < k; t++) r = N.mul(r, a.data[0]);
    return scalar(r);
  }
  const n = squareSize(a.shape, "a matrix power");
  if (k > 4096n || k < -4096n) throw new MathError("power exponent is limited to ±4096");
  let base = k < 0n ? inverse(a) : a;
  let e = k < 0n ? -k : k;
  let r = identity(n);
  while (e > 0n) {
    if (e & 1n) r = mul(r, base);
    base = mul(base, base);
    e >>= 1n;
  }
  return r;
}

// ------------------------------------------------------------------ text form

/** Nested-list text: 5, [1, 2], [[1, 2], [3, 4]], [[[…]]] for higher ranks. */
export function toNested(t: Tensor, fmt: N.NumFormat = "exact"): string {
  if (t.shape.length === 0) return N.fmtC(t.data[0], fmt);
  const rec = (axis: number, off: number): string => {
    const len = t.shape[axis];
    const step = size(t.shape.slice(axis + 1));
    const parts: string[] = [];
    for (let k = 0; k < len; k++)
      parts.push(axis === t.shape.length - 1 ? N.fmtC(t.data[off + k], fmt) : rec(axis + 1, off + k * step));
    const sep = axis === t.shape.length - 1 ? ", " : axis === t.shape.length - 2 ? ",\n" + " ".repeat(axis + 1) : ",\n\n" + " ".repeat(axis + 1);
    return `[${parts.join(sep)}]`;
  };
  return rec(0, 0);
}

/** Parse nested-list text (or a bare number); every row at one depth must have the same length. */
export function fromNested(text: string): Tensor {
  const s = text.trim();
  let p = 0;
  const ws = () => {
    while (p < s.length && /\s/.test(s[p])) p++;
  };
  const value = (): { shape: Shape; data: C[] } => {
    ws();
    if (s[p] === "[") {
      p++;
      const items: { shape: Shape; data: C[] }[] = [];
      ws();
      if (s[p] === "]") throw new ShapeError("empty brackets: every axis needs at least one entry");
      for (;;) {
        items.push(value());
        ws();
        if (s[p] === ",") {
          p++;
          continue;
        }
        if (s[p] === "]") {
          p++;
          break;
        }
        throw new ShapeError(`expected , or ] at position ${p + 1}`);
      }
      const inner = items[0].shape;
      items.forEach((it, k) => {
        if (!sameShape(it.shape, inner))
          throw new ShapeError(`ragged list: item ${k + 1} is ${shapeText(it.shape)} but item 1 is ${shapeText(inner)}`);
      });
      return { shape: [items.length, ...inner], data: items.flatMap((it) => it.data) };
    }
    const start = p;
    while (p < s.length && !/[,\]\[]/.test(s[p])) p++;
    const raw = s.slice(start, p).trim();
    const c = N.parseC(raw);
    if (!c) throw new ShapeError(`“${raw || "(nothing)"}” is not a number`);
    return { shape: [], data: [c] };
  };
  const r = value();
  ws();
  if (p < s.length) throw new ShapeError(`unexpected “${s.slice(p, p + 10)}” after the value`);
  guard(r.shape);
  return r;
}
