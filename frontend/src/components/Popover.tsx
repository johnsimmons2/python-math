// A popup under its button (inside a .pop-anchor) that always fits the visible part of its pane.
// Panes clip their content, so it is placed and limited by what clips it, not by the window.
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

const GAP = 8;

/** The part of the window in which an element can be seen. */
function visibleArea(el: HTMLElement) {
  const area = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (let a = el.parentElement; a; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const r = a.getBoundingClientRect();
    const left = r.left + a.clientLeft, top = r.top + a.clientTop; // inside borders and scrollbars
    area.left = Math.max(area.left, left);
    area.top = Math.max(area.top, top);
    area.right = Math.min(area.right, left + a.clientWidth);
    area.bottom = Math.min(area.bottom, top + a.clientHeight);
  }
  return area;
}

function fit(box: HTMLElement) {
  const anchor = box.offsetParent?.getBoundingClientRect();
  if (!anchor) return; // hidden tab
  box.style.maxWidth = box.style.left = "0"; // measure the pane without this popup widening it
  const area = visibleArea(box);
  box.style.maxWidth = `${Math.max(0, area.right - area.left - 2 * GAP)}px`;
  const left = Math.max(area.left + GAP, Math.min(anchor.left, area.right - GAP - box.offsetWidth));
  box.style.left = `${left - anchor.left}px`;
  box.style.maxHeight = `${Math.max(140, area.bottom - GAP - box.getBoundingClientRect().top)}px`;
}

export function Popover({ className, children }: { className: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) fit(box.current);
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fit(el));
    };
    // resizing the pane (dragging a split) or its controls wrapping onto another line
    const ro = new ResizeObserver(refit);
    for (let a: HTMLElement | null = el.parentElement; a; a = a.parentElement) ro.observe(a);
    window.addEventListener("resize", refit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", refit);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div className={className} ref={box} onClick={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}
