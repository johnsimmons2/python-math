// An exact rational: decimal first, click to switch to the fraction. The chosen form is remembered
// per property (localStorage) and shared by every place that shows that property.
import { useSyncExternalStore } from "react";
import { useSetting } from "../api/settings";
import { fracDecimal, type Frac } from "../api/wire";
import { IntView } from "./NumberView";

type Form = "decimal" | "fraction";
const PREFIX = "numlab.frac:";
const memory = new Map<string, Form>(); // also covers unavailable localStorage
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};

function stored(key: string): Form | null {
  if (memory.has(key)) return memory.get(key)!;
  try {
    const v = localStorage.getItem(key);
    return v === "decimal" || v === "fraction" ? v : null;
  } catch {
    return null;
  }
}

export function FracView({ w, prop }: { w: Frac; prop?: string }) {
  const key = PREFIX + (prop ?? "").split("(")[0];
  const chosen = useSyncExternalStore(subscribe, () => stored(key));
  const fallback = useSetting<Form>("display.fraction_default", "decimal");
  const form = chosen ?? fallback;
  const toggle = () => {
    const next: Form = form === "decimal" ? "fraction" : "decimal";
    memory.set(key, next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* remembered for this session only */
    }
    listeners.forEach((f) => f());
  };
  return (
    <span
      className={`num frac ${form}`}
      role="button"
      tabIndex={0}
      title={form === "decimal" ? "exact rational: click for the fraction" : `≈ ${fracDecimal(w, 16)}: click for the decimal`}
      onClick={(e) => {
        e.stopPropagation(); // rows around it have their own click action
        // expanding a big numerator or denominator is not a toggle
        if (!(e.target as HTMLElement).closest(".sci, .all-digits")) toggle();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }}
    >
      {form === "decimal" ? (
        fracDecimal(w)
      ) : (
        <>
          <IntView w={w.$frac.n} />
          <span className="frac-slash">⁄</span>
          <IntView w={w.$frac.d} />
        </>
      )}
      <span className="frac-icon" aria-hidden>
        ⇄
      </span>
    </span>
  );
}
