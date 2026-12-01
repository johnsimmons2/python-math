import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { api, type CollectionSpec } from "../api/client";
import { useApp } from "../api/live";
import { useTabProps, withRefs } from "../api/props";
import type { Item } from "../api/wire";
import { AddInstance } from "../components/InstanceEditor";
import { Popover } from "../components/Popover";
import { MetricsBar } from "../components/MetricsBar";
import { RulesEditor } from "../components/RulesEditor";
import { PropHover } from "../components/PropLabel";
import { viewsFor } from "../views";
import { activeRules, ruleToCond, useRows, type Rule } from "../views/rules";
import { StatsView } from "../views/StatsView";
import { openCollection, openInnerPanel, openInspector } from "../workspace";
import { useTab } from "./tabContext";

const PAGE_SIZES = [100, 500, 2000, 10000];

/** The list view of a collection tab (the fixed "List" sub-tab of its inner dock). */
export function CollectionPanel() {
  const { tabId, params: state, update } = useTab();
  const cls = state.spec.cls ?? "integer";
  const hover = useApp((s) => s.hover);
  const [data, setData] = useState<{ length: number; offset: number; items: Item[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [jump, setJump] = useState("");
  const [popover, setPopover] = useState<"rules" | "tileProps" | null>(null);
  const [hiddenTotal, setHiddenTotal] = useState<{ key: string; n: number | null; busy: boolean } | null>(null);

  const specKey = JSON.stringify(state.spec);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .window(state.spec, state.page * state.pageSize, state.pageSize, tabId)
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [specKey, state.page, state.pageSize]);

  const tabProps = useTabProps(cls, tabId); // global properties + this tab's formulas and instances
  const savedRefs = [...(state.tileProps ?? []), ...(state.rules ?? []).map((r) => r.prop)].join("\n");
  const propMeta = useMemo(() => withRefs(tabProps, savedRefs.split("\n")), [tabProps, savedRefs]);
  const metaByName = useMemo(() => Object.fromEntries(propMeta.map((m) => [m.ref, m])), [propMeta]);
  const views = viewsFor("list", cls);
  const view = views.find((v) => v.id === state.view) ?? views[0];
  const rules = state.rules ?? [];
  const tileProps = view.id === "tiles" ? (state.tileProps ?? []) : [];
  const myHover = hover && hover.source === tabId ? { prop: hover.prop, value: hover.value } : null;

  const { rows, hidden } = useRows(cls, data?.items ?? [], data?.offset ?? 0, rules, tileProps, tabId, myHover);

  const length = data?.length ?? 0;
  const pages = Math.max(1, Math.ceil(length / state.pageSize));
  const go = (page: number) => update({ page: Math.max(0, Math.min(pages - 1, page)) });

  const onSelect = (item: Item, e: MouseEvent) => {
    setSelected(item.id);
    openInspector(tabId, state.title, cls, item, e.ctrlKey || e.metaKey);
  };

  // hidden objects across the whole set = a backend filter over the hide rules
  const hideRules = activeRules(rules).filter((r) => r.effect === "hide");
  const hideSpec = (negate: boolean): CollectionSpec => ({
    kind: "filter",
    base: state.spec,
    where: hideRules.map(ruleToCond),
    mode: "any",
    negate,
  });
  const hideKey = JSON.stringify(hideRules.map(ruleToCond)) + specKey;
  const countHiddenTotal = () => {
    setHiddenTotal({ key: hideKey, n: null, busy: true });
    api
      .describe(hideSpec(false), tabId)
      .then((d) => setHiddenTotal({ key: hideKey, n: d.length, busy: false }))
      .catch(() => setHiddenTotal(null));
  };
  const openVisible = async () => {
    const d = await api.describe(hideSpec(true), tabId);
    openCollection(d.spec, d.title);
  };

  const View = view.component;
  const nRules = activeRules(rules).length;
  return (
    <div className="panel collection" onClick={() => setPopover(null)}>
      <div className="toolbar" onClick={(e) => e.stopPropagation()}>
        <span className="count">{data ? `${length.toLocaleString()} ${length === 1 ? "item" : "items"}` : "…"}</span>
        <div className="seg small">
          {views.map((v) => (
            <button key={v.id} className={v.id === view.id ? "on" : ""} onClick={() => update({ view: v.id })}>
              {v.label}
            </button>
          ))}
        </div>
        {view.id !== "stats" && (
          <>
            <div className="pop-anchor">
              <button className={nRules ? "active" : ""} onClick={() => setPopover(popover === "rules" ? null : "rules")}>
                Highlight &amp; filter{nRules ? ` (${nRules})` : ""} ▾
              </button>
              {popover === "rules" && (
                <RulesEditor cls={cls} rules={rules} meta={propMeta} onChange={(r: Rule[]) => update({ rules: r })} onClose={() => setPopover(null)} />
              )}
            </div>
            {view.id === "tiles" && (
              <>
                <div className="seg small" title="tile layout">
                  <button className={state.tileLayout !== "row" ? "on" : ""} onClick={() => update({ tileLayout: "grid" })}>
                    Grid
                  </button>
                  <button className={state.tileLayout === "row" ? "on" : ""} onClick={() => update({ tileLayout: "row" })}>
                    One row
                  </button>
                </div>
                <div className="pop-anchor">
                  <button className={tileProps.length ? "active" : ""} onClick={() => setPopover(popover === "tileProps" ? null : "tileProps")}>
                    Tile properties{tileProps.length ? ` (${tileProps.length})` : ""} ▾
                  </button>
                  {popover === "tileProps" && (
                    <Popover className="props-pop">
                      <div className="drawer-head">
                        <b>Show under each tile</b>
                        <span className="spacer" />
                        {tileProps.length > 0 && (
                          <button className="link" onClick={() => update({ tileProps: [] })}>
                            none
                          </button>
                        )}
                      </div>
                      <div className="props-pop-list">
                        {propMeta.map((m) => (
                          <PropHover as="label" cls={cls} name={m.name} key={m.ref}>
                            <input
                              type="checkbox"
                              checked={tileProps.includes(m.ref)}
                              onChange={(e) =>
                                update({
                                  tileProps: e.target.checked ? [...tileProps, m.ref] : tileProps.filter((x) => x !== m.ref),
                                })
                              }
                            />
                            <span className="prop-label">{m.label}</span>
                            {m.cost === "expensive" && <span className="cost">⏱</span>}
                          </PropHover>
                        ))}
                      </div>
                      <AddInstance cls={cls} />
                    </Popover>
                  )}
                </div>
              </>
            )}
          </>
        )}
        <button
          title="Find OEIS sequences that fit this tab (offline, local copy of OEIS)"
          onClick={() => openInnerPanel(tabId, { id: `${tabId}:oeis`, component: "oeis", title: "OEIS" })}
        >
          OEIS ▸
        </button>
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
          <button disabled={state.page === 0} onClick={() => go(0)} title="first page">«</button>
          <button disabled={state.page === 0} onClick={() => go(state.page - 1)} title="previous page">‹</button>
          <span>
            {(state.page + 1).toLocaleString()} / {pages.toLocaleString()}
          </span>
          <button disabled={state.page >= pages - 1} onClick={() => go(state.page + 1)} title="next page">›</button>
          <button disabled={state.page >= pages - 1} onClick={() => go(pages - 1)} title="last page">»</button>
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
      {view.id !== "stats" && hideRules.length > 0 && (
        <div className="hidden-bar">
          <b>{hidden.toLocaleString()}</b> hidden on this page
          {hiddenTotal && hiddenTotal.key === hideKey ? (
            hiddenTotal.busy ? (
              <span className="muted"> · counting whole set… <span className="spinner" /></span>
            ) : (
              <span>
                {" "}· <b>{hiddenTotal.n?.toLocaleString()}</b> of {length.toLocaleString()} hidden in the whole set
              </span>
            )
          ) : (
            <button className="link" onClick={countHiddenTotal}>
              count in whole set
            </button>
          )}
          <button className="link" onClick={openVisible}>
            open visible objects as a new tab
          </button>
        </div>
      )}
      {view.id !== "stats" && <MetricsBar />}
      <div className="view-body">
        {error && <div className="error-box">{error}</div>}
        {loading && !data && (
          <div className="empty">
            <span className="spinner" /> materializing… (progress in Jobs)
          </div>
        )}
        {data && view.id === "stats" && (
          <StatsView
            spec={state.spec}
            offset={data.offset}
            limit={state.pageSize}
            owner={tabId}
            meta={propMeta}
            initial={state.statsScope ?? { scope: "page", sample: 10_000 }}
            onScope={(s) => update({ statsScope: s })}
          />
        )}
        {data && View && (
          <div className={`view-host ${loading ? "stale" : ""}`}>
            <View
              cls={cls}
              rows={rows}
              selectedId={selected}
              onSelect={onSelect}
              tileProps={tileProps.map((n) => metaByName[n]).filter(Boolean)}
              tileLayout={state.tileLayout ?? "grid"}
            />
          </div>
        )}
      </div>
    </div>
  );
}
