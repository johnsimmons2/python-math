// A property name that, after hovering (1.5 s unless changed in Options), shows a Wikipedia-style preview card with the
// property's summary, meaning and how it is calculated. "View" opens the full property page;
// "Edit" opens it in edit mode.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePropDoc } from "../api/docs";
import { settingValue } from "../api/settings";
import { openPropDoc } from "../workspace";

let closeOthers: (() => void) | null = null; // only one card at a time

function Card({ cls, name, anchor, onEnter, onLeave, onClose }: { cls: string; name: string; anchor: DOMRect; onEnter: () => void; onLeave: () => void; onClose: () => void }) {
  const doc = usePropDoc(cls, name);
  const W = 380;
  const below = anchor.bottom + 8 + 260 < window.innerHeight;
  const style: React.CSSProperties = {
    left: Math.max(8, Math.min(anchor.left, window.innerWidth - W - 8)),
    width: W,
    // touch the anchor (no gap) so moving the pointer onto the card never leaves both
    ...(below ? { top: anchor.bottom - 1 } : { bottom: window.innerHeight - anchor.top - 1 }),
  };
  return createPortal(
    <div className="prop-card" style={style} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {!doc ? (
        <div className="muted">
          <span className="spinner" /> loading…
        </div>
      ) : (
        <>
          <div className="card-head">
            <b>{doc.meta.label}</b>
            <code className="muted small">{doc.meta.name}</code>
            <span className="spacer" />
            <button
              className="card-btn"
              title="Open the full property page"
              onClick={() => {
                openPropDoc(cls, name, "view");
                onClose();
              }}
            >
              View
            </button>
            <button
              className="card-btn"
              title="Edit this property's documentation"
              onClick={() => {
                openPropDoc(cls, name, "edit");
                onClose();
              }}
            >
              ✎ Edit
            </button>
          </div>
          <div className="card-summary">{doc.doc.summary}</div>
          {doc.doc.meaning && <div className="card-sec">{doc.doc.meaning}</div>}
          {doc.doc.calculation && (
            <div className="card-sec">
              <span className="muted small">How it's calculated · </span>
              {doc.doc.calculation}
            </div>
          )}
          {(doc.doc.extra ?? []).length > 0 && (
            <div className="muted small">
              + {doc.doc.extra!.length} more section{doc.doc.extra!.length === 1 ? "" : "s"} on the full page
            </div>
          )}
          {doc.meta.params.length > 0 && (
            <div className="card-sec">
              <span className="muted small">Parameters · </span>
              {doc.meta.params.map((q) => `${q.name}: ${q.label} (default ${q.default})`).join("; ")}
            </div>
          )}
          {doc.doc.notes && (
            <div className="card-sec clamp">
              <span className="muted small">Notes · </span>
              {doc.doc.notes}
            </div>
          )}
          <div className="card-foot muted small">
            {doc.meta.result_type} · cost: {doc.meta.cost}
            {doc.meta.deps.length > 0 && <> · uses {doc.meta.deps.join(", ")}</>}
            {doc.doc.oeis && (
              <>
                {" · "}
                <a href={`https://oeis.org/${doc.doc.oeis}`} target="_blank" rel="noreferrer">
                  OEIS {doc.doc.oeis}
                </a>
              </>
            )}
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}

/** A property name: hover for 1.5 s for the explanation card. */
export function PropLabel({ cls, name, children }: { cls: string; name: string; children: ReactNode }) {
  return (
    <PropHover cls={cls} name={name} as="span" className="prop-label">
      {children}
    </PropHover>
  );
}

type HoverProps = {
  cls: string;
  name: string | null; // null = no card (renders the element plainly)
  as?: keyof React.JSX.IntrinsicElements;
  className?: string;
  children?: ReactNode;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseLeave?: (e: React.MouseEvent) => void;
  [rest: string]: any;
};

/**
 * Any element (a whole row, cell or chip) that shows the property's explanation card after the
 * pointer rests anywhere on it for 1.5 s. Keeps the element's own mouse handlers working.
 */
export function PropHover({ cls, name: propRef, as = "span", className, children, onMouseEnter, onMouseLeave, ...rest }: HoverProps) {
  const name = propRef && propRef.split("(")[0]; // docs are per property, not per instance
  const ref = useRef<HTMLElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hideTimer = useRef<number | undefined>(undefined);
  const close = () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(hideTimer.current);
    setAnchor(null);
  };
  useEffect(() => () => close(), []);

  const enter = () => {
    window.clearTimeout(hideTimer.current);
    if (anchor || !name) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!ref.current) return;
      closeOthers?.();
      closeOthers = close;
      setAnchor(ref.current.getBoundingClientRect());
    }, settingValue("display.hover_delay", 1.5) * 1000);
  };
  const leave = () => {
    window.clearTimeout(timer.current);
    hideTimer.current = window.setTimeout(() => setAnchor(null), 450); // time to move onto the card
  };

  const Tag = as as any;
  return (
    <Tag
      {...rest}
      ref={ref}
      className={className}
      onMouseEnter={(e: React.MouseEvent) => {
        onMouseEnter?.(e);
        enter();
      }}
      onMouseLeave={(e: React.MouseEvent) => {
        onMouseLeave?.(e);
        leave();
      }}
    >
      {children}
      {anchor && name && (
        <Card cls={cls} name={name} anchor={anchor} onEnter={() => window.clearTimeout(hideTimer.current)} onLeave={leave} onClose={close} />
      )}
    </Tag>
  );
}
