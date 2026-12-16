// Equations over the objects in a matrix-lab tab, e.g.  2A·B − C^T,  inv(A)*b,  kron(X, Y) + I(4).
// Labels refer to other objects; i is the imaginary unit. Shape errors name the failing piece.
import * as N from "./num";
import * as T from "./tensor";
import type { Tensor } from "./tensor";
import { MathError, ShapeError } from "./tensor";

type Tok = { t: "num" | "id" | "op"; v: string; pos: number };

export type Ast =
  | { k: "num"; v: N.C; src: string }
  | { k: "ref"; name: string; src: string }
  | { k: "call"; fn: string; args: Ast[]; src: string }
  | { k: "bin"; op: string; a: Ast; b: Ast; src: string }
  | { k: "neg"; a: Ast; src: string }
  | { k: "post"; op: "T" | "H"; a: Ast; src: string }
  | { k: "pow"; a: Ast; e: bigint; src: string }
  | { k: "list"; t: Tensor; src: string };

export class ExprError extends Error {}

export const FUNCS: Record<string, { args: string; doc: string; op?: string }> = {
  det: { args: "A", doc: "determinant", op: "det" },
  tr: { args: "A", doc: "trace", op: "trace" },
  inv: { args: "A", doc: "inverse", op: "inverse" },
  T: { args: "A", doc: "transpose (also A^T or A')", op: "transpose" },
  dag: { args: "A", doc: "conjugate transpose (also A^H or A†)", op: "dagger" },
  conj: { args: "A", doc: "complex conjugate", op: "conj" },
  rank: { args: "A", doc: "rank", op: "rank" },
  rref: { args: "A", doc: "reduced row echelon form", op: "rref" },
  kron: { args: "A, B", doc: "Kronecker product (also A ⊗ B)", op: "kron" },
  outer: { args: "A, B", doc: "tensor product", op: "outer" },
  had: { args: "A, B", doc: "entrywise product (also A .* B)", op: "hadamard" },
  dsum: { args: "A, B", doc: "direct sum", op: "dsum" },
  comm: { args: "A, B", doc: "commutator AB − BA", op: "comm" },
  acomm: { args: "A, B", doc: "anticommutator AB + BA", op: "acomm" },
  contract: { args: "A, i, j", doc: "sum over axes i and j", op: "contract" },
  reshape: { args: "A, n, m, …", doc: "same entries, new shape", op: "reshape" },
  permute: { args: "A, i, j, …", doc: "reorder axes", op: "permute" },
  I: { args: "n", doc: "n×n identity" },
  zeros: { args: "n, m, …", doc: "zero tensor" },
  ones: { args: "n, m, …", doc: "tensor of ones" },
};

function lex(s: string): Tok[] {
  const out: Tok[] = [];
  let p = 0;
  while (p < s.length) {
    const c = s[p];
    if (/\s/.test(c)) {
      p++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(p));
    if (num) {
      out.push({ t: "num", v: num[0], pos: p });
      p += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(p));
    if (id) {
      out.push({ t: "id", v: id[0], pos: p });
      p += id[0].length;
      continue;
    }
    if (s.startsWith(".*", p)) {
      out.push({ t: "op", v: ".*", pos: p });
      p += 2;
      continue;
    }
    if (c === "[") {
      // a literal tensor: read to the matching bracket
      let depth = 0;
      let q = p;
      for (; q < s.length; q++) {
        if (s[q] === "[") depth++;
        else if (s[q] === "]" && --depth === 0) break;
      }
      if (depth) throw new ExprError("unclosed [");
      out.push({ t: "op", v: "[lit", pos: p });
      out.push({ t: "num", v: s.slice(p, q + 1), pos: p });
      p = q + 1;
      continue;
    }
    if ("+-−*·@/^(),'ᵀ†∘⊗⊕".includes(c)) {
      out.push({ t: "op", v: c === "−" ? "-" : c === "@" || c === "·" ? "*" : c === "ᵀ" ? "'" : c, pos: p });
      p++;
      continue;
    }
    throw new ExprError(`unexpected “${c}” at position ${p + 1}`);
  }
  return out;
}

