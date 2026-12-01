import { useEffect, useState } from "react";
import type { PropMeta } from "../api/client";
import { useValuesVersion, values } from "../api/live";
import { isError, isFrac, shortText, type Wire } from "../api/wire";
import type { ViewProps } from ".";
import { tileCss, tileNumCss, type Row } from "./rules";
import { usePanZoom } from "./usePanZoom";
import { FracView } from "../components/FracView";
import { PropHover } from "../components/PropLabel";

const TW = 76; // tile width in the single-row layout (unscaled)
const GAP = 6;

function SubTile({ cls, meta, v }: { cls: string; meta: PropMeta; v: Wire | undefined }) {
  let text: string;
  let klass = "";
  if (v === undefined) {
    text = "…";
    klass = "pending";
  } else if (isError(v)) {
    text = "—";
    klass = "na";
  } else if (v === true) {
    text = "✓";
    klass = "yes";
  } else if (v === false) {
    text = "·";
    klass = "no";
  } else if (Array.isArray(v)) {
    text = meta.result_type === "factorization" ? `${v.length}p` : `[${v.length}]`;
  } else text = shortText(v, 7);
  return (
    <PropHover as="span" cls={cls} name={meta.name} className={`subtile ${klass}`} title={`${meta.label}: ${v === undefined ? "computing…" : shortText(v as Wire, 60)}`}>
      {isFrac(v) ? <FracView w={v} prop={meta.ref} /> : text}
    </PropHover>
  );
}

function Tile({ row, cls, selected, tileProps, onSelect, style }: { row: Row; cls: string; selected: boolean; tileProps: PropMeta[]; onSelect: ViewProps["onSelect"]; style?: React.CSSProperties }) {
  const text = shortText(row.item.v, 9);
  const rec = values.get(cls, row.item.id);
  return (
    <button
      className={`tile ${selected ? "sel" : ""} ${text.length > 6 ? "long" : ""} ${row.deco.dim ? "dim" : ""} ${row.big ? "big" : ""}`}
      style={{ ...tileCss(row.deco.style), ...style }}
      title={`#${row.index.toLocaleString()}: ${shortText(row.item.v, 60)}`}
      onClick={(e) => onSelect(row.item, e)}
    >
      <span className="tile-index">{row.index}</span>
      <span className="tile-num" style={tileNumCss(row.deco.style)}>{text}</span>
      {tileProps.length > 0 && (
        <span className="subtiles">
          {tileProps.map((m) => (
            <SubTile key={m.ref} cls={cls} meta={m} v={rec?.[m.ref]} />
          ))}
        </span>
      )}
    </button>
  );
}

function RowStrip(props: ViewProps) {
  const { rows, cls, selectedId, onSelect, tileProps } = props;
  const pz = usePanZoom(0.05, 6);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    if (!pz.el) return;
    const ro = new ResizeObserver((e) => setWidth(e[0].contentRect.width));
    ro.observe(pz.el);
    return () => ro.disconnect();
  }, [pz.el]);
  const { zoom, offset } = pz.view;
  const step = (TW + GAP) * zoom;
  const first = Math.max(0, Math.floor(-offset / step) - 2);
  const last = Math.min(rows.length, first + Math.ceil(width / step) + 4);
  const tileH = 58 + tileProps.length * 17;
  return (
    <div className="strip-wrap">
      <div className="pz-hint muted small">
        scroll to zoom · drag to pan · double-click to reset · zoom {zoom.toFixed(2)}×
        <button className="link" onClick={pz.reset}>
          reset
        </button>
      </div>
      <div className={`strip ${pz.dragging ? "dragging" : ""}`} ref={pz.ref} {...pz.bind} style={{ height: tileH * zoom + 24 }}>
        <div className="strip-inner" style={{ transform: `translate(${offset}px, 8px) scale(${zoom})` }}>
          {rows.slice(first, last).map((r, k) => (
            <Tile
              key={r.item.id + r.index}
              row={r}
              cls={cls}
              selected={r.item.id === selectedId}
              tileProps={tileProps}
              onSelect={onSelect}
              style={{ position: "absolute", left: (first + k) * (TW + GAP), width: TW, minHeight: tileH }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function TilesView(props: ViewProps) {
  useValuesVersion();
  if (props.tileLayout === "row") return <RowStrip {...props} />;
  const { rows, cls, selectedId, onSelect, tileProps } = props;
  return (
    <div className={`tiles-view ${tileProps.length ? "with-props" : ""}`}>
      {rows.map((r) => (
        <Tile key={r.item.id + r.index} row={r} cls={cls} selected={r.item.id === selectedId} tileProps={tileProps} onSelect={onSelect} />
      ))}
    </div>
  );
}
