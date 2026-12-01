// Property page: a readable "view" of everything known about a property, and an "edit" mode for
// its documentation (built-in text can be overridden; custom sections can be added over time).
// The definition code is always read-only.
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useState } from "react";
import { useApp } from "../api/live";
import { resetDoc, saveDoc, usePropDoc, type DocFields, type PropDoc } from "../api/docs";
import { openPropDoc } from "../workspace";

export type PropDocParams = { cls: string; name: string; mode?: "view" | "edit" };

const FIELDS: { key: Exclude<keyof DocFields, "extra" | "oeis">; label: string; hint: string; rows: number }[] = [
  { key: "summary", label: "Summary", hint: "Shown first when hovering the property name. One or two sentences.", rows: 2 },
  { key: "meaning", label: "What it means", hint: "Intuition, significance, related ideas.", rows: 4 },
  { key: "calculation", label: "How it's calculated", hint: "Method and algorithm in words (the code is shown below).", rows: 3 },
  { key: "notes", label: "Notes", hint: "Caveats, limits, observations, open questions, references.", rows: 5 },
];

function Header({ doc, cls, children }: { doc: PropDoc; cls: string; children: React.ReactNode }) {
  const m = doc.meta;
  return (
    <div className="propdoc-head">
      <div>
        <h2>{m.label}</h2>
        <div className="muted small">
          <code>
            {cls}.{m.name}
          </code>{" "}
          · {m.kind} · {m.result_type} · cost {m.cost} · scope {m.scope} · version <code>{m.hash.slice(0, 10)}</code>
        </div>
      </div>
      <span className="spacer" />
      {children}
    </div>
  );
}

const bound = (m: number | string) => {
  const s = String(m);
  return /^10{6,}$/.test(s) ? `10^${s.length - 1}` : s;
};

