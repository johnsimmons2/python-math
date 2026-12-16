// Properties explorer: browse every property the app supports, search names and all of their
// documentation (and code), filter, and read or edit any property's page in place.
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState } from "react";
import { useAllDocs, type PropDoc } from "../api/docs";
import { useApp } from "../api/live";
import { EditMode, ViewMode } from "./PropDocTab";
import { OpExplorer, OPS_CLASS } from "../matrix/OpExplorer";

export type PropExplorerParams = { cls?: string; selected?: string | null; query?: string; mode?: "view" | "edit" };

const COSTS = ["trivial", "cheap", "moderate", "expensive"];

/** Text that search runs over, with a label for where a hit was found. */
function haystack(d: PropDoc): [string, string][] {
  const out: [string, string][] = [
    ["name", `${d.meta.label} ${d.meta.name}`],
    ["summary", d.doc.summary],
    ["meaning", d.doc.meaning],
    ["calculation", d.doc.calculation],
    ["notes", d.doc.notes],
    ["OEIS", d.doc.oeis],
    ["group", d.meta.group],
  ];
  for (const x of d.doc.extra ?? []) out.push([x.title || "section", `${x.title} ${x.body}`]);
  if (d.code) out.push(["code", d.code]);
  return out;
}

function snippet(text: string, term: string): React.ReactNode {
  const i = text.toLowerCase().indexOf(term);
  if (i < 0) return null;
  const a = Math.max(0, i - 30), b = Math.min(text.length, i + term.length + 40);
  return (
    <>
      {a > 0 && "…"}
      {text.slice(a, i)}
      <mark>{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length, b)}
      {b < text.length && "…"}
    </>
  );
}

export function PropExplorer(props: IDockviewPanelProps<PropExplorerParams>) {
  const meta = useApp((s) => s.meta);
  const classes = Object.keys(meta?.classes ?? { integer: 1 });
  const [cls, setCls] = useState(props.params.cls ?? "integer");
  const [query, setQuery] = useState(props.params.query ?? "");
  const [selected, setSelected] = useState<string | null>(props.params.selected ?? null);
  const [mode, setMode] = useState<"view" | "edit">(props.params.mode ?? "view");
  const [group, setGroup] = useState<string | null>(null);
  const [cost, setCost] = useState<string | null>(null);
  const [editedOnly, setEditedOnly] = useState(false);
  const docs = useAllDocs(cls === OPS_CLASS ? "integer" : cls);

  useEffect(() => {
    props.api.updateParameters({ cls, selected, query, mode });
  }, [cls, selected, query, mode]);

  const groups = useMemo(() => [...new Set((docs ?? []).map((d) => d.meta.group))], [docs]);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

  const results = useMemo(() => {
    if (!docs) return [];
    return docs
      .filter((d) => (!group || d.meta.group === group) && (!cost || d.meta.cost === cost) && (!editedOnly || d.edited.length > 0))
      .map((d) => {
        if (!terms.length) return { d, score: 0, hit: null as null | [string, string] };
        const hay = haystack(d);
        let score = 0;
        let hit: [string, string] | null = null;
        for (const t of terms) {
          const found = hay.find(([, text]) => text.toLowerCase().includes(t));
          if (!found) return null; // every term must match somewhere
          score += found[0] === "name" ? 10 : found[0] === "summary" ? 5 : found[0] === "code" ? 1 : 3;
          if (!hit || (found[0] !== "name" && hit[0] === "name")) hit = [found[0], found[1]];
        }
        return { d, score, hit };
      })
      .filter((r): r is NonNullable<typeof r> => !!r)
      .sort((a, b) => b.score - a.score);
  }, [docs, query, group, cost, editedOnly]);

  const current = docs?.find((d) => d.meta.name === selected) ?? null;
  useEffect(() => {
    if (!selected && results.length) setSelected(results[0].d.meta.name);
  }, [results.length]);

  const classSelect = (
    <select value={cls} onChange={(e) => (setCls(e.target.value), setSelected(null))} title="What to browse">
      {classes.map((c) => (
        <option key={c} value={c}>
          {c} properties
        </option>
      ))}
      <option value={OPS_CLASS}>matrix-lab operators</option>
    </select>
  );
  if (cls === OPS_CLASS) return <OpExplorer classSelect={classSelect} query={query} setQuery={setQuery} />;

  return (
    <div className="panel prop-explorer">
      <div className="px-list">
        <div className="px-search">
          <input autoFocus placeholder="Search properties, descriptions, notes, code…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="px-filters">
            {classSelect}
            <select value={group ?? ""} onChange={(e) => setGroup(e.target.value || null)}>
              <option value="">all groups</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
            <select value={cost ?? ""} onChange={(e) => setCost(e.target.value || null)}>
              <option value="">any cost</option>
              {COSTS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <label className="inline">
              <input type="checkbox" checked={editedOnly} onChange={(e) => setEditedOnly(e.target.checked)} />
              edited
            </label>
          </div>
          <div className="muted small">
            {docs ? `${results.length} of ${docs.length} properties` : "loading…"}
          </div>
        </div>
        <div className="px-items">
          {results.map(({ d, hit }) => (
            <button
              key={d.meta.name}
              className={`px-item ${selected === d.meta.name ? "sel" : ""}`}
              onClick={() => {
                setSelected(d.meta.name);
                setMode("view");
              }}
            >
              <div className="px-item-head">
                <b>{d.meta.label}</b>
                {d.edited.length > 0 && <span className="edited-mark">edited</span>}
                <span className="spacer" />
                <span className="muted small">{d.meta.group}</span>
              </div>
              <div className="px-item-sum muted small">
                {hit && hit[0] !== "name" && hit[0] !== "summary" ? (
                  <>
                    <span className="px-where">{hit[0]}:</span> {snippet(hit[1], terms.find((t) => hit![1].toLowerCase().includes(t))!)}
                  </>
                ) : (
                  d.doc.summary
                )}
              </div>
            </button>
          ))}
          {docs && !results.length && <div className="muted" style={{ padding: 12 }}>No property matches.</div>}
        </div>
      </div>
      <div className="px-page propdoc">
        {current ? (
          mode === "view" ? (
            <ViewMode doc={current} cls={cls} onEdit={() => setMode("edit")} />
          ) : (
            <EditMode key={current.meta.name} doc={current} cls={cls} name={current.meta.name} onDone={() => setMode("view")} />
          )
        ) : (
          <div className="empty">Select a property.</div>
        )}
      </div>
    </div>
  );
}
