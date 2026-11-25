import { useValuesVersion, values } from "../api/live";
import { shortText } from "../api/wire";
import { colorClass, type ViewProps } from ".";

export function CsvView({ cls, items, selectedId, colorBy, onSelect }: ViewProps) {
  useValuesVersion();
  const copy = () => navigator.clipboard.writeText(items.map((i) => shortText(i.v, 1e9)).join(", "));
  return (
    <div className="csv-view">
      <button className="link copy" onClick={copy}>
        copy page
      </button>
      <p>
        {items.map((it, i) => (
          <span key={it.id + i}>
            <span
              className={`csv-item ${it.id === selectedId ? "sel" : ""} ${colorClass(values.get(cls, it.id), colorBy)}`}
              onClick={(e) => onSelect(it, e)}
            >
              {shortText(it.v, 40)}
            </span>
            {i < items.length - 1 && ", "}
          </span>
        ))}
      </p>
    </div>
  );
}
