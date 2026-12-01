import { useState } from "react";
import { api } from "../api/client";
import { digitsOf, isError, isFrac, isObj, sup, type Wire } from "../api/wire";
import { FracView } from "./FracView";

/** Groups digits in threes with thin spaces for readability. */
function grouped(s: string) {
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Renders any integer exactly when short, in scientific form when long, expandable on click. */
export function IntView({ w, cls = "integer", inline = 24 }: { w: Wire; cls?: string; inline?: number }) {
  const d = digitsOf(w)!;
  const [full, setFull] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const sign = d.neg ? "−" : "";
  if (!d.partial && d.count <= inline) return <span className="num">{sign + grouped(d.digits)}</span>;

  const mant = `${d.digits[0]}.${d.digits.slice(1, 9)}`;
  const big = isObj(w) && "$big" in w ? (w as any).$big : null;
  const loadAll = async () => {
    if (big?.id) setFull(await api.digits(cls, big.id));
  };
  const digitsText = full ?? (!d.partial ? sign + d.digits : null);
  return (
    <span className="num big">
      <span className="sci" title="click to expand" onClick={() => setOpen(!open)}>
        {sign}
        {mant} × 10{sup(d.count - 1)}
      </span>
      <span className="digits-badge">{d.count.toLocaleString()} digits</span>
      {open && (
        <div className="all-digits">
          {digitsText ? (
            <>
              <button className="link" onClick={() => navigator.clipboard.writeText(digitsText.replace("−", "-"))}>
                copy
              </button>
              <code>{digitsText.length > 200_000 ? digitsText.slice(0, 200_000) + "…" : digitsText}</code>
            </>
          ) : (
            <>
              <code>
                {big.head}…{big.tail}
              </code>
              {big.id?.startsWith("h:") && (
                <button className="link" onClick={loadAll}>
                  load all digits
                </button>
              )}
            </>
          )}
        </div>
      )}
    </span>
  );
}

/** `prop` (name or ref) is what the decimal/fraction choice is remembered under. */
export function ValueView({ w, type, prop }: { w: Wire | undefined; type?: string; prop?: string }) {
  const [more, setMore] = useState(false);
  if (w === undefined) return <span className="spinner" title="computing…" />;
  if (isError(w)) {
    return (
      <span className={`err err-${w.kind}`} title={w.$error}>
        {w.kind === "guard" || w.kind === "limit" ? "—" : "⚠"} {w.$error}
      </span>
    );
  }
  if (typeof w === "boolean") return <span className={`bool ${w}`}>{w ? "yes" : "no"}</span>;
  if (w === null) return <span className="muted">—</span>;
  if (isFrac(w)) return <FracView w={w} prop={prop} />;
  if (digitsOf(w)) return <IntView w={w} />;
  if (typeof w === "number") return <span className="num">{w}</span>;
  if (typeof w === "string") return <span className="enum">{w}</span>;
  if (Array.isArray(w)) {
    if (type === "factorization") {
      if (w.length === 0) return <span className="muted">1 (empty product)</span>;
      return (
        <span className="factorization">
          {w.map((pe, i) => {
            const [p, e] = pe as Wire[];
            return (
              <span key={i}>
                {i > 0 && <span className="dot"> · </span>}
                <IntView w={p} inline={30} />
                {e !== 1 && <sup>{String(e)}</sup>}
              </span>
            );
          })}
        </span>
      );
    }
    const shown = more ? w : w.slice(0, 40);
    return (
      <span className="list">
        [
        {shown.map((x, i) => (
          <span key={i}>
            {i > 0 && ", "}
            <ValueView w={x} prop={prop} />
          </span>
        ))}
        {w.length > shown.length && (
          <button className="link" onClick={() => setMore(true)}>
            … +{(w.length - shown.length).toLocaleString()} more
          </button>
        )}
        ]<span className="muted small"> ({w.length})</span>
      </span>
    );
  }
  return <code>{JSON.stringify(w)}</code>;
}
