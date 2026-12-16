// The matrix-lab operators inside the properties explorer: search every field, read or edit a page.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAllOpDocs, type OpDoc } from "../api/opdocs";
import { OpDocEdit, OpDocView } from "./OpDocPage";

export const OPS_CLASS = "matrix operators";

const hay = (d: OpDoc): [string, string][] => [
  ["name", `${d.label} ${d.key} ${d.symbol}`],
  ["summary", d.doc.summary],
  ["definition", d.doc.definition],
  ["shapes", d.doc.shape],
  ["example", d.doc.example],
  ["notes", d.doc.notes],
  ["links", d.doc.links],
  ["group", d.group],
];

export function OpExplorer({ classSelect, query, setQuery }: { classSelect: ReactNode; query: string; setQuery: (q: string) => void }) {
  const docs = useAllOpDocs();
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "edit">("view");
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = useMemo(() => {
    if (!docs) return [];
    return docs
      .map((d) => {
        let score = 0;
        let where: string | null = null;
        for (const t of terms) {
          const f = hay(d).find(([, x]) => x.toLowerCase().includes(t));
          if (!f) return null;
          score += f[0] === "name" ? 10 : f[0] === "summary" ? 5 : 2;
          if (f[0] !== "name" && f[0] !== "summary") where ??= f[0];
        }
        return { d, score, where };
      })
      .filter((r): r is NonNullable<typeof r> => !!r)
      .sort((a, b) => b.score - a.score);
  }, [docs, query]);
  useEffect(() => {
    if (!selected && results.length) setSelected(results[0].d.key);
  }, [results.length]);
  const current = docs?.find((d) => d.key === selected);

  return (
    <div className="panel prop-explorer">
      <div className="px-list">
        <div className="px-search">
          <input autoFocus placeholder="Search operators, definitions, examples…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="px-filters">{classSelect}</div>
          <div className="muted small">{docs ? `${results.length} of ${docs.length} operators` : "loading…"}</div>
        </div>
        <div className="px-items">
          {results.map(({ d, where }) => (
            <button
              key={d.key}
              className={`px-item ${selected === d.key ? "sel" : ""}`}
              onClick={() => {
                setSelected(d.key);
                setMode("view");
              }}
            >
              <div className="px-item-head">
                <span className="op-sym">{d.symbol}</span>
                <b>{d.label}</b>
                {d.edited.length > 0 && <span className="edited-mark">edited</span>}
                <span className="spacer" />
                <span className="muted small">{d.group}</span>
              </div>
              <div className="px-item-sum muted small">
                {where && <span className="px-where">{where}: </span>}
                {d.doc.summary}
              </div>
            </button>
          ))}
        </div>
      </div>
      <div className="px-page propdoc">
        {current ? (
          mode === "view" ? (
            <OpDocView doc={current} onEdit={() => setMode("edit")} />
          ) : (
            <OpDocEdit key={current.key} doc={current} onDone={() => setMode("view")} />
          )
        ) : (
          <div className="empty">Select an operator.</div>
        )}
      </div>
    </div>
  );
}
