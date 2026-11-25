// "Graph info" sub-tab: connection and graph-theory metadata for the tab's node graph.
// Hover a row to highlight the nodes behind it; click to pin the highlight.
import { useMemo } from "react";
import { useTab } from "../../panels/tabContext";
import { PropHover } from "../../components/PropLabel";
import { computeMetrics, type Metric } from "./metrics";
import { setHighlight, useGraphHighlight, useGraphSnapshot } from "./graphStore";

const CHIPS = 12;

export function GraphInfoPanel() {
  const { tabId } = useTab();
  const snap = useGraphSnapshot(tabId);
  const hl = useGraphHighlight(tabId);
  const sections = useMemo(() => (snap ? computeMetrics(snap) : []), [snap?.version]);

  if (!snap) {
    return (
      <div className="panel empty">
        Switch this tab's List view to <b>Node graph</b> to see information about its connections.
      </div>
    );
  }
  const asHighlight = (m: Metric) => ({ key: m.key, label: `${m.label}: ${m.value}`, nodes: m.nodes, edges: m.edges });
  const pinnedKey = hl.pinned?.key;

  return (
    <div className="panel graph-info">
      <div className="gi-head">
        <b>Graph info</b>
        <span className="muted small">
          {snap.items.length.toLocaleString()} nodes · {snap.edges.length.toLocaleString()} connections · hover a row to highlight it in
          the graph, click to pin
        </span>
        <span className="spacer" />
        {hl.pinned && (
          <button className="link" onClick={() => setHighlight(tabId, "pinned", null)}>
            clear highlight
          </button>
        )}
      </div>
      <div className="gi-body">
        {sections.map((sec) => (
          <section key={sec.title}>
            <h4>{sec.title}</h4>
            <table className="stats-table gi">
              <tbody>
                {sec.metrics.map((m) => {
                  const clickable = m.nodes.length > 0 || (m.edges?.length ?? 0) > 0;
                  return (
                    <PropHover
                      as="tr"
                      cls={snap.cls}
                      name={m.prop ?? null}
                      key={m.key}
                      className={`${clickable ? "clickable" : ""} ${pinnedKey === m.key ? "sel" : ""}`}
                      onMouseEnter={() => clickable && setHighlight(tabId, "hover", asHighlight(m))}
                      onMouseLeave={() => setHighlight(tabId, "hover", null)}
                      onClick={() => clickable && setHighlight(tabId, "pinned", pinnedKey === m.key ? null : asHighlight(m))}
                    >
                      <td>
                        {m.label}
                        {m.note && <div className="muted small">{m.note}</div>}
                      </td>
                      <td className="gi-value">{m.value}</td>
                      <td>
                        <div className="preview">
                          {m.nodes.slice(0, CHIPS).map((i) => (
                            <span key={i} className="chip">
                              {snap.labels[i]}
                            </span>
                          ))}
                          {m.nodes.length > CHIPS && <span className="muted small">+{(m.nodes.length - CHIPS).toLocaleString()}</span>}
                        </div>
                      </td>
                    </PropHover>
                  );
                })}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </div>
  );
}
