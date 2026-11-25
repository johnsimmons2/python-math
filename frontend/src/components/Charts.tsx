// Minimal single-series SVG charts: thin marks, recessive axes, hover tooltip on every mark.
import { useEffect, useRef, useState } from "react";

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setW(e[0].contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const H = 230;
const M = { l: 56, r: 14, t: 12, b: 38 };

function niceTicks(lo: number, hi: number, n = 5): number[] {
  if (!isFinite(lo) || !isFinite(hi)) return [];
  if (hi === lo) return [lo];
  const raw = (hi - lo) / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9 * step; t += step) out.push(+t.toPrecision(12));
  return out;
}

export function fmt(n: number, log = false): string {
  if (log) return `10^${+n.toFixed(2)}`;
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e7 || a < 1e-3)) return n.toExponential(2);
  return (+n.toPrecision(6)).toLocaleString();
}

type Tip = { x: number; y: number; lines: string[] } | null;

function Tooltip({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div className="chart-tip" style={{ left: tip.x + 12, top: tip.y - 10 }}>
      {tip.lines.map((l, i) => (
        <div key={i} className={i === 0 ? "" : "muted"}>
          {l}
        </div>
      ))}
    </div>
  );
}

export type Bar = { label: string; count: number; detail?: string };

export function BarChart({ bars, xLabel, yLabel = "count" }: { bars: Bar[]; xLabel: string; yLabel?: string }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip>(null);
  const [hi, setHi] = useState<number | null>(null);
  const iw = Math.max(100, width - M.l - M.r);
  const ih = H - M.t - M.b;
  const maxC = Math.max(1, ...bars.map((b) => b.count));
  const bw = iw / Math.max(1, bars.length);
  const gap = bars.length > 1 ? Math.min(2, bw * 0.2) : 0;
  const yt = niceTicks(0, maxC, 4);
  const every = Math.max(1, Math.ceil((bars.length * 46) / iw));
  return (
    <div className="chart" ref={ref} onMouseLeave={() => (setTip(null), setHi(null))}>
      <svg width={width} height={H}>
        <g transform={`translate(${M.l},${M.t})`}>
          {yt.map((t) => (
            <g key={t}>
              <line x1={0} x2={iw} y1={ih - (t / maxC) * ih} y2={ih - (t / maxC) * ih} className="grid" />
              <text x={-8} y={ih - (t / maxC) * ih} className="axis-label" textAnchor="end" dominantBaseline="middle">
                {fmt(t)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const h = (b.count / maxC) * ih;
            const r = Math.min(4, (bw - gap) / 2, h);
            const x0 = i * bw + gap / 2;
            const w = Math.max(1, bw - gap);
            return (
              <g key={i}>
                <path
                  className={`bar ${hi === i ? "hi" : ""}`}
                  d={`M${x0},${ih} V${ih - h + r} Q${x0},${ih - h} ${x0 + r},${ih - h} H${x0 + w - r} Q${x0 + w},${ih - h} ${x0 + w},${ih - h + r} V${ih} Z`}
                />
                <rect
                  x={i * bw}
                  y={0}
                  width={bw}
                  height={ih}
                  fill="transparent"
                  onMouseMove={(e) => {
                    const box = ref.current!.getBoundingClientRect();
                    setHi(i);
                    setTip({ x: e.clientX - box.left, y: e.clientY - box.top, lines: [b.label, `${b.count.toLocaleString()} ${yLabel}`, ...(b.detail ? [b.detail] : [])] });
                  }}
                />
                {i % every === 0 && (
                  <text x={i * bw + bw / 2} y={ih + 16} className="axis-label" textAnchor="middle">
                    {b.label.length > 10 ? b.label.slice(0, 9) + "…" : b.label}
                  </text>
                )}
              </g>
            );
          })}
          <line x1={0} x2={iw} y1={ih} y2={ih} className="baseline" />
          <text x={iw / 2} y={ih + 34} className="axis-title" textAnchor="middle">
            {xLabel}
          </text>
        </g>
      </svg>
      <Tooltip tip={tip} />
    </div>
  );
}

export function ScatterChart({
  points,
  xLabel,
  yLabel,
  logX = false,
  logY = false,
  line = false,
}: {
  points: [number, number][];
  xLabel: string;
  yLabel: string;
  logX?: boolean;
  logY?: boolean;
  line?: boolean;
}) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip>(null);
  const [hi, setHi] = useState<number | null>(null);
  const iw = Math.max(100, width - M.l - M.r);
  const ih = H - M.t - M.b;
  if (!points.length) return <div className="empty">No numeric values to plot.</div>;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 === x0) x1 = x0 + 1;
  if (y1 === y0) y1 = y0 + 1;
  const sx = (x: number) => ((x - x0) / (x1 - x0)) * iw;
  const sy = (y: number) => ih - ((y - y0) / (y1 - y0)) * ih;
  const sorted = line ? [...points].sort((a, b) => a[0] - b[0]) : points;
  const onMove = (e: React.MouseEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const mx = e.clientX - box.left - M.l;
    const my = e.clientY - box.top - M.t;
    let best = -1, bd = Infinity;
    sorted.forEach(([x, y], i) => {
      const d = (sx(x) - mx) ** 2 + (line ? 0 : (sy(y) - my) ** 2);
      if (d < bd) { bd = d; best = i; }
    });
    if (best < 0 || bd > 900 * (line ? 4 : 1)) return (setTip(null), setHi(null));
    const [x, y] = sorted[best];
    setHi(best);
    setTip({ x: e.clientX - box.left, y: e.clientY - box.top, lines: [`${yLabel}: ${fmt(y, logY)}`, `${xLabel}: ${fmt(x, logX)}`] });
  };
  return (
    <div className="chart" ref={ref} onMouseLeave={() => (setTip(null), setHi(null))}>
      <svg width={width} height={H} onMouseMove={onMove}>
        <g transform={`translate(${M.l},${M.t})`}>
          {niceTicks(y0, y1, 4).map((t) => (
            <g key={"y" + t}>
              <line x1={0} x2={iw} y1={sy(t)} y2={sy(t)} className="grid" />
              <text x={-8} y={sy(t)} className="axis-label" textAnchor="end" dominantBaseline="middle">{fmt(t, logY)}</text>
            </g>
          ))}
          {niceTicks(x0, x1, 5).map((t) => (
            <text key={"x" + t} x={sx(t)} y={ih + 16} className="axis-label" textAnchor="middle">{fmt(t, logX)}</text>
          ))}
          <line x1={0} x2={iw} y1={ih} y2={ih} className="baseline" />
          {line ? (
            <path className="series-line" d={sorted.map(([x, y], i) => `${i ? "L" : "M"}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join("")} />
          ) : (
            sorted.map(([x, y], i) => <circle key={i} className="dot" cx={sx(x)} cy={sy(y)} r={points.length > 1500 ? 2 : 3} />)
          )}
          {hi !== null && sorted[hi] && <circle className="dot-hi" cx={sx(sorted[hi][0])} cy={sy(sorted[hi][1])} r={5} />}
          <text x={iw / 2} y={ih + 34} className="axis-title" textAnchor="middle">{xLabel}{logX ? " (log₁₀)" : ""}</text>
          <text transform={`translate(${-44},${ih / 2}) rotate(-90)`} className="axis-title" textAnchor="middle">{yLabel}{logY ? " (log₁₀)" : ""}</text>
        </g>
      </svg>
      <Tooltip tip={tip} />
    </div>
  );
}
