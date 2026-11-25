// "OEIS" sub-tab of a collection tab: offline lookup of known sequences that fit the tab's items.
// Nothing is sent to OEIS search; matching runs against a local copy of OEIS's data lines.
import { useEffect, useState } from "react";
import { api, type OeisMatch, type OeisResult, type OeisStatus } from "../api/client";
import { useApp } from "../api/live";
import { shortText, toBigInt, type Wire } from "../api/wire";
import { wireKey } from "../views/rules";
import { openCollection, openCompareSpecs } from "../workspace";
import { useTab } from "./tabContext";

const KIND: Record<OeisResult["kind"], { label: string; cls: string; title: string }> = {
  aligned: { label: "matches", cls: "k-match", title: "every overlapping term agrees, in order" },
  "same-values": { label: "same values", cls: "k-match", title: "exactly the same values within the range OEIS stores" },
  subset: { label: "contains your set", cls: "k-rel", title: "all your values in the stored range belong to this sequence" },
  superset: { label: "inside your set", cls: "k-rel", title: "all of this sequence's stored values in range are in your set" },
  partial: { label: "starts the same", cls: "k-part", title: "agrees for a while, then differs" },
};

const n = (x: number) => x.toLocaleString();

function explain(r: OeisResult): string {
  const a = r.alignment, v = r.value_range;
  const via = r.variant !== "as given" ? ` (${r.variant})` : "";
  switch (r.kind) {
    case "aligned":
      return `All ${n(a.agree)} overlapping terms agree${via}: your item #${n(a.start)} lines up with OEIS term #${n(a.t_start)}.`;
    case "same-values":
      return `The same ${n(v!.both)} values up to ${shortText(v!.hi, 14)}${via}.`;
    case "subset":
      return `All ${n(v!.both)} of your values up to ${shortText(v!.hi, 14)} are in this sequence; it has ${n(v!.only_oeis)} more there${via}.`;
    case "superset":
      return `All ${n(v!.both)} of its stored values up to ${shortText(v!.hi, 14)} are in your set; you have ${n(v!.only_yours)} more there${via}.`;
    case "partial": {
      const b = a.first_bad;
      return `The first ${n(a.run)} terms agree${via}${b ? `, then your item #${n(b.index)} is ${shortText(b.yours, 14)} where OEIS has ${shortText(b.oeis, 14)}` : ""}.`;
    }
  }
}

function coverage(r: OeisResult): string {
  const c = r.coverage;
  const upto = c.checked_upto_value !== null && c.checked_upto_value !== undefined ? ` (up to ${shortText(c.checked_upto_value, 14)})` : "";
  if (!c.unchecked) return `All ${n(c.total_items)} of your items were compared${upto}.`;
  return `Compared ${n(c.total_items - c.unchecked)} of your ${n(c.total_items)} items${upto}; the other ${n(c.unchecked)} lie beyond the ${n(r.stored_terms)} terms OEIS stores offline and are unverified.`;
}

function Terms({ r }: { r: OeisResult }) {
  const a = r.alignment;
  const missing = new Set((r.value_range?.examples_only_oeis ?? []).map(wireKey));
  return (
    <div className="preview oeis-terms">
      {r.preview.map((t, i) => {
        let cls = "";
        if (r.kind === "aligned" || r.kind === "partial") {
          if (i >= a.t_start && i < a.t_start + a.run) cls = "agree";
          else if (a.first_bad && i === a.first_bad.oeis_index) cls = "differ";
        } else if (r.value_range) {
          // only terms inside the compared value range are judged
          const v = toBigInt(t), lo = toBigInt(r.value_range.lo), hi = toBigInt(r.value_range.hi);
          const inRange = v !== null && lo !== null && hi !== null && v >= lo && v <= hi;
          cls = !inRange ? "" : missing.has(wireKey(t)) ? "differ" : "agree";
        }
        return (
          <span key={i} className={`chip ${cls}`}>
            {shortText(t as Wire, 12)}
          </span>
        );
      })}
      {r.stored_terms > r.preview.length && <span className="muted small">… {n(r.stored_terms - r.preview.length)} more stored</span>}
    </div>
  );
}

