// Connection rules for the node-graph view, and pairwise edge computation.
import type { ParamMeta } from "../../api/client";
import { compile, FormulaError, type Compiled, type Env, type Obj } from "../../formula/expr";

export type Direction = "directed" | "bidirectional" | "undirected";

export type EdgeRule = {
  id: string;
  enabled: boolean;
  name: string;
  formula: string; // in A and B; an edge A→B exists when it is true
  direction: Direction;
  color: string;
  perNode: number; // 0 = all matches; k = keep the k matches closest in value order
};

export type Edge = { a: number; b: number; rule: number; dir: Direction }; // node indices

export const EDGE_COLORS = ["#5cc8d6", "#f0b85a", "#d6409f", "#46a758", "#8e4ec6", "#e5484d", "#3e63dd", "#f76b15"];

export const EDGE_TEMPLATES: Omit<EdgeRule, "id" | "enabled" | "color">[] = [
  { name: "Divides", formula: "A != B and B mod A == 0", direction: "directed", perNode: 0 },
  { name: "Differ by 2", formula: "B - A == 2", direction: "undirected", perNode: 0 },
  { name: "Next in list", formula: "B.index == A.index + 1", direction: "directed", perNode: 0 },
  { name: "Collatz step", formula: "B == if A mod 2 == 0 then A // 2 else 3 * A + 1", direction: "directed", perNode: 0 },
  { name: "Digit sum step", formula: "B == A.digit_sum and A != B", direction: "directed", perNode: 0 },
  { name: "Share a factor", formula: "A < B and gcd(A, B) > 1", direction: "undirected", perNode: 2 },
  { name: "Same digital root", formula: "A.digital_root == B.digital_root", direction: "undirected", perNode: 2 },
  { name: "Next prime", formula: "A.next_prime == B", direction: "directed", perNode: 0 },
  { name: "Totient maps to", formula: "A.euler_phi == B", direction: "directed", perNode: 0 },
  { name: "Aliquot sum maps to", formula: "A.aliquot_sum == B", direction: "directed", perNode: 0 },
  { name: "Custom formula", formula: "", direction: "directed", perNode: 0 },
];

export const MAX_EDGES_PER_RULE = 5000;

export function compileRule(r: EdgeRule, knownProps: Set<string>, params?: Map<string, ParamMeta[]>): Compiled | FormulaError {
  try {
    return compile(r.formula, { vars: ["A", "B"], knownProps, params });
  } catch (e) {
    return e instanceof FormulaError ? e : new FormulaError(String(e), 0);
  }
}

export type EdgeResult = { edges: Edge[]; counts: number[]; truncated: boolean[] };

/**
 * Evaluate every enabled rule over all ordered pairs of nodes. Runs in time-sliced chunks so the
 * UI stays responsive; `cancelled()` aborts a stale run. Nodes are in value order (index = rank).
 */
export async function computeEdges(
  nodes: Obj[],
  rules: { rule: EdgeRule; compiled: Compiled }[],
  onProgress: (fraction: number) => void,
  cancelled: () => boolean,
): Promise<EdgeResult | null> {
  const n = nodes.length;
  const edges: Edge[] = [];
  const counts = rules.map(() => 0);
  const truncated = rules.map(() => false);
  const env: Env = { A: nodes[0], B: nodes[0] };
  const total = Math.max(1, rules.length * n);
  let done = 0;
  let sliceStart = performance.now();

  for (let ri = 0; ri < rules.length; ri++) {
    const { rule, compiled } = rules[ri];
    const f = compiled.fn;
    const symmetric = rule.direction !== "directed";
    for (let i = 0; i < n; i++) {
      env.A = nodes[i];
      let matches: number[] = [];
      for (let j = symmetric ? i + 1 : 0; j < n; j++) {
        if (j === i) continue;
        env.A = nodes[i];
        env.B = nodes[j];
        let hit = f(env) === true;
        if (!hit && symmetric) {
          env.A = nodes[j];
          env.B = nodes[i];
          hit = f(env) === true;
        }
        if (hit) matches.push(j);
      }
      if (rule.perNode > 0 && matches.length > rule.perNode) {
        matches = matches.sort((x, y) => Math.abs(x - i) - Math.abs(y - i)).slice(0, rule.perNode);
      }
      for (const j of matches) {
        if (counts[ri] >= MAX_EDGES_PER_RULE) {
          truncated[ri] = true;
          break;
        }
        edges.push({ a: i, b: j, rule: ri, dir: rule.direction });
        counts[ri]++;
      }
      done++;
      if (performance.now() - sliceStart > 30) {
        onProgress(done / total);
        await new Promise((r) => setTimeout(r, 0));
        if (cancelled()) return null;
        sliceStart = performance.now();
      }
    }
  }
  return { edges, counts, truncated };
}
