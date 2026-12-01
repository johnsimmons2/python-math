// Safe math-style formula compiler (no eval). Used by graph connection rules, where a formula is
// evaluated for every pair of objects A and B, e.g. `B.collatz_steps < A.collatz_steps`.
// Integers are exact (BigInt); `/` stays exact when it divides evenly, otherwise gives a float.
import { isError, isFrac, toBigInt, type Wire } from "../api/wire";

export type Val = bigint | number | boolean | string | Val[] | undefined;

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
  if (isFrac(w)) return Number(w.$frac.approx); // exact rationals in formulas come with Milestone 3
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
const isNum = (v: Val): v is bigint | number => typeof v === "bigint" || typeof v === "number";
const toF = (v: bigint | number) => (typeof v === "bigint" ? Number(v) : v);

function parseNumber(s: string): Val {
  if (/^\d+$/.test(s)) return BigInt(s);
  const m = /^(\d+)(?:\.(\d+))?[eE]\+?(\d+)$/.exec(s);
  if (m && (m[2] ?? "").length <= +m[3]) return BigInt(m[1] + (m[2] ?? "") + "0".repeat(+m[3] - (m[2] ?? "").length));
  return parseFloat(s);
}

function arith(op: string, a: Val, b: Val): Val {
  if (!isNum(a) || !isNum(b)) return undefined;
  if (isInt(a) && isInt(b)) {
    switch (op) {
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return b === 0n ? undefined : a % b === 0n ? a / b : Number(a) / Number(b);
      case "//": {
        if (b === 0n) return undefined;
        const q = a / b;
        return (a % b !== 0n && (a < 0n) !== (b < 0n)) ? q - 1n : q;
      }
      case "mod": return b === 0n ? undefined : ((a % b) + b) % b;
      case "^": return b < 0n ? Number(a) ** Number(b) : b > 100_000n ? undefined : a ** b;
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

function cmp(a: Val, b: Val): number | null {
  if (isInt(a) && isInt(b)) return a < b ? -1 : a > b ? 1 : 0;
  if (isNum(a) && isNum(b)) return toF(a) - toF(b);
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

const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
};

const FUNCS: Record<string, (args: Val[]) => Val> = {
  abs: ([a]) => (isInt(a) ? (a < 0n ? -a : a) : typeof a === "number" ? Math.abs(a) : undefined),
  gcd: (xs) => (xs.every(isInt) ? (xs as bigint[]).reduce(gcd) : undefined),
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
  floor: ([a]) => (isInt(a) ? a : typeof a === "number" ? BigInt(Math.floor(a)) : undefined),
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
  if (Array.isArray(v)) return `[${v.slice(0, 8).map((x) => show(x, 12)).join(", ")}${v.length > 8 ? ", …" : ""}]`;
  return String(v);
}

// ------------------------------------------------------------------ parser -> closures
type Node = (env: Env) => Val;

export function compile(src: string, opts: { vars: string[]; knownProps?: Set<string> }): Compiled {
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
        const f = FUNCS[tk.v];
        if (!f) throw new FormulaError(`unknown function '${tk.v}' (known: ${FUNCTION_NAMES.join(", ")})`, tk.pos);
        next();
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) {
            next();
            args.push(expr());
          }
        }
        expect(")");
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
        props.add(prop);
        const text = `${name}.${prop}`;
        return (e) => {
          const v = e[name].props[prop];
          if (tracing) tracing.push({ kind: "prop", text, value: v });
          return v;
        };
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
