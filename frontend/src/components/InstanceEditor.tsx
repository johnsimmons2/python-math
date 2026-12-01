// Populate a parameterized property with values: a single value, a {list}, an interval with a step,
// or a union of them. Shows what it expands to while typing; the server is the authority.
import { useEffect, useRef, useState } from "react";
import { api, type PropMeta } from "../api/client";
import type { Expansion } from "../api/instances";
import { mergeDomains } from "../api/instances";
import { useTabProps } from "../api/props";
import { useTab } from "../panels/tabContext";

export function InstanceEditor({
  p,
  initial,
  saveLabel,
  allowEmpty = false,
  onSave,
  onCancel,
}: {
  p: PropMeta;
  initial?: Record<string, string>;
  saveLabel: string;
  allowEmpty?: boolean; // saving an empty field removes the values
  onSave: (d: Record<string, string>) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(initial ?? {});
  const [res, setRes] = useState<{ key: string; r: Expansion } | null>(null);
  const key = JSON.stringify(Object.entries(draft).filter(([, v]) => v.trim()));
  const empty = key === "[]";
  const run = useRef(0);
  useEffect(() => {
    const my = ++run.current;
    if (empty) return;
    const t = setTimeout(() => {
      api
        .expandInstances(p.cls, [{ prop: p.name, domains: draft }])
        .then((x) => run.current === my && setRes({ key, r: x.results[0] }))
        .catch((e) => run.current === my && setRes({ key, r: { instances: [], notes: [], count: 0, error: e.message } }));
    }, 200);
    return () => clearTimeout(t);
  }, [key]);
  const cur = res?.key === key ? res.r : null;
  const ok = empty ? allowEmpty : !!cur && !cur.error && cur.count > 0;
  const submit = () => ok && onSave(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)));
  const shown = cur?.instances.slice(0, 8).map((i) => Object.values(i.params).join(", ")) ?? [];
  return (
    <div className="inst-editor" onClick={(e) => e.stopPropagation()}>
      {p.params.map((q, k) => (
        <label key={q.name} title={q.description}>
          <span>
            {q.name} <span className="muted small">{q.label !== q.name ? q.label : ""}</span>
          </span>
          <input
            autoFocus={k === 0}
            spellCheck={false}
            aria-invalid={!!cur?.error}
            placeholder={q.choices ? `{${q.choices.join(", ")}}` : q.type === "str" ? "text" : "7   {2,3,5}   [1,5]   (1,3];0.5"}
            value={draft[q.name] ?? ""}
            onChange={(e) => setDraft({ ...draft, [q.name]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") onCancel?.();
            }}
          />
        </label>
      ))}
      <div className="inst-preview small" aria-live="polite">
        {empty ? (
          <span className="muted">[ ] includes the end, ( ) excludes it, ;step sets the step, ∪ or | joins</span>
        ) : !cur ? (
          <span className="spinner" />
        ) : cur.error ? (
          <span className="err">{cur.error}</span>
        ) : (
          <span>
            → {cur.count.toLocaleString()} value{cur.count === 1 ? "" : "s"}: {shown.join(p.params.length > 1 ? " · " : ", ")}
            {cur.count > shown.length && ", …"}
            {cur.notes.length > 0 && <span className="muted"> ({cur.notes.join("; ")})</span>}
          </span>
        )}
      </div>
      <div className="row">
        <button className="primary" disabled={!ok} onClick={submit}>
          {empty && allowEmpty ? "Remove" : saveLabel}
        </button>
        {onCancel && <button onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}

/** "+ new instance…" for pickers: adds values to one of the tab's parameterized properties. */
export function AddInstance({ cls }: { cls: string }) {
  const { tabId, params, update } = useTab();
  const options = useTabProps(cls, tabId).filter((p) => p.params.length > 0 && !p.instance);
  const [name, setName] = useState<string | null>(null);
  const p = options.find((o) => o.name === name);
  if (!options.length) return null;
  return (
    <div className="add-instance">
      <select value={name ?? ""} onChange={(e) => setName(e.target.value || null)} aria-label="add parameter values">
        <option value="">+ new instance…</option>
        {options.map((o) => (
          <option key={o.name} value={o.name}>
            {o.label_template}
          </option>
        ))}
      </select>
      {p && (
        <InstanceEditor
          key={p.name}
          p={p}
          saveLabel="Add"
          onSave={(d) => {
            update({ domains: { ...(params.domains ?? {}), [p.name]: mergeDomains(params.domains?.[p.name], d) } });
            setName(null);
          }}
          onCancel={() => setName(null)}
        />
      )}
    </div>
  );
}
