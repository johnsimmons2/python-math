// Safe math-style formula compiler (no eval). Used by graph connection rules, where a formula is
// evaluated for every pair of objects A and B, e.g. `B.collatz_steps < A.collatz_steps`.
// Arithmetic is exact: integers are BigInt, and `/` and decimals such as 0.5 give exact fractions.
// Parameters go in parentheses and must be constants: `A.mod(m=6)`, `A.mod(6)`.
import type { ParamMeta } from "../api/client";
import { isError, isFrac, toBigInt, toFrac, type Wire } from "../api/wire";

/** An exact non-integer fraction in lowest terms (d > 1). */
export type Rat = { n: bigint; d: bigint };
export type Val = bigint | number | boolean | string | Rat | Val[] | undefined;

/** An object bound to a variable (A, B or x): its value, list position and property values. */
export type Obj = { v: Val; index: number; props: Record<string, Val> };
export type Env = Record<string, Obj>;
export type Compiled = { fn: (env: Env) => Val; props: Set<string>; vars: Set<string> };
export class FormulaError extends Error {
  constructor(message: string, public pos: number) {
    super(message);
  }
}

// ------------------------------------------------------------------ wire -> value
export function toVal(w: Wire | undefined): Val {
  if (w === undefined || w === null || isError(w)) return undefined;
  const b = toBigInt(w);
  if (b !== null) return b;
  if (typeof w === "number" || typeof w === "boolean" || typeof w === "string") return w;
  if (Array.isArray(w)) return w.map(toVal);
  if (isFrac(w)) {
    const f = toFrac(w);
    return f ? rat(f[0], f[1]) : Number(w.$frac.approx); // too large to send inline: approximate
  }
  return undefined; // huge summarized ints and other shapes are not usable in formulas
}

