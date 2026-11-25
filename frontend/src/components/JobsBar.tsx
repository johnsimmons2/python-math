import { useEffect, useMemo, useState } from "react";
import { api, type Health, type JobInfo } from "../api/client";
import { useApp } from "../api/live";
import { onAutosavePaused, pauseAutosave, WORKSPACE_ID } from "../workspace";

function elapsed(j: JobInfo) {
  const end = j.finished ?? Date.now() / 1000;
  const start = j.started ?? j.created;
  return `${Math.max(0, end - start).toFixed(1)}s`;
}

export function JobsBar() {
  const jobs = useApp((s) => s.jobs);
  const connected = useApp((s) => s.connected);
  const [health, setHealth] = useState<Health | null>(null);
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<Record<string, any> | null>(null);
  const [, tick] = useState(0);
  const [history, setHistory] = useState<{ hid: number; saved_at: number; titles: string[] }[]>([]);
  const [paused, setPaused] = useState<string | null>(null);
  useEffect(() => {
    const off = onAutosavePaused(setPaused);
    return () => {
      off();
    };
  }, []);

  useEffect(() => {
    const load = () => api.health().then(setHealth).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    const t2 = setInterval(() => tick((x) => x + 1), 500);
    return () => {
      clearInterval(t);
      clearInterval(t2);
    };
  }, []);

  const list = useMemo(() => Object.values(jobs).sort((a, b) => b.created - a.created), [jobs]);
  const active = list.filter((j) => j.state === "running" || j.state === "queued");
  const failed = list.filter((j) => j.state === "failed" && j.finished && Date.now() / 1000 - j.finished < 30);

  const openSettings = async () => {
    setSettingsOpen(!settingsOpen);
    if (!settingsOpen) {
      setSettings((await api.settings()).settings);
      setHistory((await api.workspaceHistory(WORKSPACE_ID)).history);
    }
  };
  const saveSetting = async (k: string, v: any) => setSettings((await api.putSettings({ [k]: v })).settings);

  const pools = health?.pools ?? {};
  return (
    <>
      {open && (
        <div className="jobs-drawer">
          <div className="drawer-head">
            <b>Jobs</b>
            <span className="muted small">
              {" "}
              · a job is stopped if it reports no progress for {settings?.inactivity_timeout ?? 30}s
            </span>
            <span className="spacer" />
            <button className="link" onClick={() => setOpen(false)}>
              close
            </button>
          </div>
          <div className="job-list">
            {list.slice(0, 150).map((j) => (
              <div key={j.id} className={`job ${j.state}`}>
                <span className={`state-dot ${j.state}`} />
                <span className="job-label" title={j.task}>
                  {j.label}
                </span>
                <span className="muted small">{j.pool}</span>
                {j.state === "running" && j.total > 0 && (
                  <span className="bar">
                    <span style={{ width: `${Math.min(100, (100 * j.done) / j.total)}%` }} />
                  </span>
                )}
                <span className="muted small">{elapsed(j)}</span>
                {j.error && <span className="job-error">{j.error}</span>}
                {(j.state === "running" || j.state === "queued") && (
                  <button className="link" onClick={() => api.cancelJob(j.id)}>
                    cancel
                  </button>
                )}
              </div>
            ))}
            {!list.length && <div className="muted">No jobs yet.</div>}
          </div>
        </div>
      )}
      {settingsOpen && settings && (
        <div className="settings-pop">
          <b>Engine settings</b>
          <label>
            Inactivity timeout (s)
            <input
              type="number"
              defaultValue={settings.inactivity_timeout}
              onBlur={(e) => saveSetting("inactivity_timeout", +e.target.value)}
            />
          </label>
          <label>
            Max runtime per job (s, 0 = none)
            <input type="number" defaultValue={settings.max_runtime} onBlur={(e) => saveSetting("max_runtime", +e.target.value)} />
          </label>
          <label>
            Worker memory cap (MB)
            <input
              type="number"
              defaultValue={settings.max_worker_memory_mb}
              onBlur={(e) => saveSetting("max_worker_memory_mb", +e.target.value)}
            />
          </label>
          <div className="muted small">
            Workers: {settings.interactive_workers} interactive + {settings.batch_workers} batch (change requires restart)
          </div>
          <b>Layout history</b>
          <div className="history-list">
            {history.length === 0 && <div className="muted small">No earlier layouts saved yet.</div>}
            {history.slice(0, 12).map((h) => (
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
          <b>Watchdog tests</b>
          <div className="row">
            <button onClick={() => api.debug("hang").then(() => setOpen(true))}>Run a hung job</button>
            <button onClick={() => api.debug("busy", 45).then(() => setOpen(true))}>Run a 45s job that reports progress</button>
          </div>
        </div>
      )}
      <div className="statusbar">
        <span className={`conn ${connected ? "on" : "off"}`} title={connected ? "connected" : "reconnecting…"} />
        {health && (
          <>
            <span>CPU {health.cpu_count}</span>
            {Object.entries(pools).map(([name, p]) => (
              <span key={name} title={`${p.restarts} restarts, ${p.queued} queued`}>
                {name} {p.busy}/{p.workers}
                {p.ready < p.workers && <span className="muted"> (starting {p.workers - p.ready})</span>}
              </span>
            ))}
            <span title={health.gpu?.error}>
              GPU {health.gpu === null ? "…" : health.gpu.available ? `${health.gpu.name} (${health.gpu.memory_gb} GB)` : "unavailable"}
            </span>
            <span>{health.cached_values.toLocaleString()} cached values</span>
          </>
        )}
        <span className="spacer" />
        {paused && (
          <span className="warn" title={paused}>
            autosave paused (reload to resume)
          </span>
        )}
        {failed.length > 0 && <span className="warn">{failed.length} failed</span>}
        <button className={`jobs-btn ${active.length ? "busy" : ""}`} onClick={() => setOpen(!open)}>
          {active.length ? (
            <>
              <span className="spinner" /> {active.length} running
            </>
          ) : (
            "Jobs"
          )}
        </button>
        <button className="icon" onClick={openSettings} title="Engine settings">
          ⚙
        </button>
      </div>
    </>
  );
}