export function parse(src: string): Ast {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek().v === v;
  const take = (v: string) => {
    if (!isOp(v)) throw new ExprError(`expected “${v}”${peek() ? ` at position ${peek().pos + 1}` : " at the end"}`);
    p++;
  };
  const text = (a: number, b: number) => src.slice(toks[a].pos, b < toks.length ? toks[b].pos : src.length).trim();

  const expr = (): Ast => {
    const s0 = p;
    let a = term();
    while (isOp("+") || isOp("-")) {
      const op = toks[p++].v;
      const b = term();
      a = { k: "bin", op, a, b, src: text(s0, p) };
    }
    return a;
  };
  const startsPrimary = () => {
    const t = peek();
    return !!t && (t.t === "num" || t.t === "id" || (t.t === "op" && (t.v === "(" || t.v === "[lit")));
  };
  const term = (): Ast => {
    const s0 = p;
    let a = unary();
    for (;;) {
      let op: string;
      if (isOp("*") || isOp("/") || isOp(".*") || isOp("∘") || isOp("⊗") || isOp("⊕")) op = toks[p++].v;
      else if (startsPrimary()) op = "*"; // implicit product: 2A, 2(A+B), A B
      else break;
      const b = unary();
      a = { k: "bin", op, a, b, src: text(s0, p) };
    }
    return a;
  };
  const unary = (): Ast => {
    const s0 = p;
    if (isOp("-")) {
      p++;
      const a = unary();
      return { k: "neg", a, src: text(s0, p) };
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return power();
  };
  const power = (): Ast => {
    const s0 = p;
    let a = postfix();
    if (isOp("^")) {
      p++;
      const t = peek();
      if (t?.t === "id" && (t.v === "T" || t.v === "H")) {
        p++;
        a = { k: "post", op: t.v, a, src: text(s0, p) };
      } else {
        let sign = 1n;
        if (isOp("-")) {
          p++;
          sign = -1n;
        } else if (isOp("(")) {
          // ^(-1)
          p++;
          if (isOp("-")) {
            p++;
            sign = -1n;
          }
          const e = peek();
          if (e?.t !== "num" || !/^\d+$/.test(e.v)) throw new ExprError("exponent must be a whole number");
          p++;
          take(")");
          return { k: "pow", a, e: sign * BigInt(e.v), src: text(s0, p) };
        }
        const e = peek();
        if (e?.t !== "num" || !/^\d+$/.test(e.v)) throw new ExprError("exponent must be a whole number, T or H");
        p++;
        a = { k: "pow", a, e: sign * BigInt(e.v), src: text(s0, p) };
      }
    }
    while (isOp("'") || isOp("†")) {
      const op = toks[p++].v === "†" ? "H" : "T";
      a = { k: "post", op, a, src: text(s0, p) };
    }
    return a;
  };
  const postfix = (): Ast => {
    const s0 = p;
    let a = primary();
    while (isOp("'") || isOp("†")) {
      const op = toks[p++].v === "†" ? "H" : "T";
      a = { k: "post", op, a, src: text(s0, p) };
    }
    return a;
  };
  const primary = (): Ast => {
    const t = peek();
    const s0 = p;
    if (!t) throw new ExprError("expression ends too early");
    if (t.t === "num") {
      p++;
      const v = N.parseC(t.v);
      if (!v) throw new ExprError(`bad number “${t.v}”`);
      // 2i, 3.5i
      if (peek()?.t === "id" && peek().v === "i") {
        p++;
        return { k: "num", v: N.mul(v, N.I), src: text(s0, p) };
      }
      return { k: "num", v, src: t.v };
    }
    if (t.t === "op" && t.v === "[lit") {
      p++;
      const lit = toks[p++];
      try {
        return { k: "list", t: T.fromNested(lit.v), src: lit.v };
      } catch (e: any) {
        throw new ExprError(e.message);
      }
    }
    if (t.t === "id") {
      p++;
      if (t.v in FUNCS && isOp("(")) {
        p++;
        const args: Ast[] = [];
        if (!isOp(")"))
          for (;;) {
            args.push(expr());
            if (isOp(",")) {
              p++;
              continue;
            }
            break;
          }
        take(")");
        return { k: "call", fn: t.v, args, src: text(s0, p) };
      }
      if (t.v === "i") return { k: "num", v: N.I, src: "i" };
      return { k: "ref", name: t.v, src: t.v };
    }
    if (t.v === "(") {
      p++;
      const a = expr();
      take(")");
      return a;
    }
    throw new ExprError(`unexpected “${t.v}” at position ${t.pos + 1}`);
  };

  if (!toks.length) throw new ExprError("empty equation");
  const ast = expr();
  if (p < toks.length) throw new ExprError(`unexpected “${toks[p].v}” at position ${toks[p].pos + 1}`);
  return ast;
}

/** Labels an equation refers to (its dependencies in the graph). */
export function refs(ast: Ast, out = new Set<string>()): Set<string> {
  switch (ast.k) {
    case "ref":
      out.add(ast.name);
      break;
    case "call":
      ast.args.forEach((a) => refs(a, out));
      break;
    case "bin":
      refs(ast.a, out);
      refs(ast.b, out);
      break;
    case "neg":
    case "post":
    case "pow":
      refs(ast.a, out);
      break;
  }
  return out;
}

const intArg = (t: Tensor, what: string): number => {
  const v = t.shape.length === 0 ? N.asInt(t.data[0]) : null;
  if (v === null) throw new ShapeError(`${what} must be a whole-number scalar`);
  return Number(v);
};

/** Evaluate; errors carry the sub-expression that failed. */
export function evaluate(ast: Ast, lookup: (name: string) => Tensor): Tensor {
  const at = (a: Ast, f: () => Tensor): Tensor => {
    try {
      return f();
    } catch (e: any) {
      if (e instanceof ExprError || e?.located) throw e;
      const err = new (e instanceof ShapeError ? ShapeError : e instanceof MathError ? MathError : ExprError)(
        `${e.message}  — in “${a.src}”`,
      );
      (err as any).located = true;
      throw err;
    }
  };
  const ev = (a: Ast): Tensor => {
    switch (a.k) {
      case "num":
        return T.scalar(a.v);
      case "list":
        return a.t;
      case "ref":
        return lookup(a.name);
      case "neg":
        return T.neg(ev(a.a));
      case "post": {
        const x = ev(a.a);
        return at(a, () => (a.op === "T" ? T.transpose(x) : T.dagger(x)));
      }
      case "pow": {
        const x = ev(a.a);
        return at(a, () => T.power(x, a.e));
      }
      case "bin": {
        const x = ev(a.a);
        const y = ev(a.b);
        return at(a, () => {
          switch (a.op) {
            case "+":
              return T.add(x, y);
            case "-":
              return T.sub(x, y);
            case "*":
              return T.mul(x, y);
            case "/":
              return T.divide(x, y);
            case ".*":
            case "∘":
              return T.hadamard(x, y);
            case "⊗":
              return T.kron(x, y);
            case "⊕":
              return T.directSum(x, y);
          }
          throw new ExprError(`unknown operator ${a.op}`);
        });
      }
      case "call": {
        const args = a.args.map(ev);
        return at(a, () => call(a.fn, args));
      }
    }
  };
  return ev(ast);
}

function call(fn: string, args: Tensor[]): Tensor {
  const need = (n: number) => {
    if (args.length !== n) throw new ExprError(`${fn}(${FUNCS[fn].args}) takes ${n} argument${n === 1 ? "" : "s"}, got ${args.length}`);
  };
  const dims = (xs: Tensor[]) => xs.map((x, k) => intArg(x, `size ${k + 1}`));
  switch (fn) {
    case "det":
      return need(1), T.det(args[0]);
    case "tr":
      return need(1), T.trace(args[0]);
    case "inv":
      return need(1), T.inverse(args[0]);
    case "T":
      return need(1), T.transpose(args[0]);
    case "dag":
      return need(1), T.dagger(args[0]);
    case "conj":
      return need(1), T.conj(args[0]);
    case "rank":
      return need(1), T.rank(args[0]);
    case "rref":
      return need(1), T.rref(args[0]);
    case "kron":
      return need(2), T.kron(args[0], args[1]);
    case "outer":
      return need(2), T.outer(args[0], args[1]);
    case "had":
      return need(2), T.hadamard(args[0], args[1]);
    case "dsum":
      return need(2), T.directSum(args[0], args[1]);
    case "comm":
      return need(2), T.commutator(args[0], args[1]);
    case "acomm":
      return need(2), T.anticommutator(args[0], args[1]);
    case "contract":
      return need(3), T.contract(args[0], intArg(args[1], "axis i"), intArg(args[2], "axis j"));
    case "reshape":
      if (args.length < 2) throw new ExprError("reshape(A, n, …) needs a tensor and at least one size");
      return T.reshape(args[0], dims(args.slice(1)));
    case "permute":
      if (args.length < 2) throw new ExprError("permute(A, i, …) needs a tensor and an axis order");
      return T.permute(args[0], dims(args.slice(1)));
    case "I": {
      need(1);
      const n = intArg(args[0], "n");
      if (n < 1 || n * n > T.MAX_ENTRIES) throw new ShapeError(`I(${n}) is out of range`);
      return T.identity(n);
    }
    case "zeros":
    case "ones": {
      const s = dims(args);
      if (s.some((d) => d < 1)) throw new ShapeError("sizes must be at least 1");
      if (T.size(s) > T.MAX_ENTRIES) throw new ShapeError("too many entries");
      const t = T.tensor(s);
      if (fn === "ones") t.data.fill(N.ONE);
      return t;
    }
  }
  throw new ExprError(`unknown function ${fn}`);
}
