import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState } from "react";
import type { PropMeta } from "../api/client";
import { requestValues, useApp, useObjectValues } from "../api/live";
import { isError } from "../api/wire";
import { IntView, ValueView } from "../components/NumberView";
import type { InspectorParams } from "../workspace";

export function InspectorPanel(props: IDockviewPanelProps<InspectorParams>) {
  const { cls, item, sourceTitle } = props.params;
  const meta = useApp((s) => s.meta);
  const rec = useObjectValues(cls, item.id);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    requestValues(cls, [item.id], null, { owner: props.api.id }).catch(() => {});
  }, [cls, item.id]);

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
  const done = rec ? Object.keys(rec).length : 0;
  const retry = (name: string) => requestValues(cls, [item.id], [name], { retry: true, owner: props.api.id });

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
      </div>
      <div className="insp-body">
        {groups.map(([group, ps]) => {
          const flags = ps.filter((p) => p.result_type === "bool");
          const rows = ps.filter((p) => p.result_type !== "bool");
          return (
            <section key={group}>
              <h4>{group}</h4>
              {rows.map((p) => {
                const v = rec?.[p.name];
                return (
                  <div className="prop-row" key={p.name} title={p.description}>
                    <span className="prop-name">
                      {p.label}
                      {p.cost === "expensive" && <span className="cost">⏱</span>}
                    </span>
                    <span className="prop-val">
                      <ValueView w={v} type={p.result_type} />
                      {isError(v) && v.kind !== "guard" && (
                        <button className="link" onClick={() => retry(p.name)}>
                          retry
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {flags.length > 0 && (
                <div className="flags">
                  {flags.map((p) => {
                    const v = rec?.[p.name];
                    const cls2 =
                      v === undefined ? "pending" : v === true ? "true" : v === false ? "false" : isError(v) && v.kind === "guard" ? "na" : "err";
                    return (
                      <span
                        key={p.name}
                        className={`flag ${cls2}`}
                        title={`${p.description}${isError(v) ? `\n${v.$error}` : ""}`}
                        onClick={() => isError(v) && v.kind !== "guard" && retry(p.name)}
                      >
                        {p.label}
                      </span>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
