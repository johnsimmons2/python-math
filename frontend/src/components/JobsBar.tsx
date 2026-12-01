import { useEffect, useMemo, useState } from "react";
import { api, type Health, type JobInfo } from "../api/client";
import { useApp } from "../api/live";
import { useSetting } from "../api/settings";
import { onAutosavePaused, openOptions } from "../workspace";

function elapsed(j: JobInfo) {
  const end = j.finished ?? Date.now() / 1000;
  const start = j.started ?? j.created;
  return `${Math.max(0, end - start).toFixed(1)}s`;
}

export function JobsBar() {
  const jobs = useApp((s) => s.jobs);
  const timeout = useSetting("engine.inactivity_timeout", 30);
  const connected = useApp((s) => s.connected);
  const [health, setHealth] = useState<Health | null>(null);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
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

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("numlab:open-jobs", show);
    return () => window.removeEventListener("numlab:open-jobs", show);
  }, []);

  const pools = health?.pools ?? {};
  return (
    <>
      {open && (
        <div className="jobs-drawer">
          <div className="drawer-head">
            <b>Jobs</b>
            <span className="muted small">
              {" "}
              · a job is stopped if it reports no progress for {timeout}s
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
        <button className="icon" onClick={() => openOptions()} title="Options" aria-label="Options">
          ⚙
        </button>
      </div>
    </>
  );
}
