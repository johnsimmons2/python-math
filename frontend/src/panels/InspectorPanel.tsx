import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import type { PropMeta } from "../api/client";
import { requestValues, useApp, useObjectValues } from "../api/live";
import { useSetting, useSettings } from "../api/settings";
import { isError, type Wire } from "../api/wire";
import { IntView, ValueView } from "../components/NumberView";
import { SubsetDialog } from "../components/SubsetDialog";
import { PropHover } from "../components/PropLabel";
import { openOptions, type InspectorParams } from "../workspace";

function Details({ p }: { p: PropMeta }) {
  const custom = p.kind !== "builtin";
  return (
    <div className="prop-details">
      {p.description && <div>{p.description}</div>}
      <div className="muted small">
        {custom ? "custom" : "built-in"} · cost: {p.cost}
        {p.deps.length > 0 && <> · uses {p.deps.join(", ")}</>} · scope: {p.scope}
      </div>
      {custom ? (
        <div className="muted small">Formula editing for custom properties arrives with the formula engine (Phase 2).</div>
      ) : (
        <div className="muted small">Built-in properties are defined in Python modules and can't be edited here.</div>
      )}
      <div className="muted small">Tip: Ctrl+click a property to list the objects in the source tab that share its value.</div>
    </div>
  );
}

export function InspectorPanel(props: IDockviewPanelProps<InspectorParams>) {
  const { cls, item, sourceTitle, source } = props.params;
  const meta = useApp((s) => s.meta);
  const setHover = useApp((s) => s.setHover);
  const rec = useObjectValues(cls, item.id);
  const epoch = useSettings((s) => s.epoch);
  const hoverDelay = useSetting("display.hover_delay", 1.5);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [subset, setSubset] = useState<{ meta: PropMeta; value: Wire } | null>(null);

  useEffect(() => {
    requestValues(cls, [item.id], null, { owner: props.api.id }).catch(() => {});
  }, [cls, item.id, epoch]);
  useEffect(() => () => setHover(null), []);

  const groups = useMemo(() => {
    const g = new Map<string, PropMeta[]>();
    const f = filter.toLowerCase();
    for (const p of meta?.props[cls] ?? []) {
      if (f && !p.label.toLowerCase().includes(f) && !p.name.includes(f)) continue;
      if (!g.has(p.group)) g.set(p.group, []);
      g.get(p.group)!.push(p);
    }
    return [...g.entries()];
  }, [meta, cls, filter]);

  const total = meta?.props[cls]?.length ?? 0;
  const done = rec ? (meta?.props[cls] ?? []).filter((p) => rec[p.ref] !== undefined).length : 0;
  const retry = (name: string) => requestValues(cls, [item.id], [name], { retry: true, owner: props.api.id });

  const enter = (p: PropMeta) => {
    const v = rec?.[p.ref];
    if (source && v !== undefined) setHover({ source, cls, prop: p.ref, value: v });
  };
  const leave = () => setHover(null);
  const click = (p: PropMeta, e: MouseEvent) => {
    const v = rec?.[p.ref];
    if ((e.ctrlKey || e.metaKey) && source && v !== undefined) {
      setSubset({ meta: p, value: v });
      return;
    }
    setOpen(open === p.ref ? null : p.ref);
  };

  return (
    <div className="panel inspector">
      <div className="insp-head">
        <div className="insp-value">
          <IntView w={item.v} cls={cls} inline={60} />
        </div>
        <div className="muted small">
          {meta?.classes[cls]?.label ?? cls} · from <b>{sourceTitle}</b>
          {done < total && (
            <>
              {" "}
              · computing {total - done} propert{total - done === 1 ? "y" : "ies"} <span className="spinner" />
            </>
          )}
        </div>
        <div className="insp-tools">
          <input placeholder="filter properties…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button disabled title="Formulas arrive in Phase 2: add a formula in x that applies to this tab">
            + formula
          </button>
        </div>
        <div className="muted small hint-line">hover: enlarge matching objects · hold {hoverDelay} s: explanation · click: details · Ctrl+click: objects with this value</div>
      </div>
      <div className="insp-body">
        {groups.map(([group, ps]) => {
          const flags = ps.filter((p) => p.result_type === "bool");
          const rows = ps.filter((p) => p.result_type !== "bool");
          const openFlag = flags.find((f) => f.ref === open);
          return (
            <section key={group}>
              <h4>{group}</h4>
              {rows.map((p) => {
                const v = rec?.[p.ref];
                return (
                  <div key={p.ref}>
                    <PropHover
                      as="div"
                      cls={cls}
                      name={p.name}
                      className={`prop-row ${open === p.ref ? "open" : ""}`}
                      onMouseEnter={() => enter(p)}
                      onMouseLeave={leave}
                      onClick={(e: React.MouseEvent) => click(p, e)}
                    >
                      <span className="prop-name">
                        <span className="prop-label">{p.label}</span>
                        {p.cost === "expensive" && <span className="cost">⏱</span>}
                      </span>
                      <span className="prop-val" onClick={(e) => (e.target as HTMLElement).closest("button") && e.stopPropagation()}>
                        <ValueView w={v} type={p.result_type} prop={p.ref} />
                        {isError(v) && v.kind === "limit" && (
                          <button className="link" onClick={() => openOptions("size guards")}>
                            Options
                          </button>
                        )}
                        {isError(v) && v.kind !== "guard" && v.kind !== "limit" && (
                          <button className="link" onClick={() => retry(p.ref)}>
                            retry
                          </button>
                        )}
                      </span>
                    </PropHover>
                    {open === p.ref && <Details p={p} />}
                  </div>
                );
              })}
              {flags.length > 0 && (
                <div className="flags">
                  {flags.map((p) => {
                    const v = rec?.[p.ref];
                    const cls2 =
                      v === undefined ? "pending" : v === true ? "true" : v === false ? "false" : isError(v) && (v.kind === "guard" || v.kind === "limit") ? "na" : "err";
                    return (
                      <PropHover
                        as="span"
                        cls={cls}
                        name={p.name}
                        key={p.ref}
                        className={`flag ${cls2} ${open === p.ref ? "open" : ""}`}
                        title={isError(v) ? v.$error : undefined}
                        onMouseEnter={() => enter(p)}
                        onMouseLeave={leave}
                        onClick={(e: React.MouseEvent) => {
                          if (isError(v) && v.kind !== "guard" && v.kind !== "limit" && !e.ctrlKey) retry(p.ref);
                          else click(p, e);
                        }}
                      >
                        {p.label}
                      </PropHover>
                    );
                  })}
                </div>
              )}
              {openFlag && <Details p={openFlag} />}
            </section>
          );
        })}
      </div>
      {subset && source && <SubsetDialog sourceId={source} meta={subset.meta} value={subset.value} onClose={() => setSubset(null)} />}
    </div>
  );
}
