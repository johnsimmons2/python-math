import { shortText } from "../api/wire";
import type { ViewProps } from ".";
import { textCss } from "./rules";

export function CsvView({ rows, selectedId, onSelect }: ViewProps) {
  const copy = () => navigator.clipboard.writeText(rows.map((r) => shortText(r.item.v, 1e9)).join(", "));
  return (
    <div className="csv-view">
      <button className="link copy" onClick={copy}>
        copy visible
      </button>
      <p>
        {rows.map((r, i) => (
          <span key={r.item.id + r.index}>
            <span
              className={`csv-item ${r.item.id === selectedId ? "sel" : ""} ${r.deco.dim ? "dim" : ""} ${r.big ? "big" : ""}`}
              style={textCss(r.deco.style)}
              title={`#${r.index.toLocaleString()}`}
              onClick={(e) => onSelect(r.item, e)}
            >
              {shortText(r.item.v, 40)}
            </span>
            {i < rows.length - 1 && ", "}
          </span>
        ))}
      </p>
    </div>
  );
}
