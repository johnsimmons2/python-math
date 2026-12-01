import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { api, type PropMeta } from "../api/client";
import { useTabProps } from "../api/props";
import { FormulaEditor } from "../components/FormulaEditor";
import { requestValues, useApp, useObjectValues } from "../api/live";
import { useSetting, useSettings } from "../api/settings";
import { isError, type Wire } from "../api/wire";
import { IntView, ValueView } from "../components/NumberView";
import { SubsetDialog } from "../components/SubsetDialog";
import { ParamRow } from "../components/ParamRow";
import { PropHover } from "../components/PropLabel";
import { openCollection, openOptions, type InspectorParams } from "../workspace";

function Details({ p, onEdit }: { p: PropMeta; onEdit: () => void }) {
  const custom = p.kind !== "builtin";
  const [error, setError] = useState<string | null>(null);
  const act = (f: () => Promise<unknown>) => f().catch((e) => setError(e.message));
  return (
    <div className="prop-details">
      {custom ? <code className="formula-src">{p.source}</code> : p.description && <div>{p.description}</div>}
      <div className="muted small">
        {custom ? (p.kind === "python" ? "Python cell" : "formula") : "built-in"} · cost: {p.cost}
        {p.deps.length > 0 && <> · uses {p.deps.map((d) => d.split("@")[0]).join(", ")}</>} ·{" "}
        {p.scope === "global" ? "global" : "this tab only"}
      </div>
      {custom ? (
        <div className="row">
          <button onClick={onEdit}>✎ Edit</button>
          {p.scope !== "global" && (
            <button
              className="primary"
              title="Make this property part of every Integer, in every tab (values already computed are reused)"
              onClick={() => act(() => api.formulaPromote(p.name))}
            >
              Apply all
            </button>
          )}
          <button
            className="link"
            onClick={() => confirm(`Delete the property "${p.display ?? p.name}"?`) && act(() => api.formulaDelete(p.name))}
          >
            delete
          </button>
          {error && <span className="err">{error}</span>}
        </div>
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
  const visible = useTabProps(cls, source);
  const [editing, setEditing] = useState<PropMeta | "new" | null>(null);
  const setHover = useApp((s) => s.setHover);
  const rec = useObjectValues(cls, item.id);
  const epoch = useSettings((s) => s.epoch);
  const hoverDelay = useSetting("display.hover_delay", 1.5);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [subset, setSubset] = useState<{ meta: PropMeta; value: Wire } | null>(null);

  const instancesOf = useMemo(() => {
    const m = new Map<string, PropMeta[]>();
    for (const p of visible) if (p.instance) m.set(p.name, [...(m.get(p.name) ?? []), p]);
    return m;
  }, [visible]);
  const visibleKey = visible.map((p) => p.ref + p.hash).join(",");
  useEffect(() => {
    requestValues(cls, [item.id], visible.map((p) => p.ref), { owner: props.api.id }).catch(() => {});
  }, [cls, item.id, visibleKey, epoch]);
  useEffect(() => () => setHover(null), []);

  const groups = useMemo(() => {
    const g = new Map<string, PropMeta[]>();
    const f = filter.toLowerCase();
    const order = (p: PropMeta) => (p.group === "Tab formulas" ? 0 : p.group === "Formulas" ? 1 : 2);
    for (const p of [...visible].sort((a, b) => order(a) - order(b))) {
      if (p.instance) continue; // shown under its property's row
      if (f && !p.label.toLowerCase().includes(f) && !p.name.includes(f)) continue;
      if (!g.has(p.group)) g.set(p.group, []);
      g.get(p.group)!.push(p);
    }
    return [...g.entries()];
  }, [visible, filter]);

  const total = visible.length;
  const done = visible.filter((p) => rec?.[p.ref] !== undefined).length;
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
          <button
            className={editing === "new" ? "active" : ""}
            title="Add a property defined by a formula in x (applies to this tab; Apply all makes it global)"
            disabled={!source}
            onClick={() => setEditing(editing === "new" ? null : "new")}
          >
            + formula
          </button>
        </div>
        <div className="muted small hint-line">hover: enlarge matching objects · hold {hoverDelay} s: explanation · click: details · Ctrl+click: objects with this value</div>
      </div>
      <div className="insp-body">
        {editing && source && (
          <FormulaEditor
            key={editing === "new" ? "new" : editing.name}
            cls={cls}
            tabId={source}
            objectId={item.id}
            existing={editing === "new" ? undefined : editing}
            onDone={() => setEditing(null)}
          />
        )}
        {groups.map(([group, ps]) => {
          const flags = ps.filter((p) => p.result_type === "bool" && !p.params.length);
          const rows = ps.filter((p) => p.result_type !== "bool" || p.params.length > 0);
          const openFlag = flags.find((f) => f.ref === open);
          return (
            <section key={group}>
              <h4>{group}</h4>
              {rows.map((p) => {
                const v = rec?.[p.ref];
                if (p.params.length)
                  return (
                    <div key={p.name}>
                      <ParamRow
                        id={item.id}
                        base={p}
                        instances={instancesOf.get(p.name) ?? []}
                        rec={rec}
                        detailsOpen={open}
                        onEnter={enter}
                        onLeave={leave}
                        onClick={click}
                        onRetry={retry}
                      />
                      {open === p.ref && <Details p={p} onEdit={() => setEditing(p)} />}
                    </div>
                  );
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
                        {p.scope.startsWith("tab:") && <span className="tab-badge" title="defined in this tab; Apply all makes it global">this tab</span>}
                        {p.cost === "expensive" && <span className="cost">⏱</span>}
                      </span>
                      <span className="prop-val" onClick={(e) => (e.target as HTMLElement).closest("button") && e.stopPropagation()}>
                        <ValueView w={v} type={p.result_type} prop={p.ref} />
                        {p.trajectory && v !== undefined && !isError(v) && !item.id.startsWith("h:") && (
                          <button
                            className="link steps-btn"
                            title={`Open the ${p.trajectory.label} of ${item.id} as a new tab`}
                            onClick={(e) => {
                              e.stopPropagation();
                              const t = p.trajectory!;
                              openCollection({ kind: "sequence", name: t.sequence, params: { [t.param]: item.id } }, `${t.label} from ${item.id}`);
                            }}
                          >
                            steps ↗
                          </button>
                        )}
                        {isError(v) && v.kind === "limit" && (
                          <button className="link" onClick={() => openOptions(v.$error.includes("Iteration limits") ? "iteration limits" : "size guards")}>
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
                    {open === p.ref && <Details p={p} onEdit={() => setEditing(p)} />}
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
              {openFlag && <Details p={openFlag} onEdit={() => setEditing(openFlag)} />}
            </section>
          );
        })}
      </div>
      {subset && source && <SubsetDialog sourceId={source} meta={subset.meta} value={subset.value} onClose={() => setSubset(null)} />}
    </div>
  );
}
