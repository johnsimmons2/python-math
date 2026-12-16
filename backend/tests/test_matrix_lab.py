"""The matrix lab's TypeScript tensor engine, checked against sympy.

Random exact (rational and complex) matrices go through every operator; results must equal
sympy's. Shape rules are checked separately: a wire the operator cannot take must be refused
with a message, and an acceptable one must predict the shape that evaluation produces."""

import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest
import sympy as sp

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
SRC = (FRONTEND / "src/matrix").as_posix()

JS = """
import * as T from %(tensor)s;
import * as N from %(num)s;
import { OP_BY_KEY } from %(ops)s;
import * as X from %(mexpr)s;
import { readFileSync } from "node:fs";
const cases = JSON.parse(readFileSync(process.argv[2], "utf-8"));
const enc = (t) => ({ shape: t.shape, data: t.data.map((c) => [c.re.n, c.re.d, c.im.n, c.im.d].map(String)) });
const out = cases.map((c) => {
  try {
    if (c.kind === "op") {
      const def = OP_BY_KEY.get(c.op);
      const ins = c.ins.map((s) => T.fromNested(s));
      const shape = def.shape(ins.map((t) => t.shape), c.params ?? {});
      const t = def.run(ins, c.params ?? {});
      return { ...enc(t), predicted: shape };
    }
    if (c.kind === "shape") {
      const def = OP_BY_KEY.get(c.op);
      return { predicted: def.shape(c.shapes, c.params ?? {}) };
    }
    if (c.kind === "expr") {
      const env = Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, T.fromNested(v)]));
      const t = X.evaluate(X.parse(c.text), (n) => {
        if (!(n in env)) throw new X.ExprError("no object " + n);
        return env[n];
      });
      return enc(t);
    }
    if (c.kind === "parse") {
      const v = N.parseC(c.text);
      return v ? { value: [v.re.n, v.re.d, v.im.n, v.im.d].map(String), text: N.fmtC(v) } : { value: null };
    }
  } catch (e) {
    return { error: e.message, type: e.constructor.name };
  }
});
console.log(JSON.stringify(out));
"""


