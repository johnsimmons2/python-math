// Table view: one row per object, one column per chosen property (built-in or formula).
// Sort by any column; rows are windowed so large pages stay fast; "+ formula column" adds a
// tab formula and shows it immediately.
import { useEffect, useMemo, useRef, useState } from "react";
import type { PropMeta } from "../api/client";
import { requestValues, useValuesVersion, values } from "../api/live";
import { useTabProps, withRefs } from "../api/props";
import { useSettings } from "../api/settings";
import { isError, isFrac, shortText, toBigInt, type Wire } from "../api/wire";
import { FormulaEditor } from "../components/FormulaEditor";
import { AddInstance } from "../components/InstanceEditor";
import { Popover } from "../components/Popover";
import { ValueView } from "../components/NumberView";
import { PropHover } from "../components/PropLabel";
import { useTab } from "../panels/tabContext";
import type { ViewProps } from ".";
import { textCss } from "./rules";

const ROW_H = 28;
const DEFAULT_COLS = ["is_prime", "digit_sum", "divisor_count", "euler_phi"];

function rank(w: Wire | undefined): [number, bigint | number | string] {
  if (w === undefined) return [3, 0];
  if (isError(w) || w === null) return [2, 0];
  if (typeof w === "boolean") return [0, w ? 1 : 0];
  const b = toBigInt(w);
  if (b !== null) return [0, b];
  if (typeof w === "number") return [0, w];
  if (isFrac(w)) return [0, Number(w.$frac.approx)];
  if (Array.isArray(w)) return [0, w.length];
  return [1, typeof w === "string" ? w : shortText(w, 30)];
}

function compare(a: Wire | undefined, b: Wire | undefined): number {
  const [ta, va] = rank(a), [tb, vb] = rank(b);
  if (ta !== tb) return ta - tb;
  return va < vb ? -1 : va > vb ? 1 : 0;
}

