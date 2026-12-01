// Highlight / grey-out / hide rules. Semantics mirror backend numlab/core/conditions.py.
import { useEffect, useMemo } from "react";
import type { CSSProperties } from "react";
import type { Cond, Op, PropMeta } from "../api/client";
import { requestValues, useValuesVersion, values } from "../api/live";
import { useSettings } from "../api/settings";
import { isError, isFrac, toBigInt, toFrac, type Item, type Wire } from "../api/wire";

export type RuleStyle = {
  text?: string | null;
  underline?: string | null;
  bg?: string | null;
  border?: string | null;
  bold?: boolean;
};

export type Rule = {
  id: string;
  enabled: boolean;
  prop: string;
  op: Op;
  valueText?: string;
  value?: Wire;
  effect: "style" | "dim" | "hide";
  style: RuleStyle;
};

export type Deco = { style: RuleStyle; dim: boolean; hidden: boolean };

export const OP_LABELS: Record<Op, string> = {
  true: "is true",
  false: "is false",
  eq: "=",
  ne: "≠",
  lt: "<",
  le: "≤",
  gt: ">",
  ge: "≥",
  defined: "is defined",
  error: "is undefined",
};

export function opsFor(type: string): Op[] {
  if (type === "bool") return ["true", "false", "error"];
  if (type === "int" || type === "float" || type === "rational") return ["eq", "ne", "lt", "le", "gt", "ge", "defined", "error"];
  if (type === "enum" || type === "str") return ["eq", "ne", "error"];
  return ["eq", "ne", "defined", "error"];
}

export const needsValue = (op: Op) => !["true", "false", "defined", "error"].includes(op);

export const RULE_COLORS = ["#e5484d", "#46a758", "#f5d90a", "#3e63dd", "#8e4ec6", "#f76b15", "#12a594", "#d6409f"];

const intWire = (b: bigint): Wire => (b >= -(2n ** 53n) + 1n && b <= 2n ** 53n - 1n ? Number(b) : { $int: b.toString() });

/** Reduced fraction as a wire value (a plain integer when the denominator is 1). */
function fracWire(n: bigint, d: bigint): Wire | undefined {
  if (d === 0n) return undefined;
  let a = n < 0n ? -n : n, b = d;
  while (b) [a, b] = [b, a % b];
  n /= a || 1n;
  d /= a || 1n;
  return d === 1n ? intWire(n) : { $frac: { n: intWire(n), d: intWire(d), approx: Number(n) / Number(d) } };
}

/** Parse rule input text into a wire value: integers (incl. exact 1e6 / 2.5e3) or plain strings. */
export function parseValueText(text: string, type: string): Wire | undefined {
  const t = text.trim().replace(/[_,\s]/g, "");
  if (type === "rational") {
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:\/(\d+))?$/.exec(t); // 3/2, 1.5, 7 (exact)
    if (!m || (m[3] && m[4])) return undefined;
    return fracWire(BigInt(m[1] + m[2] + (m[3] ?? "")), m[4] ? BigInt(m[4]) : 10n ** BigInt((m[3] ?? "").length));
  }
  if (type === "int" || type === "float" || type === "int_list" || type === "factorization") {
    let m = t.match(/^-?\d+$/);
    let b: bigint | null = m ? BigInt(t) : null;
    m = t.match(/^(-?)(\d+)(?:\.(\d+))?e(\d+)$/i);
    if (m) {
      const frac = m[3] ?? "";
      const exp = parseInt(m[4], 10);
      if (frac.length <= exp) b = BigInt(m[1] + m[2] + frac + "0".repeat(exp - frac.length));
    }
    if (b === null) {
      if (type === "float" && !isNaN(parseFloat(t))) return parseFloat(t);
      if (t.startsWith("[")) {
        try {
          return JSON.parse(t);
        } catch {
          return undefined;
        }
      }
      return undefined;
    }
    return intWire(b);
  }
  return text;
}

/** Canonical key for equality (number 5 and {$int:"5"} compare equal). */
export function wireKey(w: Wire | undefined): string {
  if (w === undefined) return "?";
  const b = toBigInt(w);
  if (b !== null) return "i:" + b.toString();
  if (isFrac(w)) return `f:${wireKey(w.$frac.n)}/${wireKey(w.$frac.d)}`;
  if (typeof w === "boolean") return "b:" + w;
  if (typeof w === "string") return "s:" + w;
  if (Array.isArray(w)) return "[" + w.map(wireKey).join(",") + "]";
  return JSON.stringify(w);
}

