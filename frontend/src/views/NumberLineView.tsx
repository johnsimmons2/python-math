import { useEffect, useRef, useState } from "react";
import { useValuesVersion, values } from "../api/live";
import { shortText, toBigInt, type Item } from "../api/wire";
import { colorClass, type ViewProps } from ".";

const PAD = 40;
const AXIS_Y = 120;
const CHAR = 7.2;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setW(e[0].contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceStep(target: bigint): bigint {
  if (target <= 1n) return 1n;
  let p = 1n;
  while (p * 10n <= target) p *= 10n;
  for (const m of [1n, 2n, 5n, 10n]) if (p * m >= target) return p * m;
  return p * 10n;
}

const big = (v: bigint) => shortText(Number.isSafeInteger(Number(v)) ? Number(v) : { $int: v.toString() }, 10);

export function NumberLineView({ cls, items, selectedId, colorBy, onSelect }: ViewProps) {
  useValuesVersion();
  const [ref, width] = useWidth();
  const pts = items
    .map((it) => ({ it, v: toBigInt(it.v) }))
    .filter((p): p is { it: Item; v: bigint } => p.v !== null)
    .sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
  const skipped = items.length - pts.length;
  if (!pts.length) return <div className="empty">Values are too large to place on a number line.</div>;

  const min = pts[0].v;
  const max = pts[pts.length - 1].v;
  const span = max - min;
  const integerMode = span <= 3000n;
  const avail = Math.max(300, width - 2 * PAD);

  let W: number;
  let x: (v: bigint) => number;
  let ticks: { v: bigint; x: number; label: boolean }[] = [];

  if (integerMode) {
    const n = Number(span) + 1;
    const unit = Math.max(n <= 60 ? avail / n : 0, 18);
    W = n * unit;
    x = (v) => PAD + (Number(v - min) + 0.5) * unit;
    const labelW = big(max).length * CHAR + 10;
    let every = 1;
    for (const k of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) {
      every = k;
      if (k * unit >= labelW) break;
    }
    for (let v = min; v <= max; v++) ticks.push({ v, x: x(v), label: v % BigInt(every) === 0n });
  } else {
    W = Math.min(Math.max(avail, pts.length * 14), 30000);
    const Wb = BigInt(Math.round(W));
    x = (v) => PAD + Number(((v - min) * Wb) / span);
    const step = niceStep(span / BigInt(Math.max(1, Math.floor(W / 110))));
    let t = ((min + step - 1n) / step) * step;
    if (min < 0n) t = (min / step) * step;
    for (; t <= max; t += step) ticks.push({ v: t, x: x(t), label: true });
  }

  // item labels: drop ones that would overlap the previous label
  let lastLabelEnd = -Infinity;
  const labeled = new Set<number>();
  pts.forEach((p, i) => {
    const px = x(p.v);
    const w = shortText(p.it.v, 10).length * CHAR;
    if (px - w / 2 > lastLabelEnd + 4 || p.it.id === selectedId) {
      labeled.add(i);
      lastLabelEnd = px + w / 2;
    }
  });

  return (
    <div className="numline-view" ref={ref}>
      <div className="numline-meta muted small">
        {integerMode ? "every integer shown" : `scaled: ${big(min)} … ${big(max)}`}
        {skipped > 0 && ` · ${skipped} values too large to place`}
        {labeled.size < pts.length && ` · ${pts.length - labeled.size} labels hidden (hover a point)`}
      </div>
      <div className="numline-scroll">
        <svg width={W + 2 * PAD} height={AXIS_Y + 50}>
          <line x1={PAD - 10} x2={PAD + W + 10} y1={AXIS_Y} y2={AXIS_Y} className="axis" />
          {ticks.map((t) => (
            <g key={t.v.toString()}>
              <line x1={t.x} x2={t.x} y1={AXIS_Y - (t.label ? 6 : 3)} y2={AXIS_Y + (t.label ? 6 : 3)} className="tick" />
              {t.label && (
                <text x={t.x} y={AXIS_Y + 22} className="tick-label" textAnchor="middle">
                  {big(t.v)}
                </text>
              )}
            </g>
          ))}
          {pts.map((p, i) => {
            const px = x(p.v);
            const cc = colorClass(values.get(cls, p.it.id), colorBy);
            return (
              <g
                key={p.it.id + i}
                className={`pt ${cc} ${p.it.id === selectedId ? "sel" : ""}`}
                onClick={(e) => onSelect(p.it, e)}
              >
                <title>{shortText(p.it.v, 60)}</title>
                <circle cx={px} cy={AXIS_Y} r={integerMode ? 7 : 5} />
                {labeled.has(i) && (
                  <text x={px} y={AXIS_Y - 16} textAnchor="middle" className="pt-label">
                    {shortText(p.it.v, 10)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