function Install({ status, onStarted }: { status: OeisStatus; onStarted: () => void }) {
  const jobs = useApp((s) => s.jobs);
  const job = status.job ? (jobs[status.job.id] ?? status.job) : null;
  const [busy, setBusy] = useState(false);
  const haveFiles = Object.values(status.files).every((x) => x);
  return (
    <div className="oeis-install">
      <h3>Offline OEIS lookup</h3>
      <p>
        This finds sequences in the <b>On-Line Encyclopedia of Integer Sequences</b> that fit this tab, <b>entirely offline</b>. The app never calls
        the OEIS search service.
      </p>
      <p>It needs a one-time download of two files that OEIS publishes for this purpose:</p>
      <ul>
        <li>
          <code>{status.sources["stripped.gz"]}</code>: the stored terms of every sequence (about 60 MB unpacked)
        </li>
        <li>
          <code>{status.sources["names.gz"]}</code>: the name of every sequence (about 30 MB unpacked)
        </li>
      </ul>
      <p className="muted small">
        They are saved under <code>data/oeis/</code>, where a local index is then built (a few hundred MB on disk; takes a minute or two). The data is © The OEIS
        Foundation, licensed CC BY-SA 4.0; results link back to oeis.org.
      </p>
      {status.last_error && <div className="error-box">Last attempt failed: {status.last_error}</div>}
      {job ? (
        <div className="muted">
          <span className="spinner" /> {job.message ?? job.label}
          {job.total ? ` · ${Math.round((100 * job.done) / job.total)}%` : ""}
        </div>
      ) : (
        <div className="row">
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await api.oeisInstall(false);
              onStarted();
              setBusy(false);
            }}
          >
            Download from oeis.org and build index
          </button>
          {haveFiles && (
            <button
              onClick={async () => {
                await api.oeisInstall(true);
                onStarted();
              }}
            >
              Rebuild index from downloaded files
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function OeisPanel() {
  const { tabId, params } = useTab();
  const [status, setStatus] = useState<OeisStatus | null>(null);
  const [res, setRes] = useState<OeisMatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [poll, setPoll] = useState(0);

  useEffect(() => {
    let stop = false;
    api.oeisStatus().then((s) => {
      if (stop) return;
      setStatus(s);
      if (s.job) setTimeout(() => setPoll((x) => x + 1), 2000);
    });
    return () => {
      stop = true;
    };
  }, [poll]);

  const specKey = JSON.stringify(params.spec);
  const run = () => {
    setLoading(true);
    setError(null);
    api
      .oeisMatch(params.spec, tabId)
      .then(setRes)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    if (status?.installed) run();
  }, [status?.installed, status?.index?.version, specKey]);

  if (!status) return <div className="panel empty"><span className="spinner" /> checking local OEIS copy…</div>;
  return (
    <div className="panel oeis-panel">
      <div className="gi-head">
        <b>OEIS</b>
        {status.installed && (
          <span className="muted small">
            local copy: {n(status.index!.sequences)} sequences · built {new Date(status.index!.built_at * 1000).toLocaleDateString()} · offline
          </span>
        )}
        <span className="spacer" />
        {status.installed && (
          <button className="link" onClick={run} disabled={loading}>
            re-run
          </button>
        )}
      </div>
      <div className="gi-body">
        {!status.installed ? (
          <Install status={status} onStarted={() => setPoll((x) => x + 1)} />
        ) : (
          <>
            {loading && <div className="muted"><span className="spinner" /> matching against the local index…</div>}
            {error && <div className="error-box">{error}</div>}
            {res && (
              <>
                <p className="muted small">
                  Compared the first {n(res.query_terms)} of this tab's {n(res.total_items)} items against {n(res.sequences)} sequences. OEIS stores
                  only the first terms of each sequence, so anything beyond them can't be checked offline; each result says how much was compared.
                  {res.cached && " (cached result)"}
                </p>
                {!res.results.length && <div className="empty">No stored OEIS sequence fits these terms.</div>}
                {res.results.map((r) => (
                  <div key={r.anum + r.variant} className="oeis-result">
                    <div className="row oeis-head">
                      <a href={`https://oeis.org/${r.anum}`} target="_blank" rel="noreferrer" className="anum">
                        {r.anum} ↗
                      </a>
                      <span className={`kind ${KIND[r.kind].cls}`} title={KIND[r.kind].title}>
                        {KIND[r.kind].label}
                      </span>
                      <span className="oeis-name">{r.name}</span>
                    </div>
                    <div>{explain(r)}</div>
                    <div className="muted small">{coverage(r)}</div>
                    <Terms r={r} />
                    <div className="row">
                      <button className="link" onClick={() => openCollection({ kind: "oeis", anum: r.anum }, `${r.anum} · ${r.name}`)}>
                        open as tab
                      </button>
                      <button
                        className="link"
                        onClick={() => openCompareSpecs({ title: params.title, spec: params.spec }, { title: r.anum, spec: { kind: "oeis", anum: r.anum } })}
                      >
                        compare with this tab
                      </button>
                    </div>
                  </div>
                ))}
                <p className="muted small">Data: The On-Line Encyclopedia of Integer Sequences, oeis.org (CC BY-SA 4.0).</p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
