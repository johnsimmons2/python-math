// Wire format shared with the backend (numlab/core/numbers.py: to_wire).
// Integers beyond 2^53 never travel as JS numbers: they are tagged strings or big summaries.

export type BigSummary = {
  id: string;
  neg: boolean;
  digits: number;
  head: string;
  tail: string;
  bits: number;
};

/** Exact rational; `approx` is computed on the server (a string beyond float range). */
export type Frac = { $frac: { n: Wire; d: Wire; approx: number | string } };

export type WireError = { $error: string; kind: string };

export type Wire =
  | number
  | boolean
  | string
  | null
  | { $int: string }
  | { $big: BigSummary }
  | { $float: string }
  | Frac
  | WireError
  | Wire[]
  | { [k: string]: Wire };

export type Item = { id: string; v: Wire };

export const isObj = (w: Wire): w is { [k: string]: Wire } =>
  typeof w === "object" && w !== null && !Array.isArray(w);
export const isError = (w: Wire | undefined): w is WireError => !!w && isObj(w) && "$error" in w;
export const isIntStr = (w: Wire): w is { $int: string } => isObj(w) && "$int" in w;
export const isBig = (w: Wire): w is { $big: BigSummary } => isObj(w) && "$big" in w;

export const isFrac = (w: Wire | undefined): w is Frac => !!w && isObj(w) && "$frac" in w;

/** Decimal text of an exact rational, to `digits` significant digits. */
export function fracDecimal(w: Frac, digits = 10): string {
  const a = w.$frac.approx;
  const s = typeof a === "number" ? String(+a.toPrecision(digits)) : a;
  const m = /^(.*)e([+-]?\d+)$/.exec(s);
  return (m ? `${m[1]} × 10${sup(m[2].replace("+", ""))}` : s).replace(/^-/, "−");
}

/** Numerator and denominator (> 0) of an exact number; null if not exact or too large to be inline. */
export function toFrac(w: Wire): [bigint, bigint] | null {
  const b = toBigInt(w);
  if (b !== null) return [b, 1n];
  if (!isFrac(w)) return null;
  const n = toBigInt(w.$frac.n), d = toBigInt(w.$frac.d);
  return n !== null && d !== null ? [n, d] : null;
}

/** Exact BigInt for integer wire values; null for huge (summarized) or non-integers. */
export function toBigInt(w: Wire): bigint | null {
  if (typeof w === "number" && Number.isInteger(w)) return BigInt(w);
  if (isIntStr(w)) return BigInt(w.$int);
  return null;
}

/** Decimal digits (no sign) and sign for any integer-like wire value. */
export function digitsOf(w: Wire): { neg: boolean; digits: string; count: number; partial: boolean } | null {
  if (typeof w === "number" && Number.isInteger(w)) {
    const s = Math.abs(w).toString();
    return { neg: w < 0, digits: s, count: s.length, partial: false };
  }
  if (isIntStr(w)) {
    const neg = w.$int.startsWith("-");
    const s = neg ? w.$int.slice(1) : w.$int;
    return { neg, digits: s, count: s.length, partial: false };
  }
  if (isBig(w)) return { neg: w.$big.neg, digits: w.$big.head, count: w.$big.digits, partial: true };
  return null;
}

/** Short text form: full digits up to `max`, otherwise scientific "d.ddd × 10^e". */
export function shortText(w: Wire, max = 12): string {
  const d = digitsOf(w);
  if (d) {
    const sign = d.neg ? "−" : "";
    if (!d.partial && d.count <= max) return sign + d.digits;
    return `${sign}${d.digits[0]}.${d.digits.slice(1, 4)}e${d.count - 1}`;
  }
  if (isFrac(w)) return fracDecimal(w, Math.max(3, Math.min(max, 12)));
  if (typeof w === "number") return String(+w.toPrecision(8));
  if (typeof w === "boolean") return w ? "true" : "false";
  if (w === null) return "—";
  if (typeof w === "string") return w;
  if (isError(w)) return "error";
  return JSON.stringify(w);
}

export const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻",
};
export const sup = (s: string | number) => String(s).split("").map((c) => SUPERSCRIPT[c] ?? c).join("");
