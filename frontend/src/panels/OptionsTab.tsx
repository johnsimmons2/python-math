// Options: every app-wide setting, grouped by section, plus layout history and watchdog tests.
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { loadSettings, saveSettings, useSettings, type SettingInfo } from "../api/settings";
import { pauseAutosave, WORKSPACE_ID } from "../workspace";

export type OptionsParams = { query?: string };

const showValue = (s: SettingInfo, v: any) =>
  typeof v === "number" ? `${v.toLocaleString(undefined, { maximumFractionDigits: 10 })}${s.unit ? ` ${s.unit}` : ""}` : String(v);

function Field({ s }: { s: SettingInfo }) {
  const [text, setText] = useState(String(s.value));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const modified = s.value !== s.default;
  useEffect(() => {
    setText(String(s.value));
    setError(null);
  }, [s.value]);

  const save = async (v: any) => {
    setBusy(true);
    try {
      await saveSettings({ [s.key]: v });
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const commit = () => {
    const t = text.trim();
    if (t === String(s.value)) return setError(null);
    if (!t && s.type !== "str") return setError("enter a number, or reset to the default");
    save(s.type === "float" && !isNaN(Number(t)) ? Number(t) : t);
  };
  const id = `opt-${s.key}`;
  return (
    <div className={`opt-row ${modified ? "modified" : ""}`}>
      <div className="opt-text">
        <label htmlFor={id}>
          {s.label}
          {s.restart && (
            <span className="opt-restart" title="Takes effect after the backend restarts">
              restart required
            </span>
          )}
        </label>
        <div className="muted small">{s.description}</div>
        {error && (
          <div className="err" role="alert">
            {error}
          </div>
        )}
      </div>
      <div className="opt-control">
        <div className="opt-input">
          {s.type === "bool" ? (
            <input id={id} type="checkbox" checked={s.value} disabled={busy} onChange={(e) => save(e.target.checked)} />
          ) : s.type === "enum" ? (
            <select id={id} value={s.value} disabled={busy} onChange={(e) => save(e.target.value)}>
              {(s.choices ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={id}
              inputMode={s.type === "str" ? "text" : "decimal"}
              value={text}
              aria-invalid={!!error}
              onChange={(e) => setText(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit();
                if (e.key === "Escape") {
                  setText(String(s.value));
                  setError(null);
                }
              }}
            />
          )}
          {s.unit && <span className="muted small">{s.unit}</span>}
        </div>
        <div className="muted small">
          default: {showValue(s, s.default)}
          {modified && (
            <button className="link" onClick={() => save(null)}>
              reset
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function LayoutHistory() {
  const [history, setHistory] = useState<{ hid: number; saved_at: number; titles: string[] }[] | null>(null);
  useEffect(() => {
    api
      .workspaceHistory(WORKSPACE_ID)
      .then((h) => setHistory(h.history))
      .catch(() => setHistory([]));
  }, []);
  return (
    <>
      <div className="muted small">Earlier arrangements of your tabs. Restoring one reloads the page.</div>
      <div className="history-list">
        {history?.length === 0 && <div className="muted small">No earlier layouts saved yet.</div>}
        {(history ?? []).slice(0, 12).map((h) => (
          <div key={h.hid} className="history-row" title={h.titles.join(" · ")}>
            <span>{new Date(h.saved_at * 1000).toLocaleString()}</span>
            <span className="muted small">{h.titles.length} tabs</span>
            <button
              className="link"
              onClick={async () => {
                pauseAutosave("restoring an earlier layout");
                await api.restoreWorkspace(WORKSPACE_ID, h.hid);
                location.reload();
              }}
            >
              restore
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function WatchdogTests() {
  const run = (kind: string, seconds?: number) =>
    api.debug(kind, seconds).then(() => window.dispatchEvent(new Event("numlab:open-jobs")));
  return (
    <>
      <div className="muted small">Check that stuck jobs are stopped and working ones are left alone. Opens the Jobs list.</div>
      <div className="row">
        <button onClick={() => run("hang")}>Run a hung job</button>
        <button onClick={() => run("busy", 45)}>Run a 45s job that reports progress</button>
      </div>
    </>
  );
}

const TOOLS = [
  { label: "Layout history", text: "restore earlier tabs workspace", el: LayoutHistory },
  { label: "Watchdog tests", text: "hung job busy timeout debug", el: WatchdogTests },
];

export function OptionsTab(props: IDockviewPanelProps<OptionsParams>) {
  const sections = useSettings((s) => s.sections);
  const [query, setQuery] = useState(props.params.query ?? "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadSettings().catch((e) => setError(e.message));
  }, []);
  // opened again from a "limit" message while already open
  useEffect(() => {
    const d = props.api.onDidParametersChange((p) => setQuery((p as OptionsParams).query ?? ""));
    return () => d.dispose();
  }, [props.api]);

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (text: string) => terms.every((t) => text.toLowerCase().includes(t));
  const shown = sections
    .map((sec) => ({ ...sec, settings: sec.settings.filter((s) => match(`${sec.label} ${s.label} ${s.key} ${s.description}`)) }))
    .filter((sec) => sec.settings.length);
  const tools = TOOLS.filter((t) => match(`${t.label} ${t.text}`));
  return (
    <div className="panel options">
      <div className="options-inner">
        <div className="options-head">
          <h2>Options</h2>
          <input type="search" aria-label="Search options" placeholder="search options…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {error && <div className="error-box">{error}</div>}
        {shown.map((sec) => (
          <section key={sec.name}>
            <h4>{sec.label}</h4>
            {sec.settings.map((s) => (
              <Field key={s.key} s={s} />
            ))}
          </section>
        ))}
        {tools.map((t) => (
          <section key={t.label}>
            <h4>{t.label}</h4>
            <t.el />
          </section>
        ))}
        {!shown.length && !tools.length && <div className="muted">No option matches “{query}”.</div>}
      </div>
    </div>
  );
}
