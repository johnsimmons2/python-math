// For a property selected in the statistics view: every distinct value, how many objects have
// it, and the objects themselves. Each group can be opened as its own tab.
import { useEffect, useState } from "react";
import { api, type CollectionSpec, type Cond, type PropMeta } from "../api/client";
import { shortText, type Item, type Wire } from "../api/wire";
import { ValueView } from "../components/NumberView";
import { PropLabel } from "../components/PropLabel";
import { useTab } from "../panels/tabContext";
import { openCollection, openInspector } from "../workspace";

type Group = { value: Wire; undefined: boolean; count: number; items: Item[] };
type Result = { prop: string; scanned: number; failed: number; sampled: boolean; distinct: number; truncated: boolean; groups: Group[] };

const SHOW = 40;

export function GroupTable({
  spec,
  meta,
  scope,
  offset,
  limit,
}: {
  spec: CollectionSpec;
  meta: PropMeta;
  scope: { scope: "page" | "all"; sample: number };
  offset: number;
  limit: number;
}) {
  const { tabId, params } = useTab();
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [sort, setSort] = useState<"value" | "count">("value");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOpen(new Set());
    fetch("/api/collections/groupby", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec, prop: meta.ref, scope: scope.scope, offset, limit, sample: scope.sample, owner: tabId }),
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? r.statusText);
        if (!cancelled) setRes(d);
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [JSON.stringify(spec), meta.ref, scope.scope, scope.sample, scope.scope === "page" ? offset : 0, limit]);

  const openGroup = async (g: Group) => {
    let cond: Cond;
    if (g.undefined) cond = { prop: meta.ref, op: "error" };
    else if (g.value === true) cond = { prop: meta.ref, op: "true" };
    else if (g.value === false) cond = { prop: meta.ref, op: "false" };
    else cond = { prop: meta.ref, op: "eq", value: g.value };
    try {
      const d = await api.describe({ kind: "filter", base: spec, where: [cond], mode: "all" }, tabId);
      openCollection(d.spec, d.title);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const groups = res ? (sort === "count" ? [...res.groups].sort((a, b) => b.count - a.count) : res.groups) : [];
  const max = Math.max(1, ...groups.map((g) => g.count));
  const total = res ? res.scanned : 0;

  return (
    <div className="group-table">
      <div className="chart-head">
        <b>Objects by <PropLabel cls={(spec.cls as string) ?? "integer"} name={meta.name}>{meta.label}</PropLabel></b>
        {res && (
          <span className="muted small">
            &nbsp;· {res.distinct.toLocaleString()} distinct value{res.distinct === 1 ? "" : "s"} across {res.scanned.toLocaleString()} objects
            {res.sampled && " (sample)"}
            {res.failed > 0 && ` · ${res.failed.toLocaleString()} timed out`}
            {res.truncated && " · showing the first 2,000 groups"}
          </span>
        )}
        <span className="spacer" />
        <div className="seg small">
          <button className={sort === "value" ? "on" : ""} onClick={() => setSort("value")}>by value</button>
          <button className={sort === "count" ? "on" : ""} onClick={() => setSort("count")}>by count</button>
        </div>
      </div>
      {loading && <div className="muted small"><span className="spinner" /> grouping…</div>}
      {error && <div className="error-box">{error}</div>}
      {res && (
        <table className="stats-table groups">
          <thead>
            <tr>
              <th>{meta.label}</th>
              <th>count</th>
              <th>objects with this value</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {groups.map((g, k) => {
              const expanded = open.has(k);
              const shown = expanded ? g.items : g.items.slice(0, SHOW);
              const more = g.count - shown.length;
              return (
                <tr key={k}>
                  <td className="gval">{g.undefined ? <span className="muted">undefined</span> : <ValueView w={g.value} type={meta.result_type} prop={meta.ref} />}</td>
                  <td className="gcount">
                    {g.count.toLocaleString()}
                    <span className="share"><span style={{ width: `${(100 * g.count) / max}%` }} /></span>
                    <span className="muted small">{((100 * g.count) / Math.max(1, total)).toFixed(1)}%</span>
                  </td>
                  <td>
                    <div className="preview">
                      {shown.map((it) => (
                        <button key={it.id} className="chip chip-click" title="inspect" onClick={(e) => openInspector(tabId, params.title, (spec.cls as string) ?? "integer", it, e.ctrlKey || e.metaKey)}>
                          {shortText(it.v, 14)}
                        </button>
                      ))}
                      {more > 0 && g.items.length > shown.length && (
                        <button className="link" onClick={() => setOpen(new Set(open).add(k))}>
                          show {(g.items.length - shown.length).toLocaleString()} more
                        </button>
                      )}
                      {g.count > g.items.length && expanded && <span className="muted small">… {(g.count - g.items.length).toLocaleString()} more (open as tab)</span>}
                      {!expanded && more > 0 && g.items.length <= shown.length && <span className="muted small">… +{more.toLocaleString()} more</span>}
                    </div>
                  </td>
                  <td>
                    <button className="link" title="open these objects as a new tab" onClick={() => openGroup(g)}>
                      open
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