function compare(a: Wire, b: Wire): number | null {
  const x = toBigInt(a);
  const y = toBigInt(b);
  if (x !== null && y !== null) return x < y ? -1 : x > y ? 1 : 0;
  if (isFrac(a) || isFrac(b)) {
    const p = toFrac(a), q = toFrac(b);
    if (p && q) {
      const l = p[0] * q[1], r = q[0] * p[1];
      return l < r ? -1 : l > r ? 1 : 0;
    }
    const f = (w: Wire) => (isFrac(w) ? Number(w.$frac.approx) : typeof w === "number" ? w : Number(toBigInt(w) ?? NaN));
    return isNaN(f(a)) || isNaN(f(b)) ? null : f(a) - f(b);
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (x !== null && typeof b === "number") return Number(x) - b;
  if (typeof a === "number" && y !== null) return a - Number(y);
  return null;
}

/** true / false, or null while the value is still being computed. */
export function evalCond(op: Op, v: Wire | undefined, target?: Wire): boolean | null {
  if (v === undefined) return null;
  if (op === "error") return isError(v) || v === null;
  if (isError(v) || v === null) return false;
  if (op === "defined") return true;
  if (op === "true") return v === true;
  if (op === "false") return v === false;
  if (target === undefined) return null;
  if (op === "eq") return wireKey(v) === wireKey(target);
  if (op === "ne") return wireKey(v) !== wireKey(target);
  if (typeof v === "boolean") return false;
  const c = compare(v, target);
  if (c === null) return false;
  return op === "lt" ? c < 0 : op === "le" ? c <= 0 : op === "gt" ? c > 0 : c >= 0;
}

export const ruleValid = (r: Rule) => !needsValue(r.op) || r.value !== undefined;
export const activeRules = (rules: Rule[]) => rules.filter((r) => r.enabled && ruleValid(r));

export function ruleToCond(r: Rule): Cond {
  return needsValue(r.op) ? { prop: r.prop, op: r.op, value: r.value } : { prop: r.prop, op: r.op };
}

export function decorate(rules: Rule[], rec: Record<string, Wire> | undefined): Deco {
  const d: Deco = { style: {}, dim: false, hidden: false };
  for (const r of rules) {
    if (evalCond(r.op, rec?.[r.prop], r.value) !== true) continue;
    if (r.effect === "hide") d.hidden = true;
    else if (r.effect === "dim") d.dim = true;
    else d.style = { ...d.style, ...Object.fromEntries(Object.entries(r.style).filter(([, v]) => v)) };
  }
  return d;
}

/** Tile container styling: fill and border. */
export function tileCss(s: RuleStyle): CSSProperties {
  return {
    background: s.bg ? `color-mix(in srgb, ${s.bg} 38%, var(--panel-2))` : undefined,
    borderColor: s.border ?? undefined,
    boxShadow: s.border ? `0 0 0 1px ${s.border} inset` : undefined,
  };
}

/** The tile's number: text color, underline, weight (not inherited by property sub-tiles). */
export function tileNumCss(s: RuleStyle): CSSProperties {
  return {
    color: s.text ?? undefined,
    textDecoration: s.underline ? `underline ${s.underline} 3px` : undefined,
    textUnderlineOffset: s.underline ? "4px" : undefined,
    fontWeight: s.bold ? 700 : undefined,
  };
}

export function textCss(s: RuleStyle): CSSProperties {
  return {
    color: s.text ?? undefined,
    textDecoration: s.underline ? `underline ${s.underline} 2px` : undefined,
    textUnderlineOffset: s.underline ? "3px" : undefined,
    background: s.bg ? `color-mix(in srgb, ${s.bg} 40%, transparent)` : undefined,
    outline: s.border ? `1px solid ${s.border}` : undefined,
    fontWeight: s.bold ? 700 : undefined,
  };
}

export type Row = { item: Item; index: number; deco: Deco; big: boolean };

/**
 * Fetch the properties needed for rules, sub-tiles and hover for the visible page, and compute
 * each item's decoration. Re-renders as values stream in.
 */
export function useRows(
  cls: string,
  items: Item[],
  offset: number,
  rules: Rule[],
  extraProps: string[],
  owner: string,
  hover: { prop: string; value: Wire } | null,
) {
  useValuesVersion();
  const epoch = useSettings((s) => s.epoch);
  const active = activeRules(rules);
  const needed = useMemo(
    () => [...new Set([...active.map((r) => r.prop), ...extraProps, ...(hover ? [hover.prop] : [])])].sort(),
    [JSON.stringify(active.map((r) => r.prop)), extraProps.join(), hover?.prop],
  );
  const idsKey = items.map((i) => i.id).join(",");
  useEffect(() => {
    if (!needed.length || !items.length) return;
    const ids = items.map((i) => i.id);
    requestValues(cls, ids, needed, { pool: ids.length > 200 ? "batch" : "interactive", owner }).catch(() => {});
  }, [needed.join(), idsKey, epoch]);

  const hoverKey = hover ? wireKey(hover.value) : null;
  const rows: Row[] = [];
  let hidden = 0;
  items.forEach((item, i) => {
    const rec = values.get(cls, item.id);
    const deco = decorate(active, rec);
    if (deco.hidden) {
      hidden++;
      return;
    }
    const big = !!hover && rec?.[hover.prop] !== undefined && wireKey(rec[hover.prop]) === hoverKey;
    rows.push({ item, index: offset + i, deco, big });
  });
  return { rows, hidden };
}

export function migrateRules(params: { rules?: Rule[]; colorBy?: string | null }): Rule[] {
  if (params.rules) return params.rules;
  if (params.colorBy)
    return [{ id: "r0", enabled: true, prop: params.colorBy, op: "true", effect: "style", style: { bg: RULE_COLORS[1] } }];
  return [];
}

export function newRule(meta: PropMeta[], n: number): Rule {
  const p = meta.find((m) => m.name === "is_prime") ?? meta[0];
  return {
    id: Math.random().toString(36).slice(2, 9),
    enabled: true,
    prop: p?.ref ?? "",
    op: p?.result_type === "bool" ? "true" : "defined",
    effect: "style",
    style: { bg: RULE_COLORS[n % RULE_COLORS.length] },
  };
}
