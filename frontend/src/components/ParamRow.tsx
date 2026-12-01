// One collapsible inspector row for a parameterized property. Collapsed: the default instance and
// how many more there are. Expanded: a parameter → result table for the inspected object, with
// the tab's domain editable in place.
import { useContext, useState, type MouseEvent } from "react";
import { api, type PropMeta } from "../api/client";
import { useInstances, expansionKey } from "../api/instances";
import { useApp } from "../api/live";
import { isError, type Wire } from "../api/wire";
import { TabContext } from "../panels/tabContext";
import { openCollection, openOptions } from "../workspace";
import { InstanceEditor } from "./InstanceEditor";
import { ValueView } from "./NumberView";
import { PropHover } from "./PropLabel";

export function ParamRow({
  id,
  base,
  instances,
  rec,
  detailsOpen,
  onEnter,
  onLeave,
  onClick,
  onRetry,
}: {
  id: string; // the inspected object
  base: PropMeta;
  instances: PropMeta[];
  rec: Record<string, Wire> | undefined;
  detailsOpen: string | null;
  onEnter: (p: PropMeta) => void;
  onLeave: () => void;
  onClick: (p: PropMeta, e: MouseEvent) => void;
  onRetry: (ref: string) => void;
}) {
  const tab = useContext(TabContext);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = tab?.params.domains?.[base.name];
  const expansion = useInstances((s) => (mine ? s.cache[expansionKey(base.cls, base.name, mine)] : undefined));
  const global = useApp((s) => s.meta?.instances?.[base.cls]?.[base.name]);

  const setMine = (d: Record<string, string>) => {
    if (!tab) return;
    const next = { ...(tab.params.domains ?? {}) };
    if (Object.keys(d).length) next[base.name] = d;
    else delete next[base.name];
    tab.update({ domains: next });
  };
  const applyAll = async () => {
    try {
      await api.putInstances(base.cls, base.name, mine!, true);
      useApp.getState().setMeta(await api.meta()); // listed globally before the tab's own are dropped
      setMine({});
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const sequences = useApp((s) => s.meta?.sequences);
  /** Open the steps behind a value; limits given in the row (e.g. max_steps) apply to the sequence too. */
  const openSteps = (p: PropMeta) => {
    const t = p.trajectory!;
    const accepts = new Set(sequences?.find((s) => s.name === t.sequence)?.params.map((q) => q.name));
    const limits = Object.fromEntries(Object.entries(p.instance ?? {}).filter(([k]) => accepts.has(k)));
    openCollection({ kind: "sequence", name: t.sequence, params: { ...limits, [t.param]: id } }, `${t.label} from ${id}`);
  };

  const value = (p: PropMeta) => {
    const v = rec?.[p.ref];
    return (
      <>
        <ValueView w={v} type={p.result_type} prop={p.ref} />
        {p.trajectory && v !== undefined && !isError(v) && !id.startsWith("h:") && (
          <button className="link steps-btn" title={`Open the ${p.trajectory.label} of ${id} as a new tab`} onClick={() => openSteps(p)}>
            steps ↗
          </button>
        )}
        {isError(v) && v.kind === "limit" && (
          <button className="link" onClick={() => openOptions(v.$error.includes("Iteration limits") ? "iteration limits" : "size guards")}>
            Options
          </button>
        )}
        {isError(v) && v.kind !== "guard" && v.kind !== "limit" && (
          <button className="link" onClick={() => onRetry(p.ref)}>
            retry
          </button>
        )}
      </>
    );
  };
  const stopButtons = (e: MouseEvent) => (e.target as HTMLElement).closest("button") && e.stopPropagation();
  const paramText = (p: PropMeta) => {
    const vals = p.instance ?? Object.fromEntries(base.params.map((q) => [q.name, q.default]));
    return base.params.map((q) => `${q.name} = ${vals[q.name]}`).join(", ");
  };

  return (
    <div className="param-group">
      <PropHover
        as="div"
        cls={base.cls}
        name={base.name}
        className={`prop-row ${detailsOpen === base.ref ? "open" : ""}`}
        onMouseEnter={() => onEnter(base)}
        onMouseLeave={onLeave}
        onClick={(e: MouseEvent) => onClick(base, e)}
      >
        <span className="prop-name">
          <button
            className="twist"
            aria-expanded={open}
            title={open ? "hide parameter values" : "show parameter values"}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            {open ? "▾" : "▸"}
          </button>
          <span className="prop-label">{base.label}</span>
          {base.cost === "expensive" && <span className="cost">⏱</span>}
        </span>
        <span className="prop-val" onClick={stopButtons}>
          {value(base)}
          {!open && (
            <button className="link param-more" onClick={() => setOpen(true)}>
              {instances.length ? `+${instances.length.toLocaleString()} more` : "+"}
            </button>
          )}
        </span>
      </PropHover>
      {open && (
        <div className="param-body">
          <table className="param-table">
            <tbody>
              {[base, ...instances].map((p) => (
                <tr key={p.ref} onMouseEnter={() => onEnter(p)} onMouseLeave={onLeave} onClick={(e) => (e.ctrlKey || e.metaKey) && onClick(p, e)}>
                  <td>{paramText(p)}</td>
                  <td onClick={stopButtons}>{value(p)}</td>
                  <td className="muted small">{!p.instance ? "default" : p.scope === "global" ? "all tabs" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {expansion?.error && <div className="err small">{expansion.error}</div>}
          {error && <div className="err small">{error}</div>}
          {tab &&
            (editing ? (
              <InstanceEditor
                p={base}
                initial={mine}
                saveLabel="Save"
                allowEmpty={!!mine}
                onSave={(d) => {
                  setMine(d);
                  setEditing(false);
                }}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <div className="row param-actions">
                <button className="link" onClick={() => setEditing(true)}>
                  {mine ? `✎ ${Object.entries(mine).map(([k, v]) => `${k}: ${v}`).join("; ")}` : "+ add values"}
                </button>
                {mine && !expansion?.error && (
                  <button className="link" title="list these values in every tab" onClick={applyAll}>
                    Apply all
                  </button>
                )}
                {global && (
                  <button
                    className="link"
                    title={Object.entries(global.domains).map(([k, v]) => `${k}: ${v}`).join("; ")}
                    onClick={() => api.putInstances(base.cls, base.name, {}).catch((e) => setError(e.message))}
                  >
                    remove from all tabs
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