export function TableView({ cls, rows, selectedId, onSelect }: ViewProps) {
  const ver = useValuesVersion();
  const { tabId, params, update } = useTab();
  const tabProps = useTabProps(cls, tabId);
  const props = useMemo(() => withRefs(tabProps, params.tableCols ?? []), [tabProps, params.tableCols]);
  const epoch = useSettings((s) => s.epoch);
  // columns are keyed by ref (a bare name means a parameterized property's default instance)
  const byName = useMemo(() => new Map(props.flatMap((p) => (p.instance ? [[p.ref, p]] : [[p.name, p], [p.ref, p]]) as [string, PropMeta][])), [props]);
  const tabFormulas = props.filter((p) => p.scope === `tab:${tabId}` && !p.instance).map((p) => p.ref);
  const cols: PropMeta[] = (params.tableCols ?? [...tabFormulas, ...DEFAULT_COLS]).map((n) => byName.get(n)).filter(Boolean) as PropMeta[];
  const setCols = (names: string[]) => update({ tableCols: names });
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const [picker, setPicker] = useState(false);
  const [adding, setAdding] = useState(false);

  const ids = rows.map((r) => r.item.id);
  const colKey = cols.map((c) => c.ref + c.hash).join(",");
  useEffect(() => {
    if (!cols.length || !ids.length) return;
    requestValues(cls, ids, cols.map((c) => c.ref), { pool: ids.length > 200 ? "batch" : "interactive", owner: tabId }).catch(() => {});
  }, [colKey, ids.join(","), epoch]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const out = [...rows];
    out.sort((a, b) => {
      const va = sort.col === "__v" ? a.item.v : values.get(cls, a.item.id)?.[sort.col];
      const vb = sort.col === "__v" ? b.item.v : values.get(cls, b.item.id)?.[sort.col];
      return compare(va, vb) * sort.dir || a.index - b.index;
    });
    return out;
  }, [rows, sort, ver]);

  // windowed rendering
  const box = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, h: 600 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScroll((s) => ({ ...s, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const first = Math.max(0, Math.floor(scroll.top / ROW_H) - 10);
  const last = Math.min(sorted.length, first + Math.ceil(scroll.h / ROW_H) + 20);

  const head = (key: string, label: React.ReactNode, meta?: PropMeta) => (
    <PropHover
      as="th"
      cls={cls}
      name={meta?.name ?? null}
      key={key}
      className={sort?.col === key ? "sorted" : ""}
      onClick={() => setSort(sort?.col === key ? (sort.dir === 1 ? { col: key, dir: -1 } : null) : { col: key, dir: 1 })}
    >
      {label}
      {sort?.col === key && <span className="sort-arrow">{sort.dir === 1 ? " ▲" : " ▼"}</span>}
      {meta?.scope.startsWith("tab:") && <span className="tab-badge">this tab</span>}
    </PropHover>
  );

  return (
    <div className="table-view">
      <div className="table-tools">
        <div className="pop-anchor">
          <button onClick={() => setPicker(!picker)}>Columns ({cols.length}) ▾</button>
          {picker && (
            <Popover className="props-pop">
              <div className="drawer-head">
                <b>Columns</b>
                <span className="spacer" />
                <button className="link" onClick={() => setPicker(false)}>
                  close
                </button>
              </div>
              <div className="props-pop-list">
                {props.map((m) => (
                  <PropHover as="label" cls={cls} name={m.name} key={m.ref}>
                    <input
                      type="checkbox"
                      checked={cols.some((c) => c.ref === m.ref)}
                      onChange={(e) => setCols(e.target.checked ? [...cols.map((c) => c.ref), m.ref] : cols.filter((c) => c.ref !== m.ref).map((c) => c.ref))}
                    />
                    <span className="prop-label">{m.label}</span>
                    {m.scope.startsWith("tab:") && <span className="tab-badge">this tab</span>}
                  </PropHover>
                ))}
              </div>
              <AddInstance cls={cls} />
            </Popover>
          )}
        </div>
        <button className={adding ? "active" : ""} onClick={() => setAdding(!adding)} disabled={!rows.length}>
          + formula column
        </button>
        <span className="muted small">click a header to sort this page · click a row to inspect</span>
      </div>
      {adding && rows.length > 0 && (
        <FormulaEditor
          cls={cls}
          tabId={tabId}
          objectId={rows[0].item.id}
          onDone={(meta) => {
            setAdding(false);
            if (meta) setCols([...cols.map((c) => c.ref), meta.ref]);
          }}
        />
      )}
      <div className="table-scroll" ref={box} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}>
        <table className="data-table">
          <thead>
            <tr>
              {head("__i", "#")}
              {head("__v", "value")}
              {cols.map((c) => head(c.ref, c.label, c))}
            </tr>
          </thead>
          <tbody>
            {first > 0 && (
              <tr style={{ height: first * ROW_H }}>
                <td colSpan={cols.length + 2} />
              </tr>
            )}
            {sorted.slice(first, last).map((r) => {
              const rec = values.get(cls, r.item.id);
              return (
                <tr
                  key={r.item.id + r.index}
                  className={`${r.item.id === selectedId ? "sel" : ""} ${r.deco.dim ? "dim" : ""} ${r.big ? "big" : ""}`}
                  onClick={(e) => onSelect(r.item, e)}
                >
                  <td className="muted idx">{r.index}</td>
                  <td className="val" style={textCss(r.deco.style)}>
                    {shortText(r.item.v, 24)}
                  </td>
                  {cols.map((c) => (
                    <td key={c.ref}>
                      <ValueView w={rec?.[c.ref]} type={c.result_type} prop={c.ref} />
                    </td>
                  ))}
                </tr>
              );
            })}
            {last < sorted.length && (
              <tr style={{ height: (sorted.length - last) * ROW_H }}>
                <td colSpan={cols.length + 2} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
