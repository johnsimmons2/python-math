import { useEffect, useMemo, useState } from "react";
import { shortText, toBigInt } from "../api/wire";
import type { ViewProps } from ".";
import type { Row } from "./rules";
import { usePanZoom } from "./usePanZoom";

const PAD = 40;
const AXIS_Y = 110;
const CHAR = 7.2;
const SCALE = 2n ** 40n; // normalized unit space for spans beyond float precision

function niceStep(target: bigint): bigint {
  if (target <= 1n) return 1n;
  let p = 1n;
  while (p * 10n <= target) p *= 10n;
  for (const m of [1n, 2n, 5n, 10n]) if (p * m >= target) return p * m;
  return p * 10n;
}

const label = (v: bigint) => shortText(Number.isSafeInteger(Number(v)) ? Number(v) : { $int: v.toString() }, 10);

export function NumberLineView({ rows, selectedId, onSelect }: ViewProps) {
  const pts = useMemo(
    () =>
      rows
        .map((r) => ({ r, v: toBigInt(r.item.v) }))
        .filter((p): p is { r: Row; v: bigint } => p.v !== null)
        .sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0)),
    [rows],
  );
  const min = pts.length ? pts[0].v : 0n;
  const max = pts.length ? pts[pts.length - 1].v : 0n;
  const span = max - min;
  const big = span > 2n ** 50n;
  const unitsTotal = big ? Number(SCALE) : Math.max(1, Number(span));
  const toU = (v: bigint) => (big ? Number(((v - min) * SCALE) / span) : Number(v - min));
  const fromU = (u: number) => (big ? min + (BigInt(Math.floor(u)) * span) / SCALE : min + BigInt(Math.floor(u)));

  const [width, setWidth] = useState(800);
  const avail = Math.max(200, width - 2 * PAD);
  const base = avail / unitsTotal; // px per unit at zoom 1 (fit all)
  const maxZoom = Math.max(4, 80 / base); // allow zooming until integers are 80px apart
  const pz = usePanZoom(0.25, maxZoom, PAD);
  useEffect(() => {
    if (!pz.el) return;
    const ro = new ResizeObserver((e) => setWidth(e[0].contentRect.width));
    ro.observe(pz.el);
    return () => ro.disconnect();
  }, [pz.el]);
  // refit when the data changes
  useEffect(() => pz.reset(), [min, max]);

  if (!pts.length)
    return (
      <div className="numline-view">
        <div className="numline-canvas" ref={pz.ref}>
          <div className="empty">Nothing to place on a number line (values hidden or too large).</div>
        </div>
      </div>
    );

  const { zoom, offset } = pz.view;
  const ppu = base * zoom; // px per unit
  const x = (u: number) => PAD + offset + u * ppu;
  const u0 = (-PAD - offset) / ppu;
  const u1 = (width - PAD - offset) / ppu;

  // ticks
  const ticks: { v: bigint; x: number; label: boolean }[] = [];
  const integerTicks = !big && ppu >= 6;
  if (integerTicks) {
    const labelW = label(max).length * CHAR + 10;
    let every = 1;
    for (const k of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) {
      every = k;
      if (k * ppu >= labelW) break;
    }
    const a = Math.max(0, Math.floor(u0));
    const b = Math.min(unitsTotal, Math.ceil(u1));
    for (let u = a; u <= b && ticks.length < 3000; u++) {
      const v = min + BigInt(u);
      ticks.push({ v, x: x(u), label: v % BigInt(every) === 0n });
    }
  } else {
    const unitsPerTick = 110 / ppu;
    const realStep = niceStep(big ? (BigInt(Math.ceil(unitsPerTick)) * span) / SCALE + 1n : BigInt(Math.ceil(unitsPerTick)));
    let t = fromU(Math.max(0, u0));
    t = t >= 0n ? ((t + realStep - 1n) / realStep) * realStep : (t / realStep) * realStep;
    for (; ticks.length < 200; t += realStep) {
      const u = toU(t);
      if (u > u1 || t > max + realStep) break;
      ticks.push({ v: t, x: x(u), label: true });
    }
  }

  // visible points and non-overlapping labels
  const visible = pts.filter((p) => {
    const u = toU(p.v);
    return u >= u0 - 2 && u <= u1 + 2;
  });
  // selected and hover-enlarged points get their labels placed first; nothing overlaps
  const labeled = new Set<string>();
  const placed: [number, number][] = [];
  const priority = (p: (typeof visible)[number]) => (p.r.item.id === selectedId ? 0 : p.r.big ? 1 : 2);
  for (const p of [...visible].sort((a, b) => priority(a) - priority(b))) {
    const px = x(toU(p.v));
    const w = shortText(p.r.item.v, 10).length * CHAR * (p.r.big ? 1.1 : 1);
    const a = px - w / 2 - 3;
    const b = px + w / 2 + 3;
    if (placed.some(([l, r]) => a < r && b > l)) continue;
    placed.push([a, b]);
    labeled.add(p.r.item.id + p.r.index);
    if (placed.length > 400) break;
  }
  const axisL = Math.max(0, x(0) - 10);
  const axisR = Math.min(width, x(unitsTotal) + 10);

  return (
    <div className="numline-view">
      <div className="numline-meta muted small">
        {label(min)} … {label(max)} · {integerTicks ? "every integer shown" : "scaled"} · scroll to zoom, drag to pan, double-click to
        fit · {visible.length.toLocaleString()} of {pts.length.toLocaleString()} points in view
        {labeled.size < visible.length && ` · ${visible.length - labeled.size} labels hidden`}
        <button className="link" onClick={pz.reset}>
          fit
        </button>
      </div>
      <div className={`numline-canvas ${pz.dragging ? "dragging" : ""}`} ref={pz.ref} {...pz.bind}>
        <svg width={width} height={AXIS_Y + 50}>
          <line x1={axisL} x2={axisR} y1={AXIS_Y} y2={AXIS_Y} className="axis" />
          {ticks.map((t) => (
            <g key={t.v.toString()}>
              <line x1={t.x} x2={t.x} y1={AXIS_Y - (t.label ? 6 : 3)} y2={AXIS_Y + (t.label ? 6 : 3)} className="tick" />
              {t.label && (
                <text x={t.x} y={AXIS_Y + 22} className="tick-label" textAnchor="middle">
                  {label(t.v)}
                </text>
              )}
            </g>
          ))}
          {visible.map((p) => {
            const px = x(toU(p.v));
            const s = p.r.deco.style;
            const r = (integerTicks ? 7 : 5) * (p.r.big ? 1.8 : 1);
            const key = p.r.item.id + p.r.index;
            const lw = shortText(p.r.item.v, 10).length * CHAR;
            return (
              <g
                key={key}
                className={`pt ${p.r.item.id === selectedId ? "sel" : ""} ${p.r.deco.dim ? "dim" : ""} ${p.r.big ? "big" : ""}`}
                onClick={(e) => onSelect(p.r.item, e)}
              >
                <title>{`#${p.r.index}: ${shortText(p.r.item.v, 60)}`}</title>
                <circle cx={px} cy={AXIS_Y} r={r} style={{ fill: s.bg ?? undefined, stroke: s.border ?? undefined, strokeWidth: s.border ? 3 : undefined }} />
                {labeled.has(key) && (
                  <>
                    <text
                      x={px}
                      y={AXIS_Y - 14 - r}
                      textAnchor="middle"
                      className="pt-label"
                      style={{ fill: s.text ?? undefined, fontWeight: s.bold || p.r.big ? 700 : undefined }}
                    >
                      {shortText(p.r.item.v, 10)}
                    </text>
                    {s.underline && <line x1={px - lw / 2} x2={px + lw / 2} y1={AXIS_Y - 10 - r} y2={AXIS_Y - 10 - r} stroke={s.underline} strokeWidth={2} />}
                  </>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
