import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { api } from "../api/client";
import { requestValues, useApp } from "../api/live";
import type { Item } from "../api/wire";
import { viewsFor } from "../views";
import { openInspector, scheduleSave, type CollectionParams } from "../workspace";

const PAGE_SIZES = [100, 500, 2000, 10000];

export function CollectionPanel(props: IDockviewPanelProps<CollectionParams>) {
  const p = props.params;
  const cls = p.spec.cls ?? "integer";
  const meta = useApp((s) => s.meta);
  const [state, setState] = useState(p);
  const [data, setData] = useState<{ length: number; offset: number; items: Item[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [jump, setJump] = useState("");

  const update = (patch: Partial<CollectionParams>) => {
    const next = { ...state, ...patch };
    setState(next);
    props.api.updateParameters(next);
    scheduleSave();
  };

  const specKey = JSON.stringify(state.spec);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .window(state.spec, state.page * state.pageSize, state.pageSize, props.api.id)
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [specKey, state.page, state.pageSize]);

  // ask for the color-by property for the visible page
  useEffect(() => {
    if (!state.colorBy || !data) return;
    const ids = data.items.map((i) => i.id);
    requestValues(cls, ids, [state.colorBy], { pool: ids.length > 200 ? "batch" : "interactive", owner: props.api.id }).catch(
      () => {},
    );
  }, [state.colorBy, data]);

  const views = viewsFor("list", cls);
  const view = views.find((v) => v.id === state.view) ?? views[0];
  const boolProps = useMemo(() => (meta?.props[cls] ?? []).filter((m) => m.result_type === "bool"), [meta, cls]);

  const length = data?.length ?? 0;
  const pages = Math.max(1, Math.ceil(length / state.pageSize));
  const go = (page: number) => update({ page: Math.max(0, Math.min(pages - 1, page)) });

  const onSelect = (item: Item, e: MouseEvent) => {
    setSelected(item.id);
    openInspector(props.api.id, state.title, cls, item, e.ctrlKey || e.metaKey);
  };

  const View = view.component;
  return (
    <div className="panel collection">
      <div className="toolbar">
        <span className="count">
          {data ? `${length.toLocaleString()} ${length === 1 ? "item" : "items"}` : "…"}
        </span>
        <div className="seg small">
          {views.map((v) => (
            <button key={v.id} className={v.id === view.id ? "on" : ""} onClick={() => update({ view: v.id })}>
              {v.label}
            </button>
          ))}
        </div>
        <label className="inline">
          highlight
          <select value={state.colorBy ?? ""} onChange={(e) => update({ colorBy: e.target.value || null })}>
            <option value="">none</option>
            {boolProps.map((m) => (
              <option key={m.name} value={m.name}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        <label className="inline">
          per page
          <select value={state.pageSize} onChange={(e) => update({ pageSize: +e.target.value, page: 0 })}>
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s.toLocaleString()}
              </option>
            ))}
          </select>
        </label>
        <div className="pager">
          <button disabled={state.page === 0} onClick={() => go(0)} title="first page">
            «
          </button>
          <button disabled={state.page === 0} onClick={() => go(state.page - 1)} title="previous page">
            ‹
          </button>
          <span>
            {(state.page + 1).toLocaleString()} / {pages.toLocaleString()}
          </span>
          <button disabled={state.page >= pages - 1} onClick={() => go(state.page + 1)} title="next page">
            ›
          </button>
          <button disabled={state.page >= pages - 1} onClick={() => go(pages - 1)} title="last page">
            »
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const i = parseInt(jump.replace(/[_,\s]/g, ""), 10);
              if (!isNaN(i)) go(Math.floor(i / state.pageSize));
              setJump("");
            }}
          >
            <input className="jump" placeholder="go to #" value={jump} onChange={(e) => setJump(e.target.value)} />
          </form>
        </div>
      </div>
      <div className="view-body">
        {error && <div className="error-box">{error}</div>}
        {loading && !data && <div className="empty"><span className="spinner" /> materializing… (progress in Jobs)</div>}
        {data && (
          <div className={loading ? "stale" : ""}>
            <View
              cls={cls}
              items={data.items}
              offset={data.offset}
              selectedId={selected}
              colorBy={state.colorBy}
              onSelect={onSelect}
            />
          </div>
        )}
      </div>
    </div>
  );
}
