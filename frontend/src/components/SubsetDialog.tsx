import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type CollectionSpec, type Cond, type PropMeta } from "../api/client";
import { isBig, isError, isFrac, shortText, toFrac, type Item, type Wire } from "../api/wire";
import { getDock, openCollection, type CollectionParams } from "../workspace";
import { ValueView } from "./NumberView";

/** Condition that selects objects having exactly this value of the property. */
export function condFor(prop: string, v: Wire): Cond | string {
  if (isError(v) || v === null) return { prop, op: "error" };
  if (v === true) return { prop, op: "true" };
  if (v === false) return { prop, op: "false" };
  if (isBig(v) || (isFrac(v) && !toFrac(v))) return "this value is too large to match exactly";
  return { prop, op: "eq", value: v };
}

export function SubsetDialog({
  sourceId,
  meta,
  value,
  onClose,
}: {
  sourceId: string;
  meta: PropMeta;
  value: Wire;
  onClose: () => void;
}) {
  const [without, setWithout] = useState(false);
  const [res, setRes] = useState<{ length: number; title: string; failed: number; spec: CollectionSpec } | null>(null);
  const [preview, setPreview] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = useRef(`subset-${Math.random().toString(36).slice(2, 9)}`).current;

  const source = getDock()?.getPanel(sourceId);
  const sourceParams = source?.params as CollectionParams | undefined;
  const cond = condFor(meta.ref, value);
  const spec = useMemo<CollectionSpec | null>(
    () =>
      sourceParams && typeof cond !== "string"
        ? { kind: "filter", base: sourceParams.spec, where: [cond], mode: "all", negate: without }
        : null,
    [sourceParams?.spec, without],
  );

  useEffect(() => {
    if (!spec) return;
    let cancelled = false;
    setBusy(true);
    setError(null);
    setRes(null);
    api
      .describe(spec, owner)
      .then(async (d) => {
        if (cancelled) return;
        setRes(d);
        const w = await api.window(d.spec, 0, 80, owner);
        if (!cancelled) setPreview(w.items);
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [JSON.stringify(spec)]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);

  const close = () => {
    if (busy) api.cancelOwner(owner).catch(() => {});
    onClose();
  };

  return createPortal(
    <div className="modal-backdrop" onMouseDown={close}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <b>Objects by property</b>
          <span className="spacer" />
          <button className="link" onClick={close}>
            close
          </button>
        </div>
        <div className="modal-body">
          {!sourceParams ? (
            <div className="error-box">The source tab for this inspector is closed.</div>
          ) : typeof cond === "string" ? (
            <div className="error-box">{cond}</div>
          ) : (
            <>
              <p>
                From <b>{sourceParams.title}</b>, objects{" "}
                <span className="seg small inline-seg">
                  <button className={!without ? "on" : ""} onClick={() => setWithout(false)}>
                    with
                  </button>
                  <button className={without ? "on" : ""} onClick={() => setWithout(true)}>
                    without
                  </button>
                </span>{" "}
                <b>{meta.label}</b> = <ValueView w={value} type={meta.result_type} prop={meta.ref} />
              </p>
              {busy && (
                <p className="muted">
                  <span className="spinner" /> scanning the set in background workers… large sets can take a while (progress in Jobs)
                </p>
              )}
              {error && <div className="error-box">{error}</div>}
              {res && (
                <>
                  <p>
                    <b>{res.length.toLocaleString()}</b> matching object{res.length === 1 ? "" : "s"}
                    {res.failed > 0 && <span className="warn small"> · {res.failed.toLocaleString()} could not be evaluated (timed out)</span>}
                  </p>
                  <div className="preview">
                    {preview.map((it) => (
                      <span key={it.id} className="chip">
                        {shortText(it.v, 14)}
                      </span>
                    ))}
                    {res.length > preview.length && <span className="muted"> … +{(res.length - preview.length).toLocaleString()} more</span>}
                  </div>
                </>
              )}
            </>
          )}
        </div>
        <div className="modal-foot">
          <button
            className="primary"
            disabled={!res || res.length === 0}
            onClick={() => {
              if (res) openCollection(res.spec, res.title);
              onClose();
            }}
          >
            Open as new tab
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
