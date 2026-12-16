// The "?" beside an operator: hover for a preview card (summary, definition, shape rule and
// Wikipedia links), click to open the operator's full page in the wiki.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useOpDoc } from "../api/opdocs";
import { openOpDoc } from "../workspace";

let closeOthers: (() => void) | null = null; // one card at a time
const SHOW_MS = 350; // an explicit help icon answers quickly
const HIDE_MS = 400; // time to move the pointer onto the card

function Card({ opKey, anchor, onEnter, onLeave, onClose }: { opKey: string; anchor: DOMRect; onEnter: () => void; onLeave: () => void; onClose: () => void }) {
  const doc = useOpDoc(opKey);
  const W = 420;
  const below = anchor.bottom + 8 + 320 < window.innerHeight;
  const style: React.CSSProperties = {
    left: Math.max(8, Math.min(anchor.left - 12, window.innerWidth - W - 8)),
    width: W,
    maxHeight: Math.max(200, below ? window.innerHeight - anchor.bottom - 12 : anchor.top - 12),
    overflow: "auto",
    ...(below ? { top: anchor.bottom - 1 } : { bottom: window.innerHeight - anchor.top - 1 }),
  };
  return createPortal(
    <div className="prop-card op-card" style={style} onMouseEnter={onEnter} onMouseLeave={onLeave} onPointerDown={(e) => e.stopPropagation()}>
      {!doc ? (
        <div className="muted">
          <span className="spinner" /> loading…
        </div>
      ) : (
        <>
          <div className="card-head">
            <span className="op-sym">{doc.symbol}</span>
            <b>{doc.label}</b>
            <span className="muted small">{doc.group}</span>
            <span className="spacer" />
            <button
              className="card-btn"
              title="Open the full page"
              onClick={() => {
                openOpDoc(opKey, "view");
                onClose();
              }}
            >
              View
            </button>
            <button
              className="card-btn"
              title="Edit this operator's documentation"
              onClick={() => {
                openOpDoc(opKey, "edit");
                onClose();
              }}
            >
              ✎ Edit
            </button>
          </div>
          <div className="card-summary">{doc.doc.summary}</div>
          <div className="card-sec clamp6 prose">{doc.doc.definition}</div>
          <div className="card-sec">
            <span className="muted small">Shapes · </span>
            {doc.doc.shape}
          </div>
          {doc.links.length > 0 && (
            <div className="card-foot small">
              <span className="muted">Further reading · </span>
              {doc.links.map(([t, u], k) => (
                <span key={u}>
                  {k > 0 && " · "}
                  <a href={u} target="_blank" rel="noreferrer" title={u}>
                    {t}
                  </a>
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}

/** A small ? that previews the operator's documentation on hover and opens its page on click. */
export function OpHelp({ opKey, className = "" }: { opKey: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const showT = useRef<number | undefined>(undefined);
  const hideT = useRef<number | undefined>(undefined);
  const close = () => {
    window.clearTimeout(showT.current);
    window.clearTimeout(hideT.current);
    setAnchor(null);
  };
  useEffect(() => () => close(), []);
  const enter = () => {
    window.clearTimeout(hideT.current);
    if (anchor) return;
    window.clearTimeout(showT.current);
    showT.current = window.setTimeout(() => {
      if (!ref.current) return;
      closeOthers?.();
      closeOthers = close;
      setAnchor(ref.current.getBoundingClientRect());
    }, SHOW_MS);
  };
  const leave = () => {
    window.clearTimeout(showT.current);
    hideT.current = window.setTimeout(() => setAnchor(null), HIDE_MS);
  };
  return (
    <span
      ref={ref}
      role="button"
      tabIndex={0}
      className={`op-help ${className}`}
      title=""
      aria-label="About this operator"
      onMouseEnter={enter}
      onMouseLeave={leave}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
        openOpDoc(opKey, "view");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openOpDoc(opKey, "view");
        }
      }}
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
    >
      ?
      {anchor && <Card opKey={opKey} anchor={anchor} onEnter={() => window.clearTimeout(hideT.current)} onLeave={leave} onClose={close} />}
    </span>
  );
}
