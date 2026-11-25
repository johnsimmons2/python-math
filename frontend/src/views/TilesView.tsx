import { useValuesVersion, values } from "../api/live";
import { shortText } from "../api/wire";
import { colorClass, type ViewProps } from ".";

export function TilesView({ cls, items, offset, selectedId, colorBy, onSelect }: ViewProps) {
  useValuesVersion();
  return (
    <div className="tiles-view">
      {items.map((it, i) => {
        const text = shortText(it.v, 9);
        return (
          <button
            key={it.id + i}
            className={`tile ${it.id === selectedId ? "sel" : ""} ${colorClass(values.get(cls, it.id), colorBy)} ${text.length > 6 ? "long" : ""}`}
            title={`#${(offset + i).toLocaleString()}: ${shortText(it.v, 60)}`}
            onClick={(e) => onSelect(it, e)}
          >
            <span className="tile-index">{offset + i}</span>
            {text}
          </button>
        );
      })}
    </div>
  );
}
