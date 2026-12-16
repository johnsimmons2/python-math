// Exact complex rationals: the entries of every tensor in the matrix lab. Real values are the
// common case (im = 0); complex entries make Pauli matrices, spinors and conjugate transposes work.

export type Q = { n: bigint; d: bigint }; // d > 0, gcd(n, d) = 1
export type C = { re: Q; im: Q };

const gcd = (a: bigint, b: bigint): bigint => {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b) [a, b] = [b, a % b];
  return a;
};

export function q(n: bigint, d = 1n): Q {
  if (d === 0n) throw new RangeError("division by zero");
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return g > 1n ? { n: n / g, d: d / g } : { n, d };
}
export const Q0: Q = { n: 0n, d: 1n };
export const Q1: Q = { n: 1n, d: 1n };
const qadd = (a: Q, b: Q) => (a.d === b.d ? q(a.n + b.n, a.d) : q(a.n * b.d + b.n * a.d, a.d * b.d));
const qsub = (a: Q, b: Q) => (a.d === b.d ? q(a.n - b.n, a.d) : q(a.n * b.d - b.n * a.d, a.d * b.d));
const qmul = (a: Q, b: Q) => (a.n === 0n || b.n === 0n ? Q0 : q(a.n * b.n, a.d * b.d));
const qneg = (a: Q): Q => ({ n: -a.n, d: a.d });
const qeq = (a: Q, b: Q) => a.n === b.n && a.d === b.d;

export const ZERO: C = { re: Q0, im: Q0 };
export const ONE: C = { re: Q1, im: Q0 };
export const I: C = { re: Q0, im: Q1 };
export const real = (n: bigint, d = 1n): C => ({ re: q(n, d), im: Q0 });

export const isZero = (a: C) => a.re.n === 0n && a.im.n === 0n;
export const isReal = (a: C) => a.im.n === 0n;
export const eq = (a: C, b: C) => qeq(a.re, b.re) && qeq(a.im, b.im);
export const add = (a: C, b: C): C => ({ re: qadd(a.re, b.re), im: a.im.n || b.im.n ? qadd(a.im, b.im) : Q0 });
export const sub = (a: C, b: C): C => ({ re: qsub(a.re, b.re), im: a.im.n || b.im.n ? qsub(a.im, b.im) : Q0 });
export const neg = (a: C): C => ({ re: qneg(a.re), im: qneg(a.im) });
export const conj = (a: C): C => ({ re: a.re, im: qneg(a.im) });
export function mul(a: C, b: C): C {
  if (!a.im.n && !b.im.n) return { re: qmul(a.re, b.re), im: Q0 };
  return { re: qsub(qmul(a.re, b.re), qmul(a.im, b.im)), im: qadd(qmul(a.re, b.im), qmul(a.im, b.re)) };
}
export function inv(a: C): C {
  if (isZero(a)) throw new RangeError("division by zero");
  if (!a.im.n) return { re: q(a.re.d, a.re.n), im: Q0 };
  const den = qadd(qmul(a.re, a.re), qmul(a.im, a.im)); // |a|²
  const r = q(den.d, den.n);
  return { re: qmul(a.re, r), im: qneg(qmul(a.im, r)) };
}
export const div = (a: C, b: C) => mul(a, inv(b));

/** Integer value of a real integer entry, else null (used for powers, sizes, axes). */
export function asInt(a: C): bigint | null {
  return a.im.n === 0n && a.re.d === 1n ? a.re.n : null;
}

// ------------------------------------------------------------------ parsing

/** One real literal: 3, -2/5, 0.25, 1e-3, 1.5e2 (decimals are read exactly). */
function parseReal(s: string): Q | null {
  const m = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?(?:\/(\d+))?$/i.exec(s) ?? /^([+-]?)()\.(\d+)(?:e([+-]?\d+))?(?:\/(\d+))?$/i.exec(s);
  if (!m) return null;
  const [, sign, whole, frac = "", exp = "0", den = "1"] = m;
  let n = BigInt((whole || "0") + frac);
  let d = 10n ** BigInt(frac.length) * BigInt(den);
  const e = Number(exp);
  if (Math.abs(e) > 4000) return null;
  if (e > 0) n *= 10n ** BigInt(e);
  else if (e < 0) d *= 10n ** BigInt(-e);
  if (d === 0n) return null;
  return q(sign === "-" ? -n : n, d);
}

/**
 * An entry typed by the user: a real (3, -2/5, 0.25), an imaginary part (2i, -i, i/2, 3/4i) or
 * both (1+2i, -1/2 - i/3). Returns null when it is not a number.
 */
export function parseC(text: string): C | null {
  const s = text.replace(/\s+/g, "").replace(/[−–]/g, "-").replace(/j$/i, "i");
  if (!s) return null;
  // split at the last + or - that is not a leading sign or an exponent sign
  let cut = -1;
  for (let k = s.length - 1; k > 0; k--) if ((s[k] === "+" || s[k] === "-") && !/e/i.test(s[k - 1])) {
    cut = k;
    break;
  }
  const parts = cut > 0 ? [s.slice(0, cut), s.slice(cut)] : [s];
  let re = Q0;
  let im = Q0;
  let seenRe = false;
  let seenIm = false;
  for (const p of parts) {
    if (/i/i.test(p)) {
      if (seenIm) return null;
      seenIm = true;
      // forms: i, -i, 2i, 2*i, i/2, 2i/3, 2/3i
      const m = /^([+-]?)([^i*]*)\*?i(?:\/(\d+))?$/i.exec(p);
      if (!m) return null;
      const coef = m[2] === "" ? Q1 : parseReal(m[2]);
      if (!coef) return null;
      let v = m[3] ? qmul(coef, q(1n, BigInt(m[3]))) : coef;
      if (m[1] === "-") v = qneg(v);
      im = v;
    } else {
      if (seenRe) return null;
      seenRe = true;
      const v = parseReal(p);
      if (!v) return null;
      re = v;
    }
  }
  return { re, im };
}

// ------------------------------------------------------------------ display

export type NumFormat = "exact" | "decimal";

function qText(a: Q, fmt: NumFormat): string {
  if (a.d === 1n) return a.n.toString();
  if (fmt === "decimal") {
    const x = Number(a.n) / Number(a.d);
    if (Number.isFinite(x)) return String(+x.toPrecision(6));
  }
  return `${a.n}/${a.d}`;
}

/** Short text for an entry: 3, -2/5, 1+2i, -i/2 (decimal mode rounds to 6 significant digits). */
export function fmtC(a: C, fmt: NumFormat = "exact"): string {
  const r = a.re.n !== 0n ? qText(a.re, fmt) : "";
  if (a.im.n === 0n) return r || "0";
  const absIm = a.im.n < 0n ? qneg(a.im) : a.im;
  let imText: string;
  if (absIm.n === 1n && absIm.d === 1n) imText = "i";
  else if (absIm.d !== 1n && fmt === "exact") imText = absIm.n === 1n ? `i/${absIm.d}` : `${absIm.n}i/${absIm.d}`;
  else imText = `${qText(absIm, fmt)}i`;
  if (!r) return a.im.n < 0n ? `-${imText}` : imText;
  return `${r}${a.im.n < 0n ? "-" : "+"}${imText}`;
}

/** Approximate magnitude, for colouring cells. */
export function approx(a: C): number {
  const re = Number(a.re.n) / Number(a.re.d);
  const im = Number(a.im.n) / Number(a.im.d);
  return Math.hypot(re, im);
}
