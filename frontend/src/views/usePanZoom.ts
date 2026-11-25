import { useCallback, useEffect, useRef, useState } from "react";

export type PanZoomView = { zoom: number; offset: number };

/**
 * Horizontal pan & zoom: mouse wheel zooms around the cursor, drag pans, horizontal wheel /
 * shift+wheel pans. A click that ends a drag is swallowed so dragging never selects an item.
 */
export function usePanZoom(minZoom: number, maxZoom: number, origin = 0) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<PanZoomView>({ zoom: 1, offset: 0 });
  const limits = useRef({ minZoom, maxZoom });
  limits.current = { minZoom, maxZoom };
  const originRef = useRef(origin);
  originRef.current = origin;
  const drag = useRef<{ x: number; offset: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const setRef = useCallback((node: HTMLDivElement | null) => {
    ref.current = node;
    setEl(node);
  }, []);
  useEffect(() => {
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left - originRef.current; // content x = origin + offset + u * zoom
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = e.shiftKey ? e.deltaY : e.deltaX;
        setView((v) => ({ ...v, offset: v.offset - d }));
        return;
      }
      const factor = Math.exp(-e.deltaY * 0.0015);
      setView((v) => {
        const z = Math.min(limits.current.maxZoom, Math.max(limits.current.minZoom, v.zoom * factor));
        const rf = z / v.zoom;
        return { zoom: z, offset: mx - (mx - v.offset) * rf };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [el]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, offset: view.offset, moved: false };
    },
    [view.offset],
  );
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) > 3) {
      d.moved = true;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* pointer already released */
      }
    }
    if (d.moved) setView((v) => ({ ...v, offset: d.offset + dx }));
  }, []);
  const onPointerUp = useCallback(() => {
    suppressClick.current = !!drag.current?.moved;
    drag.current = null;
  }, []);
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (suppressClick.current) {
      e.stopPropagation();
      suppressClick.current = false;
    }
  }, []);

  const reset = useCallback(() => setView({ zoom: 1, offset: 0 }), []);
  return {
    ref: setRef,
    el,
    view,
    setView,
    reset,
    dragging: !!drag.current?.moved,
    bind: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onClickCapture, onDoubleClick: reset },
  };
}
