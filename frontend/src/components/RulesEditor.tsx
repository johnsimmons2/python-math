import { useLayoutEffect, useRef, useState } from "react";
import type { PropMeta } from "../api/client";
import { AddInstance } from "./InstanceEditor";
import { needsValue, newRule, OP_LABELS, opsFor, parseValueText, RULE_COLORS, ruleValid, type Rule, type RuleStyle } from "../views/rules";

const STYLE_KEYS: { key: keyof RuleStyle; label: string; title: string }[] = [
  { key: "bg", label: "Fill", title: "Tile / point fill color" },
  { key: "text", label: "Text", title: "Text color" },
  { key: "underline", label: "Underline", title: "Underline color" },
  { key: "border", label: "Border", title: "Border / ring color" },
];

function StyleToggle({ rule, k, onChange }: { rule: Rule; k: (typeof STYLE_KEYS)[number]; onChange: (r: Rule) => void }) {
  const val = rule.style[k.key] as string | null | undefined;
  return (
    <span className={`style-toggle ${val ? "on" : ""}`} title={k.title}>
      <label>
        <input
          type="checkbox"
          checked={!!val}
          onChange={(e) =>
            onChange({ ...rule, style: { ...rule.style, [k.key]: e.target.checked ? RULE_COLORS[STYLE_KEYS.indexOf(k)] : null } })
          }
        />
        {k.label}
      </label>
      {val && (
        <input type="color" value={val} onChange={(e) => onChange({ ...rule, style: { ...rule.style, [k.key]: e.target.value } })} />
      )}
    </span>
  );
}

export function RulesEditor({
  cls,
  rules,
  meta,
  onChange,
  onClose,
}: {
  cls: string;
  rules: Rule[];
  meta: PropMeta[];
  onChange: (rules: Rule[]) => void;
  onClose: () => void;
}) {
  const byName = Object.fromEntries(meta.map((m) => [m.ref, m]));
  // keep the popover inside the viewport
  const box = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (r) setShift(Math.min(0, window.innerWidth - 8 - (r.right - shift)));
  });
  const set = (i: number, r: Rule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= rules.length) return;
    const next = [...rules];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className="rules-pop" ref={box} style={{ left: shift }} onClick={(e) => e.stopPropagation()}>
      <div className="drawer-head">
        <b>Highlight, grey out &amp; hide</b>
        <span className="muted small">&nbsp;· rules apply top to bottom; later styles win</span>
        <span className="spacer" />
        <button className="link" onClick={onClose}>
          close
        </button>
      </div>
      <div className="rules-list">
        {rules.length === 0 && <div className="muted">No rules yet. Add one to color, grey out or hide objects by their properties.</div>}
        {rules.map((r, i) => {
          const m = byName[r.prop];
          const type = m?.result_type ?? "int";
          return (
            <div key={r.id} className={`rule ${r.enabled ? "" : "off"} ${ruleValid(r) ? "" : "invalid"}`}>
              <div className="rule-line">
                <input type="checkbox" checked={r.enabled} title="enabled" onChange={(e) => set(i, { ...r, enabled: e.target.checked })} />
                <select
                  value={r.prop}
                  onChange={(e) => {
                    const nm = byName[e.target.value];
                    const ops = opsFor(nm?.result_type ?? "int");
                    set(i, { ...r, prop: e.target.value, op: ops.includes(r.op) ? r.op : ops[0], value: undefined, valueText: "" });
                  }}
                >
                  {meta.map((p) => (
                    <option key={p.ref} value={p.ref}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <select value={r.op} onChange={(e) => set(i, { ...r, op: e.target.value as Rule["op"] })}>
                  {opsFor(type).map((op) => (
                    <option key={op} value={op}>
                      {OP_LABELS[op]}
                    </option>
                  ))}
                </select>
                {needsValue(r.op) && (
                  <input
                    className="rule-value"
                    placeholder={type === "enum" ? "e.g. abundant" : type === "rational" ? "e.g. 3/2 or 1.5" : "value"}
                    value={r.valueText ?? ""}
                    onChange={(e) => set(i, { ...r, valueText: e.target.value, value: parseValueText(e.target.value, type) })}
                  />
                )}
                <select value={r.effect} onChange={(e) => set(i, { ...r, effect: e.target.value as Rule["effect"] })}>
                  <option value="style">→ highlight</option>
                  <option value="dim">→ grey out</option>
                  <option value="hide">→ hide</option>
                </select>
                <span className="spacer" />
                <button className="icon" title="move up" onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button className="icon" title="move down" onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button className="icon" title="delete rule" onClick={() => onChange(rules.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
              {r.effect === "style" && (
                <div className="rule-line styles">
                  {STYLE_KEYS.map((k) => (
                    <StyleToggle key={k.key} rule={r} k={k} onChange={(nr) => set(i, nr)} />
                  ))}
                  <span className={`style-toggle ${r.style.bold ? "on" : ""}`}>
                    <label>
                      <input type="checkbox" checked={!!r.style.bold} onChange={(e) => set(i, { ...r, style: { ...r.style, bold: e.target.checked } })} />
                      Bold
                    </label>
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="rules-foot">
        <button onClick={() => onChange([...rules, newRule(meta, rules.length)])}>+ Add rule</button>
        <AddInstance cls={cls} />
        {rules.length > 0 && (
          <button className="link" onClick={() => onChange([])}>
            clear all
          </button>
        )}
      </div>
    </div>
  );
}
