// An operator's wiki page: definition, shape rule, example, notes, Wikipedia links and related
// operators; "Edit" overrides any field (stored on the server, resettable to the built-in text).
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useState } from "react";
import { resetOpDoc, saveOpDoc, useOpDoc, type OpDoc, type OpDocFields } from "../api/opdocs";
import { openOpDoc } from "../workspace";

export type OpDocParams = { key: string; mode?: "view" | "edit" };

const FIELDS: { key: keyof OpDocFields; label: string; hint: string; rows: number; mono?: boolean }[] = [
  { key: "summary", label: "Summary", hint: "First line of the hover card. One sentence.", rows: 2 },
  { key: "definition", label: "Definition", hint: "The precise definition and its main properties.", rows: 8 },
  { key: "shape", label: "Shapes", hint: "Which input shapes are accepted and what shape the result has.", rows: 3 },
  { key: "example", label: "Example", hint: "Worked examples, one per line.", rows: 4, mono: true },
  { key: "notes", label: "Notes", hint: "Uses, caveats, related ideas.", rows: 4 },
  { key: "links", label: "Further reading", hint: "One link per line: Title | https://…", rows: 4, mono: true },
];

export function OpDocTab(props: IDockviewPanelProps<OpDocParams>) {
  const [mode, setMode] = useState(props.params.mode ?? "view");
  useEffect(() => setMode(props.params.mode ?? "view"), [props.params.mode, props.params.key]);
  const doc = useOpDoc(props.params.key);
  useEffect(() => {
    if (doc) props.api.setTitle(`ⓘ ${doc.label}`);
  }, [doc?.label]);
  if (!doc) return <div className="panel propdoc"><div className="empty muted">loading…</div></div>;
  return (
    <div className="panel propdoc">
      {mode === "view" ? <OpDocView doc={doc} onEdit={() => setMode("edit")} /> : <OpDocEdit key={doc.key} doc={doc} onDone={() => setMode("view")} />}
    </div>
  );
}

function Head({ doc, children }: { doc: OpDoc; children: React.ReactNode }) {
  return (
    <div className="propdoc-head">
      <span className="op-sym big">{doc.symbol}</span>
      <div>
        <h2>{doc.label}</h2>
        <div className="muted small">
          matrix-lab operator · {doc.group} · <code>{doc.key}</code>
          {doc.edited.length > 0 && <span className="edited-mark">edited</span>}
        </div>
      </div>
      <span className="spacer" />
      {children}
    </div>
  );
}

export function OpDocView({ doc, onEdit }: { doc: OpDoc; onEdit: () => void }) {
  const d = doc.doc;
  return (
    <>
      <Head doc={doc}>
        <button onClick={onEdit}>✎ Edit</button>
      </Head>
      <div className="propdoc-body read">
        <p className="lead">{d.summary}</p>
        <section>
          <h4>Definition</h4>
          <div className="prose">{d.definition}</div>
        </section>
        <section>
          <h4>Shapes</h4>
          <div className="prose">{d.shape}</div>
        </section>
        {d.example && (
          <section>
            <h4>Example</h4>
            <pre className="op-example">{d.example}</pre>
          </section>
        )}
        {d.notes && (
          <section>
            <h4>Notes</h4>
            <div className="prose">{d.notes}</div>
          </section>
        )}
        {doc.links.length > 0 && (
          <section>
            <h4>Further reading</h4>
            <ul className="op-links">
              {doc.links.map(([t, u]) => (
                <li key={u}>
                  <a href={u} target="_blank" rel="noreferrer">
                    {t}
                  </a>{" "}
                  <span className="muted small">{u.replace(/^https?:\/\//, "")}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {doc.related.length > 0 && (
          <section>
            <h4>Related operators</h4>
            <div className="flags">
              {doc.related.map((k) => (
                <RelatedChip key={k} opKey={k} />
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

function RelatedChip({ opKey }: { opKey: string }) {
  const d = useOpDoc(opKey);
  return (
    <button className="chip-btn" onClick={() => openOpDoc(opKey, "view")}>
      {d ? `${d.symbol} ${d.label}` : opKey}
    </button>
  );
}

export function OpDocEdit({ doc, onDone }: { doc: OpDoc; onDone: () => void }) {
  const [draft, setDraft] = useState<OpDocFields>(doc.doc);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await saveOpDoc(doc.key, draft);
      onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Head doc={doc}>
        <button className="primary" disabled={busy} onClick={save}>
          Save
        </button>
        <button disabled={busy} onClick={onDone}>
          Cancel
        </button>
        {doc.edited.length > 0 && (
          <button
            disabled={busy}
            title="Discard every edit and restore the built-in text"
            onClick={async () => {
              await resetOpDoc(doc.key);
              onDone();
            }}
          >
            Reset to built-in
          </button>
        )}
      </Head>
      <div className="propdoc-body">
        {err && <div className="error-box">{err}</div>}
        {FIELDS.map((f) => (
          <label key={f.key} className="doc-field">
            <span>
              <b>{f.label}</b> <span className="muted small">{f.hint}</span>
              {draft[f.key] !== doc.defaults[f.key] && (
                <button className="link small" onClick={(e) => (e.preventDefault(), setDraft({ ...draft, [f.key]: doc.defaults[f.key] }))}>
                  restore built-in
                </button>
              )}
            </span>
            <textarea
              rows={f.rows}
              className={f.mono ? "mono" : ""}
              value={draft[f.key]}
              spellCheck={!f.mono}
              onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
            />
          </label>
        ))}
      </div>
    </>
  );
}