// ------------------------------------------------------------------ tokenizer
type Tok = { t: "num" | "name" | "op" | "eof"; v: string; pos: number; end: number };
const OPS = ["==", "!=", "<=", ">=", "//", "**", "≤", "≥", "≠", "+", "-", "*", "/", "%", "^", "<", ">", "=", "(", ")", ",", ".", "!", "|"];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
    if (num) {
      out.push({ t: "num", v: num[1].replace(/_/g, ""), pos: i, end: i + num[1].length });
      i += num[1].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (name) {
      out.push({ t: "name", v: name[0], pos: i, end: i + name[0].length });
      i += name[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new FormulaError(`unexpected character '${c}'`, i);
    out.push({ t: "op", v: op, pos: i, end: i + op.length });
    i += op.length;
  }
  out.push({ t: "eof", v: "", pos: src.length, end: src.length });
  return out;
}

// ------------------------------------------------------------------ numeric helpers
const isInt = (v: Val): v is bigint => typeof v === "bigint";
const isRat = (v: Val): v is Rat => typeof v === "object" && !Array.isArray(v);
const isNum = (v: Val): v is bigint | number | Rat => typeof v === "bigint" || typeof v === "number" || isRat(v);
const toF = (v: bigint | number | Rat): number => {
  if (!isRat(v)) return Number(v);
  const x = Number(v.n), y = Number(v.d);
  if (Number.isFinite(x) && Number.isFinite(y)) return x / y;
  const bits = (b: bigint) => (b < 0n ? -b : b).toString(2).length; // both huge: scale down first
  const sh = BigInt(Math.max(0, Math.max(bits(v.n), bits(v.d)) - 1000));
  return Number(v.n >> sh) / Number(v.d >> sh);
};
const numer = (v: bigint | Rat) => (isRat(v) ? v.n : v);
const denom = (v: bigint | Rat) => (isRat(v) ? v.d : 1n);

/** n/d in lowest terms; a plain integer when it divides evenly. */
export function rat(n: bigint, d: bigint): bigint | Rat | undefined {
  if (d === 0n) return undefined;
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return d === g ? n / g : { n: n / g, d: d / g };
}
const floorDiv = (a: bigint, b: bigint) => {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
};

function parseNumber(s: string): Val {
  if (/^\d+$/.test(s)) return BigInt(s);
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
  const shift = m ? +(m[3] ?? 0) - (m[2] ?? "").length : 0;
  if (!m || Math.abs(shift) > 100_000) return parseFloat(s);
  const digits = BigInt(m[1] + (m[2] ?? ""));
  return shift >= 0 ? digits * 10n ** BigInt(shift) : rat(digits, 10n ** BigInt(-shift));
}

function arith(op: string, a: Val, b: Val): Val {
  if (!isNum(a) || !isNum(b)) return undefined;
  if (isInt(a) && isInt(b)) {
    switch (op) {
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return rat(a, b);
      case "//": return b === 0n ? undefined : floorDiv(a, b);
      case "mod": return b === 0n ? undefined : a - b * floorDiv(a, b);
      case "^": return powInt(a, b);
    }
  }
  if (typeof a !== "number" && typeof b !== "number") {
    const an = numer(a), ad = denom(a), bn = numer(b), bd = denom(b);
    switch (op) {
      case "+": return rat(an * bd + bn * ad, ad * bd);
      case "-": return rat(an * bd - bn * ad, ad * bd);
      case "*": return rat(an * bn, ad * bd);
      case "/": return rat(an * bd, ad * bn);
      case "//": return bn === 0n ? undefined : floorDiv(an * bd, ad * bn);
      case "mod": return bn === 0n ? undefined : arith("-", a, arith("*", b, floorDiv(an * bd, ad * bn)));
      case "^": if (isInt(b)) return powInt(a, b);
    }
  }
  const x = toF(a), y = toF(b);
  switch (op) {
    case "+": return x + y;
    case "-": return x - y;
    case "*": return x * y;
    case "/": return y === 0 ? undefined : x / y;
    case "//": return y === 0 ? undefined : Math.floor(x / y);
    case "mod": return y === 0 ? undefined : ((x % y) + y) % y;
    case "^": return x ** y;
  }
  return undefined;
}

function powInt(a: bigint | Rat, b: bigint): Val {
  const n = numer(a), d = denom(a), e = b < 0n ? -b : b;
  if (b < 0n && n === 0n) return undefined;
  if (e > 100_000n && !(d === 1n && n >= -1n && n <= 1n)) return undefined;
  return b < 0n ? rat(d ** e, n ** e) : rat(n ** e, d ** e);
}

export function cmp(a: Val, b: Val): number | null {
  if (isInt(a) && isInt(b)) return a < b ? -1 : a > b ? 1 : 0;
  if (isNum(a) && isNum(b)) {
    if (typeof a === "number" || typeof b === "number") return toF(a) - toF(b);
    const x = numer(a) * denom(b), y = numer(b) * denom(a);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  return null;
}

function eq(a: Val, b: Val): boolean {
  if (a === undefined || b === undefined) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  if (typeof a === "boolean" || typeof b === "boolean") return a === b;
  const c = cmp(a, b);
  return c === 0;
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}

// ------------------------------------------------------------------ number theory (pairs are many: cache)
const MAX_PRIME_DIGITS = 300; // primality tests of larger numbers are too slow per pair
const MAX_ORDER = 10n ** 12n; // order(a, n) factors n and φ(n) by trial division
const MAX_DIGIT_LIST = 20_000;
const PRIMES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n, 53n, 59n, 61n, 67n, 71n, 73n, 79n, 83n, 89n];

function powMod(a: bigint, e: bigint, m: bigint): bigint {
  let r = 1n % m;
  a = ((a % m) + m) % m;
  for (; e > 0n; e >>= 1n) {
    if (e & 1n) r = (r * a) % m;
    a = (a * a) % m;
  }
  return r;
}

function cached<V>(limit: number, f: (key: string) => V): (key: string) => V {
  const m = new Map<string, V>();
  return (k) => {
    if (m.has(k)) return m.get(k)!;
    if (m.size >= limit) m.clear();
    const v = f(k);
    m.set(k, v);
    return v;
  };
}

/** Miller–Rabin to the first primes: proven below 3.3·10^24, a strong probable-prime test above. */
const primeTest = cached(100_000, (key): boolean => {
  const n = BigInt(key);
  for (const q of PRIMES) if (n % q === 0n) return n === q;
  let d = n - 1n, s = 0;
  while (!(d & 1n)) (d >>= 1n), s++;
  return PRIMES.slice(0, n < 3317044064679887385961981n ? 13 : 24).every((b) => {
    let x = powMod(b, d, n);
    for (let i = 0; i < s; i++) {
      if (x === n - 1n || (i === 0 && x === 1n)) return true;
      x = (x * x) % n;
    }
    return false;
  });
});
function isPrime(n: bigint): boolean | undefined {
  if (n < 2n) return false;
  const k = n.toString();
  return k.length > MAX_PRIME_DIGITS ? undefined : primeTest(k);
}

function isqrt(n: bigint): bigint | undefined {
  if (n < 0n) return undefined;
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1); // at least √n
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** Jacobi symbol (a/n), n odd and positive. */
function jacobi(a: bigint, n: bigint): bigint {
  a = ((a % n) + n) % n;
  let r = 1n;
  while (a) {
    while (!(a & 1n)) {
      a >>= 1n;
      if (n % 8n === 3n || n % 8n === 5n) r = -r;
    }
    [a, n] = [n, a];
    if (a % 4n === 3n && n % 4n === 3n) r = -r;
    a %= n;
  }
  return n === 1n ? r : 0n;
}

function primeFactors(n: number): number[] {
  const out: number[] = [];
  for (let q = 2; q * q <= n; q += q === 2 ? 1 : 2)
    if (n % q === 0) {
      out.push(q);
      while (n % q === 0) n /= q;
    }
  if (n > 1) out.push(n);
  return out;
}
/** φ(n) and the primes dividing it, for n ≤ 10^12. */
const totient = cached(20_000, (key) => {
  const n = Number(key);
  const phi = primeFactors(n).reduce((f, q) => (f / q) * (q - 1), n);
  return { phi: BigInt(phi), primes: primeFactors(phi).map(BigInt) };
});
function order(a: bigint, n: bigint): bigint | undefined {
  if (n < 1n || n > MAX_ORDER || gcd(a, n) !== 1n) return undefined;
  if (n === 1n) return 1n;
  const t = totient(n.toString());
  let m = t.phi;
  for (const q of t.primes) while (m % q === 0n && powMod(a, m / q, n) === 1n) m /= q;
  return m;
}

function valuation(p: bigint, x: bigint): bigint {
  let k = 0n;
  while (x % p === 0n) (x /= p), k++;
  return k;
}

function digitList(n: bigint, b: bigint): bigint[] | undefined {
  if (n < 0n) n = -n;
  if (b === 10n) {
    const s = n.toString();
    return s.length > MAX_DIGIT_LIST ? undefined : [...s].map(BigInt);
  }
  const out: bigint[] = [];
  do {
    if (out.length >= MAX_DIGIT_LIST) return undefined;
    out.push(n % b);
    n /= b;
  } while (n > 0n);
  return out.reverse();
}
const base = (b: Val): bigint | undefined => (b === undefined ? 10n : isInt(b) && b >= 2n ? b : undefined);
const exact = (v: Val): v is bigint | Rat => isInt(v) || isRat(v);

/** How many arguments a function takes, where a wrong number should be reported while typing. */
const ARITY: Record<string, [number, number]> = {
  mod: [2, 2], legendre: [2, 2], order: [2, 2], v: [2, 2], digits: [1, 2], digit_list: [1, 2],
  numerator: [1, 1], denominator: [1, 1], isqrt: [1, 1], is_prime: [1, 1], isprime: [1, 1], sum: [1, 1],
};

const FUNCS: Record<string, (args: Val[]) => Val> = {
  is_prime: ([a]) => (isInt(a) ? isPrime(a) : undefined),
  isprime: ([a]) => (isInt(a) ? isPrime(a) : undefined),
  mod: ([a, b]) => arith("mod", a, b),
  isqrt: ([a]) => (isInt(a) ? isqrt(a) : undefined),
  legendre: ([a, p]) => (isInt(a) && isInt(p) && p > 2n && isPrime(p) ? jacobi(a, p) : undefined),
  order: ([a, n]) => (isInt(a) && isInt(n) ? order(a, n) : undefined),
  v: ([p, x]) =>
    isInt(p) && isPrime(p) && exact(x) && numer(x) !== 0n ? valuation(p, numer(x)) - valuation(p, denom(x)) : undefined,
  digits: ([n, b]) => {
    const l = isInt(n) && base(b) ? (base(b) === 10n ? (n < 0n ? -n : n).toString() : digitList(n, base(b)!)) : undefined;
    return l && BigInt(l.length);
  },
  digit_list: ([n, b]) => (isInt(n) && base(b) ? digitList(n, base(b)!) : undefined),
  numerator: ([a]) => (exact(a) ? numer(a) : undefined),
  denominator: ([a]) => (exact(a) ? denom(a) : undefined),
  sum: ([xs]) => (Array.isArray(xs) ? xs.reduce<Val>((a, b) => arith("+", a, b), 0n) : undefined),
  abs: ([a]) => (isRat(a) ? { n: a.n < 0n ? -a.n : a.n, d: a.d } : isInt(a) ? (a < 0n ? -a : a) : typeof a === "number" ? Math.abs(a) : undefined),
  gcd: (xs) => (xs.every(isInt) ? (xs as bigint[]).reduce((x, y) => gcd(x, y)) : undefined),
  lcm: (xs) => (xs.every(isInt) ? (xs as bigint[]).reduce((a, b) => (a === 0n || b === 0n ? 0n : (a / gcd(a, b)) * b)) : undefined),
  min: (xs) => (xs.every(isNum) ? xs.reduce((a, b) => ((cmp(a, b) ?? 0) <= 0 ? a : b)) : undefined),
  max: (xs) => (xs.every(isNum) ? xs.reduce((a, b) => ((cmp(a, b) ?? 0) >= 0 ? a : b)) : undefined),
  divides: ([a, b]) => (isInt(a) && isInt(b) ? a !== 0n && b % a === 0n : undefined),
  len: ([a]) => (Array.isArray(a) ? BigInt(a.length) : typeof a === "string" ? BigInt(a.length) : undefined),
  contains: ([a, b]) => (Array.isArray(a) ? a.some((x) => eq(x, b)) : undefined),
  log10: ([a]) => {
    if (isInt(a) && a > 0n) {
      const s = a.toString(); // exact for huge ints: digits + log of the leading part
      const head = s.slice(0, 15);
      return s.length - head.length + Math.log10(Number(head));
    }
    return isNum(a) ? Math.log10(toF(a)) : undefined;
  },
  sqrt: ([a]) => (isNum(a) ? Math.sqrt(toF(a)) : undefined),
  floor: ([a]) => (isRat(a) ? floorDiv(a.n, a.d) : isInt(a) ? a : typeof a === "number" ? BigInt(Math.floor(a)) : undefined),
};
export const FUNCTION_NAMES = Object.keys(FUNCS);

// ------------------------------------------------------------------ explain (trace) mode
export type TraceEntry = { kind: "prop" | "cmp" | "arith" | "call"; text: string; value: Val; detail?: string };
let tracing: TraceEntry[] | null = null;

/** Evaluate once while recording every sub-step (for "why is this true?" explanations). */
export function explain(c: Compiled, env: Env): { value: Val; steps: TraceEntry[] } {
  tracing = [];
  try {
    const value = c.fn(env);
    return { value, steps: tracing };
  } finally {
    tracing = null;
  }
}

export function show(v: Val, max = 24): string {
  if (v === undefined) return "undefined";
  if (typeof v === "bigint") {
    const s = v.toString();
    return s.length <= max ? s : `${s.slice(0, 6)}…${s.slice(-4)} (${s.replace("-", "").length} digits)`;
  }
  if (typeof v === "number") return String(+v.toPrecision(10));
  if (isRat(v)) return `${show(v.n, max)}/${show(v.d, max)} (≈ ${+toF(v).toPrecision(6)})`;
  if (Array.isArray(v)) return `[${v.slice(0, 8).map((x) => show(x, 12)).join(", ")}${v.length > 8 ? ", …" : ""}]`;
  return String(v);
}

// ------------------------------------------------------------------ parser -> closures
type Node = (env: Env) => Val;

/** Text of a constant parameter value as it appears in a canonical ref, checked like the server does. */
function paramText(q: ParamMeta, v: Val, fail: (m: string) => never): string {
  if (q.type === "str") return JSON.stringify(String(v));
  if (q.type === "enum") return q.choices?.includes(String(v)) ? String(v) : fail(`${q.name} must be one of ${q.choices?.join(", ")}`);
  if (v === undefined || typeof v === "number" || !isNum(v)) return fail(`${q.name} must be an exact number`);
  if (q.type === "int" && !isInt(v)) return fail(`${q.name} must be an integer`);
  const bound = (b: number | string | null): Val => {
    if (b === null) return undefined;
    const [n, d] = String(b).split("/");
    return /^-?\d+$/.test(n) ? rat(BigInt(n), BigInt(d ?? "1")) : undefined;
  };
  const lo = bound(q.min), hi = bound(q.max);
  if (lo !== undefined && cmp(v, lo)! < 0) fail(`${q.name} must be at least ${q.min}`);
  if (hi !== undefined && cmp(v, hi)! > 0) fail(`${q.name} must be at most ${q.max}`);
  return isRat(v) ? `${v.n}/${v.d}` : String(v);
}

/** Properties a formula may use: names, and the parameters of parameterized ones. */
export type CompileOpts = { vars: string[]; knownProps?: Set<string>; params?: Map<string, ParamMeta[]> };

export function compile(src: string, opts: CompileOpts): Compiled {
  const toks = tokenize(src);
  let p = 0;
  const props = new Set<string>();
  const vars = new Set<string>();
  const peek = () => toks[p];
  const next = () => toks[p++];
  const isOp = (v: string) => peek().t === "op" && peek().v === v;
  const isWord = (v: string) => peek().t === "name" && peek().v === v;
  const span = (start: number) => src.slice(start, toks[p - 1].end).trim();
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError(`expected '${v}'`, peek().pos);
    next();
  };

  const expr = (): Node => or();
  const ifExpr = (start: number): Node => {
    const c = expr();
    if (!isWord("then")) throw new FormulaError("expected 'then'", peek().pos);
    next();
    const a = expr();
    if (!isWord("else")) throw new FormulaError("expected 'else'", peek().pos);
    next();
    const b = expr();
    const text = src.slice(start, toks[p - 1].end).trim();
    return (e) => {
      const cond = c(e);
      const v = cond ? a(e) : b(e);
      if (tracing) tracing.push({ kind: "arith", text, value: v, detail: `condition is ${cond ? "true" : "false"} → ${show(v)}` });
      return v;
    };
  };
  const or = (): Node => {
    let l = and();
    while (isWord("or") || isOp("|")) {
      next();
      const a = l, b = and();
      l = (e) => !!a(e) || !!b(e);
    }
    return l;
  };
  const and = (): Node => {
    let l = not();
    while (isWord("and")) {
      next();
      const a = l, b = not();
      l = (e) => !!a(e) && !!b(e);
    }
    return l;
  };
  const not = (): Node => {
    if (isWord("not")) {
      next();
      const a = not();
      return (e) => !a(e);
    }
    return comparison();
  };
  const CMP: Record<string, string> = { "==": "==", "=": "==", "!=": "!=", "≠": "!=", "<": "<", "<=": "<=", "≤": "<=", ">": ">", ">=": ">=", "≥": ">=" };
  const comparison = (): Node => {
    const start = peek().pos;
    const first = add();
    const parts: [string, Node][] = [];
    while (peek().t === "op" && CMP[peek().v]) parts.push([CMP[next().v], add()]);
    if (!parts.length) return first;
    const text = span(start);
    return (e) => {
      let left = first(e);
      const detail: string[] = [];
      let result = true;
      for (const [op, rn] of parts) {
        const right = rn(e);
        let ok: boolean;
        if (op === "==") ok = eq(left, right);
        else if (op === "!=") ok = left !== undefined && right !== undefined && !eq(left, right);
        else {
          const c = cmp(left, right);
          ok = c !== null && (op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0);
        }
        if (tracing) {
          const diff = isNum(left) && isNum(right) ? arith("-", right, left) : undefined;
          detail.push(`${show(left)} ${op} ${show(right)} is ${ok}${diff !== undefined ? ` (difference ${show(diff)})` : ""}`);
        }
        if (!ok) {
          result = false;
          if (!tracing) return false;
          break;
        }
        left = right;
      }
      if (tracing) tracing.push({ kind: "cmp", text, value: result, detail: detail.join("; ") });
      return result;
    };
  };
  const traceArith = (start: number, op: string, a: Node, b: Node): Node => {
    const text = span(start);
    return (e) => {
      const v = arith(op, a(e), b(e));
      if (tracing) tracing.push({ kind: "arith", text, value: v });
      return v;
    };
  };
  const add = (): Node => {
    const start = peek().pos;
    let l = mul();
    while (isOp("+") || isOp("-")) {
      const op = next().v, a = l, b = mul();
      l = traceArith(start, op, a, b);
    }
    return l;
  };
  const mul = (): Node => {
    const start = peek().pos;
    let l = unary();
    while (isOp("*") || isOp("/") || isOp("//") || isOp("%") || isWord("mod")) {
      let op = next().v;
      if (op === "%") op = "mod";
      const a = l, b = unary();
      l = traceArith(start, op, a, b);
    }
    return l;
  };
  const unary = (): Node => {
    if (isOp("-")) {
      next();
      const a = unary();
      return (e) => arith("-", 0n, a(e));
    }
    if (isOp("+")) {
      next();
      return unary();
    }
    return power();
  };
  const power = (): Node => {
    const start = peek().pos;
    const base = postfix();
    if (isOp("^") || isOp("**")) {
      next();
      const ex = unary();
      return traceArith(start, "^", base, ex);
    }
    return base;
  };
  const postfix = (): Node => {
    let n = primary();
    while (isOp("!")) {
      next();
      const a = n;
      n = (e) => {
        const v = a(e);
        if (!isInt(v) || v < 0n || v > 5000n) return undefined;
        let f = 1n;
        for (let i = 2n; i <= v; i++) f *= i;
        return f;
      };
    }
    return n;
  };
  /** Canonical ref of a property with the parameters that follow, up to the closing parenthesis. */
  const readParams = (prop: string, pos: number): string => {
    const ps = opts.params?.get(prop) ?? [];
    const fail = (m: string): never => {
      throw new FormulaError(`${prop}: ${m}`, pos);
    };
    if (!ps.length) fail("takes no parameters");
    const given = new Map<string, string>();
    let bare = 0;
    while (!isOp(")")) {
      let q: ParamMeta | undefined;
      if (peek().t === "name" && toks[p + 1].t === "op" && toks[p + 1].v === "=") {
        const k = next().v;
        next();
        q = ps.find((x) => x.name === k) ?? fail(`has no parameter '${k}' (parameters: ${ps.map((x) => x.name).join(", ")})`);
      } else {
        if (ps.length !== 1 || bare++) fail("give parameters as name=value");
        q = ps[0];
      }
      if (given.has(q.name)) fail(`parameter ${q.name} given twice`);
      let v: Val;
      if ((q.type === "str" || q.type === "enum") && peek().t === "name") v = next().v;
      else {
        const at = add(); // reading A or B here throws below: there are no objects
        try {
          v = at({});
        } catch {
          fail(`${q.name} must be a constant`);
        }
      }
      given.set(q.name, paramText(q, v, fail));
      if (isOp(",")) next();
      else if (!isOp(")")) throw new FormulaError("expected ',' or ')'", peek().pos);
    }
    const body = [...ps].sort((x, y) => (x.name < y.name ? -1 : 1)).map((x) => `${x.name}=${given.get(x.name) ?? x.default}`);
    return `${prop}(${body.join(",")})`;
  };
  const readProp = (name: string, key: string): Node => {
    vars.add(name);
    props.add(key);
    const text = `${name}.${key}`;
    return (e) => {
      const v = e[name].props[key];
      if (tracing) tracing.push({ kind: "prop", text, value: v });
      return v;
    };
  };
  /** After "name(": is this a property of an object, e.g. digit_sum(A) or mod(A, m=6)? */
  const isPropCall = (name: string): boolean => {
    if (!opts.knownProps?.has(name)) return false;
    const [a, b, c, d] = toks.slice(p, p + 4);
    if (a?.t !== "name" || !opts.vars.includes(a.v)) return false;
    if (b?.v === ")") return true;
    if (b?.v !== ",") return false;
    return !FUNCS[name] || (c?.t === "name" && d?.t === "op" && d.v === "=");
  };

  const primary = (): Node => {
    const tk = next();
    if (tk.t === "num") {
      const v = parseNumber(tk.v);
      return () => v;
    }
    if (tk.t === "op" && tk.v === "(") {
      const e = expr();
      expect(")");
      return e;
    }
    if (tk.t === "name") {
      if (tk.v === "if") return ifExpr(tk.pos); // if c then a else b (the else branch extends to the end)
      if (tk.v === "true" || tk.v === "false") {
        const v = tk.v === "true";
        return () => v;
      }
      if (isOp("(")) {
        next();
        if (isPropCall(tk.v)) {
          const name = next().v;
          let key = tk.v;
          if (isOp(",")) {
            next();
            key = readParams(tk.v, tk.pos);
          }
          expect(")");
          return readProp(name, key);
        }
        const f = FUNCS[tk.v];
        if (!f && opts.knownProps?.has(tk.v))
          throw new FormulaError(`${tk.v}(…) needs ${opts.vars.join(" or ")} itself here: properties of other numbers aren't loaded for connection rules`, tk.pos);
        if (!f) throw new FormulaError(`unknown function '${tk.v}' (known: ${FUNCTION_NAMES.join(", ")})`, tk.pos);
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) {
            next();
            args.push(expr());
          }
        }
        expect(")");
        const [lo, hi] = ARITY[tk.v] ?? [0, 99];
        if (args.length < lo || args.length > hi)
          throw new FormulaError(`${tk.v}() takes ${lo === hi ? lo : `${lo} or ${hi}`} argument${hi === 1 ? "" : "s"}`, tk.pos);
        const text = span(tk.pos);
        return (e) => {
          const v = f(args.map((a) => a(e)));
          if (tracing) tracing.push({ kind: "call", text, value: v });
          return v;
        };
      }
      if (!opts.vars.includes(tk.v))
        throw new FormulaError(`unknown name '${tk.v}' (use ${opts.vars.join(" or ")}, e.g. ${opts.vars[0]}.digit_sum)`, tk.pos);
      const name = tk.v;
      vars.add(name);
      if (isOp(".")) {
        next();
        const pt = next();
        if (pt.t !== "name") throw new FormulaError("expected a property name after '.'", pt.pos);
        const prop = pt.v;
        if (prop === "index") return (e) => BigInt(e[name].index);
        if (prop === "value") return (e) => e[name].v;
        if (opts.knownProps && !opts.knownProps.has(prop)) throw new FormulaError(`unknown property '${prop}'`, pt.pos);
        // parameters: the key becomes the canonical ref of that instance, e.g. mod(m=6)
        let key = prop;
        if (isOp("(")) {
          next();
          key = readParams(prop, pt.pos);
          next();
        }
        return readProp(name, key);
      }
      return (e) => e[name].v;
    }
    throw new FormulaError(tk.t === "eof" ? "formula ends unexpectedly" : `unexpected '${tk.v}'`, tk.pos);
  };

  if (!src.trim()) throw new FormulaError("empty formula", 0);
  const fn = expr();
  if (peek().t !== "eof") throw new FormulaError(`unexpected '${peek().v}'`, peek().pos);
  return { fn, props, vars };
}