function Parameters({ doc }: { doc: PropDoc }) {
  const ps = doc.meta.params;
  if (!ps.length) return null;
  return (
    <section>
      <h4>Parameters</h4>
      <table className="stats-table">
        <thead>
          <tr>
            <th>name</th><th>meaning</th><th>type</th><th>range</th><th>default</th>
          </tr>
        </thead>
        <tbody>
          {ps.map((q) => (
            <tr key={q.name}>
              <td><code>{q.name}</code></td>
              <td>{q.description || q.label}</td>
              <td>{q.prime ? "prime" : q.type === "int" ? "integer" : q.type}</td>
              <td>
                {q.choices
                  ? q.choices.join(", ")
                  : [q.min !== null && `≥ ${bound(q.min)}`, q.max !== null && `≤ ${bound(q.max)}`].filter(Boolean).join(", ") || "any"}
              </td>
              <td>
                {q.default}
                {q.setting && <span className="muted small"> (from Options)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="muted small">
        Default instance: <code>{doc.meta.ref}</code> ({doc.meta.label}). Each choice of parameters is cached separately.
      </div>
    </section>
  );
}

function Relationships({ doc, cls }: { doc: PropDoc; cls: string }) {
  const m = doc.meta;
  return (
    <section>
      <h4>Relationships</h4>
      <div className="muted small">uses</div>
      <div className="flags">
        {m.deps.length ? (
          m.deps.map((d) => (
            <button key={d} className="chip-btn" onClick={() => openPropDoc(cls, d, "view")}>
              {d}
            </button>
          ))
        ) : (
          <span className="muted small">nothing (computed directly from the value)</span>
        )}
      </div>
      {doc.meta.params.length > 0 && <GlobalInstances cls={cls} name={doc.meta.name} />}
      <div className="muted small" style={{ marginTop: 6 }}>
        used by
      </div>
      <div className="flags">
        {doc.used_by.length ? (
          doc.used_by.map((d) => (
            <button key={d} className="chip-btn" onClick={() => openPropDoc(cls, d, "view")}>
              {d}
            </button>
          ))
        ) : (
          <span className="muted small">no other property</span>
        )}
      </div>
    </section>
  );
}

/** Instances listed in every tab (added with "Apply all" in the inspector). */
function GlobalInstances({ cls, name }: { cls: string; name: string }) {
  const g = useApp((s) => s.meta?.instances?.[cls]?.[name]);
  return (
    <>
      <div className="muted small" style={{ marginTop: 6 }}>
        instances in every tab
      </div>
      <div className="flags">
        {g?.instances.length ? (
          g.instances.map((i) => (
            <code key={i.ref} className="chip">
              {i.ref}
            </code>
          ))
        ) : (
          <span className="muted small">{g?.error ?? "only the default"}</span>
        )}
      </div>
    </>
  );
}

function Definition({ doc }: { doc: PropDoc }) {
  return (
    <section>
      <h4>Definition {doc.meta.kind === "builtin" ? "(built-in code, read-only)" : "(formula)"}</h4>
      <div className="muted small">
        {doc.module && (
          <>
            defined in <code>{doc.module}</code>;{" "}
          </>
        )}
        changing the code changes the version, so cached values are recomputed automatically.
      </div>
      <pre className="code-block">{doc.code ?? "source not available"}</pre>
    </section>
  );
}

export function ViewMode({ doc, cls, onEdit }: { doc: PropDoc; cls: string; onEdit: () => void }) {
  const d = doc.doc;
  return (
    <>
      <Header doc={doc} cls={cls}>
        {doc.edited.length > 0 && <span className="edited-mark" title={`edited: ${doc.edited.join(", ")}`}>edited</span>}
        <button className="primary" onClick={onEdit}>
          ✎ Edit
        </button>
      </Header>
      <div className="propdoc-body read">
        <p className="lead">{d.summary}</p>
        {FIELDS.filter((f) => f.key !== "summary" && d[f.key]).map((f) => (
          <section key={f.key}>
            <h4>{f.label}</h4>
            <div className="prose">{d[f.key]}</div>
          </section>
        ))}
        {(d.extra ?? []).map((x, i) => (
          <section key={i}>
            <h4>{x.title || "Untitled section"}</h4>
            <div className="prose">{x.body}</div>
          </section>
        ))}
        {d.oeis && (
          <section>
            <h4>OEIS</h4>
            <a href={`https://oeis.org/${d.oeis}`} target="_blank" rel="noreferrer">
              {d.oeis} on oeis.org ↗
            </a>
          </section>
        )}
        <Parameters doc={doc} />
        <Relationships doc={doc} cls={cls} />
        <Definition doc={doc} />
      </div>
    </>
  );
}

export function EditMode({ doc, cls, name, onDone }: { doc: PropDoc; cls: string; name: string; onDone: () => void }) {
  const [draft, setDraft] = useState<DocFields>({ ...doc.doc, extra: doc.doc.extra ?? [] });
  const [status, setStatus] = useState<string | null>(null);
  const extra = draft.extra ?? [];
  const dirty = JSON.stringify(draft) !== JSON.stringify({ ...doc.doc, extra: doc.doc.extra ?? [] });
  const save = async () => {
    setStatus("saving…");
    try {
      const d = await saveDoc(cls, name, draft);
      setDraft({ ...d.doc, extra: d.doc.extra ?? [] });
      setStatus("saved");
    } catch (e: any) {
      setStatus(`error: ${e.message}`);
    }
  };
  const reset = async () => {
    if (!confirm("Discard your edits to this property's documentation and restore the built-in text?")) return;
    const d = await resetDoc(cls, name);
    setDraft({ ...d.doc, extra: d.doc.extra ?? [] });
    setStatus("restored defaults");
  };
  const setExtra = (xs: { title: string; body: string }[]) => {
    setDraft({ ...draft, extra: xs });
    setStatus(null);
  };

  return (
    <>
      <Header doc={doc} cls={cls}>
        {status && <span className="muted small">{status}</span>}
        {doc.edited.length > 0 && (
          <button className="link" title="discard your edits and restore the built-in text" onClick={reset}>
            restore defaults
          </button>
        )}
        <button onClick={onDone} title={dirty ? "unsaved changes will be kept in this tab until you leave it" : ""}>
          View page
        </button>
        <button className="primary" disabled={!dirty} onClick={save}>
          Save
        </button>
      </Header>
      <div className="propdoc-body">
        {FIELDS.map((f) => (
          <label key={f.key} className="doc-field">
            <span>
              {f.label}
              {doc.edited.includes(f.key) && (
                <span className="edited-mark" title="edited (differs from the built-in text)">
                  edited
                </span>
              )}
            </span>
            <textarea
              rows={f.rows}
              value={draft[f.key]}
              placeholder={f.hint}
              onChange={(e) => {
                setDraft({ ...draft, [f.key]: e.target.value });
                setStatus(null);
              }}
            />
          </label>
        ))}
        <section>
          <h4>Additional sections</h4>
          <div className="muted small">Add any notes you collect over time: history, examples, conjectures, links… They appear on the property page.</div>
          {extra.map((x, i) => (
            <div key={i} className="extra-section">
              <div className="row">
                <input
                  className="extra-title"
                  placeholder="Section title"
                  value={x.title}
                  onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))}
                />
                <button className="link" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>
                  remove
                </button>
              </div>
              <textarea rows={4} value={x.body} placeholder="Section text" onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, body: e.target.value } : y)))} />
            </div>
          ))}
          <button onClick={() => setExtra([...extra, { title: "", body: "" }])}>+ Add section</button>
        </section>
        <label className="doc-field">
          <span>
            OEIS reference
            {doc.edited.includes("oeis") && <span className="edited-mark">edited</span>}
          </span>
          <div className="row">
            <input value={draft.oeis} placeholder="e.g. A000010" onChange={(e) => setDraft({ ...draft, oeis: e.target.value.trim() })} />
            {draft.oeis && (
              <a href={`https://oeis.org/${draft.oeis}`} target="_blank" rel="noreferrer">
                open on oeis.org ↗
              </a>
            )}
          </div>
        </label>
        <Relationships doc={doc} cls={cls} />
        <Definition doc={doc} />
      </div>
    </>
  );
}

export function PropDocTab(props: IDockviewPanelProps<PropDocParams>) {
  const { cls, name } = props.params;
  const doc = usePropDoc(cls, name);
  const [mode, setMode] = useState<"view" | "edit">(props.params.mode ?? "view");
  useEffect(() => {
    if (props.params.mode) setMode(props.params.mode);
  }, [props.params.mode]);
  useEffect(() => {
    if (doc) props.api.setTitle(`ⓘ ${doc.meta.label}`);
  }, [doc?.meta.label]);
  const switchTo = (m: "view" | "edit") => {
    setMode(m);
    props.api.updateParameters({ ...props.params, mode: m });
  };

  if (!doc)
    return (
      <div className="panel empty">
        <span className="spinner" /> loading…
      </div>
    );
  return (
    <div className="panel propdoc">
      {mode === "view" ? (
        <ViewMode doc={doc} cls={cls} onEdit={() => switchTo("edit")} />
      ) : (
        <EditMode doc={doc} cls={cls} name={name} onDone={() => switchTo("view")} />
      )}
    </div>
  );
}