def run_ts(tmp_path, cases):
    node, esbuild = shutil.which("node"), FRONTEND / "node_modules" / "esbuild" / "bin" / "esbuild"
    if not node or not esbuild.exists():
        pytest.skip("node or the frontend's esbuild is not installed")
    src, out, data = tmp_path / "m.mjs", tmp_path / "m.out.mjs", tmp_path / "cases.json"
    src.write_text(JS % {m: json.dumps(f"{SRC}/{m}.ts") for m in ("tensor", "num", "ops", "mexpr")}, encoding="utf-8")
    data.write_text(json.dumps(cases), encoding="utf-8")
    subprocess.run([node, str(esbuild), str(src), "--bundle", "--platform=node", "--format=esm", "--log-level=error", f"--outfile={out}"], check=True)
    r = subprocess.run([node, str(out), str(data)], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(r.stdout)


# ------------------------------------------------------------------ helpers

def ent(x) -> str:
    """sympy number -> the lab's entry syntax (e.g. 3/4, -1/2+2/3i)."""
    x = sp.expand(sp.sympify(x))
    re, im = sp.re(x), sp.im(x)
    if im == 0:
        return str(re)
    s = "" if re == 0 else str(re)
    sign = "-" if im < 0 else ("+" if s else "")
    return f"{s}{sign}{abs(im)}i"


def nested(m) -> str:
    if isinstance(m, sp.MatrixBase):
        return "[" + ", ".join("[" + ", ".join(ent(m[i, j]) for j in range(m.cols)) + "]" for i in range(m.rows)) + "]"
    return ent(m)


def dec(r):
    """TS result -> (shape, flat list of sympy numbers)."""
    assert "error" not in r, r
    vals = [sp.Rational(int(a), int(b)) + sp.I * sp.Rational(int(c), int(d)) for a, b, c, d in r["data"]]
    return r["shape"], vals


def flat(m):
    if isinstance(m, sp.MatrixBase):
        return [sp.expand(m[i, j]) for i in range(m.rows) for j in range(m.cols)], [m.rows, m.cols]
    return [sp.expand(sp.sympify(m))], []


def rand_q(rng, complex_=False):
    q = sp.Rational(rng.randint(-9, 9), rng.choice([1, 1, 1, 2, 3, 5]))
    if complex_ and rng.random() < 0.5:
        q += sp.I * sp.Rational(rng.randint(-5, 5), rng.choice([1, 2]))
    return q


def rand_m(rng, m, n, complex_=False):
    return sp.Matrix(m, n, lambda i, j: rand_q(rng, complex_))


# ------------------------------------------------------------------ values against sympy

def test_operators_match_sympy(tmp_path):
    rng = random.Random(20261216)
    cases, expect = [], []

    def add(op, ins, want, params=None):
        cases.append({"kind": "op", "op": op, "ins": [nested(x) for x in ins], "params": params or {}})
        expect.append(want)

    for trial in range(30):
        cx = trial % 3 == 0
        n = rng.randint(1, 5)
        m, k, p = rng.randint(1, 4), rng.randint(1, 4), rng.randint(1, 4)
        A, B = rand_m(rng, m, k, cx), rand_m(rng, k, p, cx)
        S = rand_m(rng, n, n, cx)
        S2 = rand_m(rng, n, n, cx)
        C = rand_m(rng, m, k, cx)
        add("mul", [A, B], A * B)
        add("add", [A, C], A + C)
        add("sub", [A, C], A - C)
        add("hadamard", [A, C], A.multiply_elementwise(C))
        add("kron", [A, B], sp.kronecker_product(A, B))
        add("transpose", [A], A.T)
        add("dagger", [A], A.H)
        add("conj", [A], A.conjugate())
        add("neg", [A], -A)
        add("det", [S], S.det())
        add("trace", [S], S.trace())
        add("rank", [A], A.rank())
        add("rref", [A], A.rref()[0])
        add("comm", [S, S2], S * S2 - S2 * S)
        add("acomm", [S, S2], S * S2 + S2 * S)
        add("dsum", [A, S], sp.diag(A, S))
        add("power", [S], S**3, {"k": "3"})
        add("power", [S], S**0, {"k": "0"})
        if S.det() != 0:
            add("inverse", [S], S.inv())
            add("power", [S], S**-2, {"k": "-2"})
        r = rng.randint(-9, 9)
        add("mul", [sp.Integer(r), A], r * A)
        add("mul", [A, sp.Rational(1, 3)], A / 3)

    got = run_ts(tmp_path, cases)
    for c, want, g in zip(cases, expect, got):
        shape, vals = dec(g)
        wvals, wshape = flat(want)
        assert shape == wshape, (c, g)
        assert g["predicted"] == shape, ("shape rule disagrees with evaluation", c, g)
        assert [sp.simplify(a - b) for a, b in zip(vals, wvals)] == [0] * len(vals), (c["op"], c["ins"], vals, wvals)


def test_singular_inverse_is_refused(tmp_path):
    [r] = run_ts(tmp_path, [{"kind": "op", "op": "inverse", "ins": ["[[1, 2], [2, 4]]"]}])
    assert r["type"] == "MathError" and "singular" in r["error"]


def test_tensor_operations(tmp_path):
    eps = "[[[0,0,0],[0,0,1],[0,-1,0]],[[0,0,-1],[0,0,0],[1,0,0]],[[0,1,0],[-1,0,0],[0,0,0]]]"
    cases = [
        # ε_ijk ε_ijk = 6, via outer product then three contractions
        {"kind": "expr", "text": "contract(contract(contract(outer(E, E), 0, 3), 0, 2), 0, 1)", "env": {"E": eps}},
        {"kind": "op", "op": "outer", "ins": ["[1, 2]", "[[1, 0, 1], [0, 1, 0]]"]},
        {"kind": "op", "op": "permute", "ins": ["[[[1,2],[3,4]],[[5,6],[7,8]]]"], "params": {"axes": "2 0 1"}},
        {"kind": "op", "op": "reshape", "ins": ["[[1,2,3],[4,5,6]]"], "params": {"shape": "3 2"}},
        {"kind": "op", "op": "contract", "ins": ["[[[1,2],[3,4]],[[5,6],[7,8]]]"], "params": {"i": "0", "j": "2"}},
        {"kind": "op", "op": "mul", "ins": ["[[[1,2],[3,4]],[[5,6],[7,8]]]", "[1, -1]"]},  # 2×2×2 · 2 -> 2×2
        {"kind": "op", "op": "transpose", "ins": ["[[[1,2],[3,4]],[[5,6],[7,8]]]"]},
    ]
    g = run_ts(tmp_path, cases)
    assert dec(g[0]) == ([], [6])
    assert dec(g[1]) == ([2, 2, 3], [1, 0, 1, 0, 1, 0, 2, 0, 2, 0, 2, 0])
    # permute (2,0,1): out[a,b,c] = in[b,c,a]
    arr = [[[1, 2], [3, 4]], [[5, 6], [7, 8]]]
    assert dec(g[2])[1] == [arr[b][c][a] for a in range(2) for b in range(2) for c in range(2)]
    assert dec(g[3]) == ([3, 2], [1, 2, 3, 4, 5, 6])
    assert dec(g[4]) == ([2], [arr[0][0][0] + arr[1][0][1], arr[0][1][0] + arr[1][1][1]])
    assert dec(g[5]) == ([2, 2], [-1, -1, -1, -1])
    assert dec(g[6])[1] == [arr[c][b][a] for a in range(2) for b in range(2) for c in range(2)]


def test_pauli_algebra_in_equations(tmp_path):
    env = {"X": "[[0,1],[1,0]]", "Y": "[[0,-i],[i,0]]", "Z": "[[1,0],[0,-1]]"}
    cases = [
        {"kind": "expr", "text": t, "env": env}
        for t in ("X*Y - i*Z", "comm(X, Y) - 2i Z", "acomm(X, Y)", "X^2 - I(2)", "Y^H - Y", "Y' + Y", "det(Y)", "kron(X, Z)", "X ⊗ Z - kron(X, Z)", "tr(Z)", "inv(Y) - Y")
    ]
    g = run_ts(tmp_path, cases)
    zero = [0, 0, 0, 0]
    assert dec(g[0]) == ([2, 2], zero)
    assert dec(g[1]) == ([2, 2], zero)
    assert dec(g[2]) == ([2, 2], zero)
    assert dec(g[3]) == ([2, 2], zero)
    assert dec(g[4]) == ([2, 2], zero)  # Pauli matrices are Hermitian
    assert dec(g[5]) == ([2, 2], zero)  # and Y is antisymmetric
    assert dec(g[6]) == ([], [-1])
    assert dec(g[7]) == ([4, 4], list(sp.kronecker_product(sp.Matrix([[0, 1], [1, 0]]), sp.Matrix([[1, 0], [0, -1]]))))
    assert dec(g[8]) == ([4, 4], [0] * 16)
    assert dec(g[9]) == ([], [0])
    assert dec(g[10]) == ([2, 2], zero)


# ------------------------------------------------------------------ shape rules

SHAPE_CASES = [
    # (op, shapes, params, accepted?, expected shape or a word the error must contain)
    ("mul", [[2, 3], [3, 4]], {}, True, [2, 4]),
    ("mul", [[2, 3], [2, 3]], {}, False, "3 ≠ 2"),
    ("mul", [[2, 3], [3]], {}, True, [2]),
    ("mul", [[3], [3]], {}, True, []),
    ("mul", [[], [4, 5]], {}, True, [4, 5]),
    ("mul", [[2, 3, 4], [4, 5]], {}, True, [2, 3, 5]),
    ("mul", [[2, 3, 4], [3, 5]], {}, False, "4 ≠ 3"),
    ("add", [[2, 3], [3, 2]], {}, False, "shapes must match"),
    ("add", [[2, 3], []], {}, True, [2, 3]),
    ("hadamard", [[2, 2], [2, 2, 1]], {}, False, "shapes must match"),
    ("kron", [[2, 3], [4, 5]], {}, True, [8, 15]),
    ("kron", [[2, 3], [4]], {}, False, "equal ranks"),
    ("outer", [[2, 3], [4]], {}, True, [2, 3, 4]),
    ("det", [[3, 3]], {}, True, []),
    ("det", [[3, 4]], {}, False, "square"),
    ("inverse", [[2, 2, 2]], {}, False, "square"),
    ("trace", [[4]], {}, False, "square"),
    ("comm", [[2, 3], [3, 2]], {}, False, "AB is 2×2 but BA is 3×3"),
    ("comm", [[3, 3], [3, 3]], {}, True, [3, 3]),
    ("dsum", [[2, 3], [1, 1]], {}, True, [3, 4]),
    ("dsum", [[2], [1, 1]], {}, False, "needs a matrix"),
    ("power", [[2, 3]], {"k": "2"}, False, "square"),
    ("power", [[3, 3]], {"k": "x"}, False, "whole number"),
    ("permute", [[2, 3, 4]], {"axes": "2 0 1"}, True, [4, 2, 3]),
    ("permute", [[2, 3, 4]], {"axes": "0 0 1"}, False, "permutation"),
    ("reshape", [[2, 3, 4]], {"shape": "6 4"}, True, [6, 4]),
    ("reshape", [[2, 3]], {"shape": "4 2"}, False, "6 entries"),
    ("contract", [[2, 3, 2]], {"i": "0", "j": "2"}, True, [3]),
    ("contract", [[2, 3, 2]], {"i": "0", "j": "1"}, False, "2 ≠ 3"),
    ("kron", [[300, 300], [2, 2]], {}, False, "entries"),
]


def test_shape_rules(tmp_path):
    cases = [{"kind": "shape", "op": op, "shapes": s, "params": p} for op, s, p, *_ in SHAPE_CASES]
    for (op, shapes, _, ok, want), g in zip(SHAPE_CASES, run_ts(tmp_path, cases)):
        if ok:
            assert g.get("predicted") == want, (op, shapes, g)
        else:
            assert "error" in g and want in g["error"], (op, shapes, g)


def test_equation_errors_name_the_failing_piece(tmp_path):
    env = {"A": "[[1,2],[3,4]]", "B": "[[1,2,3],[4,5,6]]"}
    cases = [{"kind": "expr", "text": t, "env": env} for t in ("A*B + B*A", "2A + (", "AB", "det(B)", "A^-1 * B", "inv([[1,1],[1,1]])")]
    g = run_ts(tmp_path, cases)
    assert "3 ≠ 2" in g[0]["error"] and "“B*A”" in g[0]["error"]
    assert g[1]["type"] == "ExprError"
    assert "AB" in g[2]["error"]
    assert "square" in g[3]["error"]
    assert dec(g[4])[0] == [2, 3]
    assert "singular" in g[5]["error"]


def test_entry_parsing(tmp_path):
    texts = ["3", "-2/5", "0.25", "1e-3", "1.5e2", "2i", "-i", "i/2", "1+2i", "-1/2-i/3", "3/4i", "2*i", ".5", "1-i", "abc", "1/0", "", "2+3", "i+i"]
    g = run_ts(tmp_path, [{"kind": "parse", "text": t} for t in texts])
    val = {t: r["value"] for t, r in zip(texts, g)}

    def c(re, im=0):
        re, im = sp.Rational(re), sp.Rational(im)
        return [str(re.p), str(re.q), str(im.p), str(im.q)]

    assert val["3"] == c(3)
    assert val["-2/5"] == c("-2/5")
    assert val["0.25"] == c("1/4")
    assert val["1e-3"] == c("1/1000")
    assert val["1.5e2"] == c(150)
    assert val["2i"] == c(0, 2)
    assert val["-i"] == c(0, -1)
    assert val["i/2"] == c(0, "1/2")
    assert val["1+2i"] == c(1, 2)
    assert val["-1/2-i/3"] == c("-1/2", "-1/3")
    assert val["3/4i"] == c(0, "3/4")
    assert val["2*i"] == c(0, 2)
    assert val[".5"] == c("1/2")
    for bad in ("abc", "1/0", "", "2+3", "i+i"):
        assert val[bad] is None, bad
    # display text parses back to the same value
    again = run_ts(tmp_path, [{"kind": "parse", "text": r["text"]} for r in g if r["value"]])
    assert [r["value"] for r in again] == [r["value"] for r in g if r["value"]]


# ------------------------------------------------------------------ operator wiki

def test_every_operator_has_a_wiki_page(tmp_path):
    from numlab.modules.matrix_ops_docs import OP_DOCS, OP_DOC_FIELDS

    node, esbuild = shutil.which("node"), FRONTEND / "node_modules" / "esbuild" / "bin" / "esbuild"
    if not node or not esbuild.exists():
        pytest.skip("node or the frontend's esbuild is not installed")
    src, out = tmp_path / "k.mjs", tmp_path / "k.out.mjs"
    src.write_text(
        f'import {{ OPS }} from {json.dumps(SRC + "/ops.ts")};\n'
        f'import {{ FUNCS }} from {json.dumps(SRC + "/mexpr.ts")};\n'
        "console.log(JSON.stringify({ ops: OPS.map((o) => [o.key, o.symbol]), funcs: Object.values(FUNCS).map((f) => f.op).filter(Boolean) }));\n",
        encoding="utf-8",
    )
    subprocess.run([node, str(esbuild), str(src), "--bundle", "--platform=node", "--format=esm", "--log-level=error", f"--outfile={out}"], check=True)
    ts = json.loads(subprocess.run([node, str(out)], check=True, capture_output=True, text=True, encoding="utf-8").stdout)

    keys = {k for k, _ in ts["ops"]}
    assert set(OP_DOCS) == keys | {"equation"}
    for k, sym in ts["ops"]:
        assert OP_DOCS[k]["symbol"] == sym, k  # the page shows the same symbol as the node
    assert set(ts["funcs"]) <= keys  # every equation function's ? opens a real page
    for k, d in OP_DOCS.items():
        for f in ("summary", "definition", "shape", "label", "symbol", "group"):
            assert d[f].strip(), (k, f)
        assert d["links"] and all(u.startswith("https://en.wikipedia.org/wiki/") for _, u in d["links"]), k
        assert set(d["related"]) <= set(OP_DOCS), k
    assert set(OP_DOC_FIELDS) == {"summary", "definition", "shape", "example", "notes", "links"}


def test_operator_wiki_api(tmp_path):
    from fastapi.testclient import TestClient

    from numlab.api.app import create_app

    app = create_app(tmp_path / "data", {"interactive_workers": 1, "batch_workers": 1, "inactivity_timeout": 3})
    with TestClient(app) as c:
        docs = c.get("/api/opdocs").json()["docs"]
        mul = next(d for d in docs if d["key"] == "mul")
        assert mul["label"] == "Multiply" and mul["edited"] == []
        assert ["Matrix multiplication", "https://en.wikipedia.org/wiki/Matrix_multiplication"] in mul["links"]

        r = c.put("/api/opdocs/mul", json={"notes": "my note", "links": "Mine | https://example.org/x\nhttps://example.org/y"}).json()
        assert r["doc"]["notes"] == "my note" and r["edited"] == ["links", "notes"]
        assert r["links"] == [["Mine", "https://example.org/x"], ["https://example.org/y", "https://example.org/y"]]
        assert c.get("/api/opdocs/mul").json()["doc"]["notes"] == "my note"
        # a field set back to its built-in text is no longer an edit
        r = c.put("/api/opdocs/mul", json={"notes": mul["defaults"]["notes"]}).json()
        assert r["edited"] == ["links"]
        bad = c.put("/api/opdocs/mul", json={"links": "no url here"})
        assert bad.status_code == 422 and "https://" in bad.json()["error"]
        r = c.delete("/api/opdocs/mul").json()
        assert r["edited"] == [] and r["doc"] == mul["doc"]
        assert c.get("/api/opdocs/nope").status_code == 404
