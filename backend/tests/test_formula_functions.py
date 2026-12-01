"""Formula functions, and agreement between the server's formulas and the graph's connection rules.

Every case is one formula in x. The server evaluates it directly; when Node and the frontend's
esbuild are installed, the TypeScript engine evaluates the same text and must give the same value."""

import json
import math
import shutil
import subprocess
from fractions import Fraction
from pathlib import Path

import pytest

from numlab.core.formula import FormulaError, compile_formula
from numlab.core.registry import REGISTRY, GuardError, Resolver
from numlab.modules import load_all

load_all()
FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
U = "undefined"


def resolve(u):
    if u in REGISTRY.props["integer"]:
        return u
    raise FormulaError(f"unknown property '{u}'")


def F(src, x=0):
    try:
        return compile_formula(src, "integer", REGISTRY, resolve).fn(x, Resolver(REGISTRY, "integer", x))
    except GuardError:
        return U


P = 2**89 - 1
CASES = [
    # (formula, x, value)
    ("is_prime(x)", 97, True), ("is_prime(x)", 1, False), ("is_prime(0 - x)", 7, False), ("is_prime(x)", 561, False),
    ("is_prime(x)", P, True), ("is_prime(x)", P * 3, False), ("is_prime(x * x)", 10**12 + 39, False),
    ("is_prime(x)", 3215031751, False), ("is_prime(x)", 341550071728321, False), ("isprime(x + 2)", 9, True), ("is_prime(x)", 10**30 + 57, True),
    ("mod(x, 6)", 17, 5), ("mod(0 - x, 6)", 17, 1), ("mod(x, 0 - 6)", 17, -1), ("mod(x, 0)", 5, U), ("mod(x / 2, 1/3)", 3, Fraction(1, 6)),
    ("mod(x, x - 10)", 17, 3), ("x mod (7)", 17, 3), ("mod(x + 1, 6)", 17, 0),
    ("isqrt(x)", 0, 0), ("isqrt(x)", 99, 9), ("isqrt(x)", 100, 10), ("isqrt(x)", 10**60 - 1, 10**30 - 1), ("isqrt(x * x)", 3**100, 3**100),
    ("isqrt(0 - x)", 4, U), ("isqrt(x / 2)", 5, U),
    ("legendre(x, 7)", 2, 1), ("legendre(x, 7)", 3, -1), ("legendre(x, 7)", 14, 0), ("legendre(0 - 1, x)", 13, 1), ("legendre(0 - 1, x)", 11, -1),
    ("legendre(2, x)", P, 1), ("legendre(x, 9)", 2, U), ("legendre(x, 2)", 3, U), ("legendre(x, 7/2)", 3, U),
    ("order(10, x)", 7, 6), ("order(2, x)", 341, 10), ("order(x, 1)", 5, 1), ("order(10, x)", 12, U), ("order(x, 7)", 0, U), ("order(x, 8)", 3, 2),
    ("order(0 - 1, x)", 9, 2), ("order(2, x)", 10**12 - 11, None), ("order(7, x)", 2**30, 2**27), ("order(2, x)", 3**20, 2 * 3**19),
    ("order(x, 0)", 3, U), ("order(x + 100, 7)", 3, 6),
    ("v(2, x)", 96, 5), ("v(3, x)", 96, 1), ("v(5, x)", 96, 0), ("v(2, 0 - x)", 8, 3), ("v(2, x / 24)", 3, -3), ("v(7, x)", 7**50, 50),
    ("v(4, x)", 16, U), ("v(2, x)", 0, U), ("v(1, x)", 5, U),
    ("digits(x)", 0, 1), ("digits(x)", 12345, 5), ("digits(0 - x)", 12345, 5), ("digits(x, 2)", 255, 8), ("digits(x, 1000)", 10**9, 4), ("digits(x, 1)", 5, U),
    ("digits(x)", 10**40, 41), ("digit_list(x)", 1203, [1, 2, 0, 3]), ("digit_list(x, 2)", 10, [1, 0, 1, 0]), ("digit_list(x, 100)", 123456, [12, 34, 56]),
    ("digit_list(x)", 0, [0]), ("digit_list(x, 7)", 0, [0]), ("digit_list(x, 0)", 5, U), ("sum(digit_list(x, 7))", 342, 18), ("len(digit_list(x, 3))", 80, 4),
    ("contains(digit_list(x), 7)", 172, True),
    ("numerator(x / 12)", 8, 2), ("denominator(x / 12)", 8, 3), ("numerator(x)", 5, 5), ("denominator(x)", 5, 1), ("denominator(0 - x / 4)", 6, 2),
    ("numerator(0 - x / 4)", 6, -3), ("numerator(sqrt(x))", 2, U), ("denominator(0.125 * x)", 1, 8),
    ("digit_list(x) == digit_list(x, 10)", 981, True), ("order(2, x) == v(2, x + 1)", 7, True),
]


def test_server_functions():
    for src, x, want in CASES:
        got = F(src, x)
        if want is not None:
            assert got == want and type(got) is type(want), (src, x, got, want)
    n = 10**12 - 11
    assert pow(2, F("order(2, x)", n), n) == 1


def test_functions_match_brute_force():
    for n in range(1, 120):
        for a in range(-5, 30):
            got = F(f"order(x, {n})", a)
            want = next((m for m in range(1, n + 1) if pow(a, m, n) == 1 % n), U) if math.gcd(a, n) == 1 else U
            assert got == want, (a, n)
        assert F("isqrt(x)", n) == math.isqrt(n)


def test_names_shared_with_properties():
    assert F("mod(x + 1, m=6)", 17) == 0 and F("mod(x)", 7) == 3  # the property; default m = 4
    assert F("legendre(x, a=3)", 7) == -1 and F("legendre(x)", 7) == 1  # the property: (3/7), (2/7)
    assert F("legendre(3, x)", 7) == -1  # the function, in the usual order
    assert F("x.mod(6) + x.legendre(a=2)", 7) == 2
    for src in ("order(x)", "v(x)", "numerator()", "digits(x, 2, 3)", "v(p=2, x)", "nope(x)"):
        with pytest.raises(FormulaError):
            compile_formula(src, "integer", REGISTRY, resolve)


def test_a_users_own_formula_keeps_its_name():
    from numlab.core.formula import register

    d = {"name": "v", "cls": "integer", "display": "v", "kind": "formula", "source": "x + 100", "scope": "global", "result_type": "int"}
    register(REGISTRY, d, in_worker=False)
    try:
        REGISTRY.finalize()
        assert F("v(x)", 5) == 105
    finally:
        REGISTRY.remove_prop("integer", "v")
        REGISTRY.finalize()
    assert F("v(5, x)", 50) == 2


# ---------------------------------------------------------------- the TypeScript engine
JS = """
import { compile, FormulaError } from %s;
const enc = (v) => v === undefined ? "undefined" : typeof v === "bigint" ? { i: v.toString() } : Array.isArray(v) ? v.map(enc)
  : typeof v === "object" ? { n: v.n.toString(), d: v.d.toString() } : v;
const P = (name, dflt, min) => ({ name, type: "int", default: dflt, min, max: null, choices: null, label: name, description: "" });
const opts = { vars: ["x", "y"], knownProps: new Set(%s),
  params: new Map([["mod", [P("m", "4", 1)]], ["legendre", [P("a", "2", null)]]]) };
const run = ([src, x]) => {
  try {
    const c = compile(src, opts);
    const props = Object.fromEntries([...c.props].map((k) => [k, "<" + k + ">"]));
    return { value: enc(c.fn({ x: { v: BigInt(x), index: 0, props }, y: { v: 0n, index: 1, props } })), props: [...c.props] };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { error: e.message };
  }
};
console.log(JSON.stringify(%s.map(run)));
"""


def run_ts(tmp_path, cases, known=()):
    node, esbuild = shutil.which("node"), FRONTEND / "node_modules" / "esbuild" / "bin" / "esbuild"
    if not node or not esbuild.exists():
        pytest.skip("node or the frontend's esbuild is not installed")
    src, out = tmp_path / "t.mjs", tmp_path / "t.out.mjs"
    src.write_text(JS % (json.dumps((FRONTEND / "src/formula/expr.ts").as_posix()), json.dumps(list(known)), json.dumps(cases)), encoding="utf-8")
    subprocess.run([node, str(esbuild), str(src), "--bundle", "--platform=node", "--format=esm", "--log-level=error", f"--outfile={out}"], check=True)
    r = subprocess.run([node, str(out)], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(r.stdout)


def decode(v):
    if isinstance(v, list):
        return [decode(x) for x in v]
    if isinstance(v, dict):
        return int(v["i"]) if "i" in v else Fraction(int(v["n"]), int(v["d"]))
    return v


def test_graph_rules_agree_with_the_server(tmp_path):
    cases = [(src, x) for src, x, _ in CASES] + [(f"order({a}, x)", n) for n in range(1, 60) for a in (2, 3, 10)]
    cases += [(f"legendre(x, {q})", a) for q in (3, 11, 101, 10007) for a in range(1, 30)]
    cases += [("is_prime(x)", n) for n in range(0, 400)] + [(f"digit_list(x, {b})", 987654321) for b in range(2, 40)]
    for (src, x), got in zip(cases, run_ts(tmp_path, [[s, str(x)] for s, x in cases])):
        assert "error" not in got, (src, got)
        assert decode(got["value"]) == F(src, x), (src, x, got)


KNOWN = ["mod", "legendre", "digit_sum", "is_prime"]


def test_graph_rule_property_calls(tmp_path):
    cases = {
        "digit_sum(x)": ["digit_sum"],
        "mod(x, m=6)": ["mod(m=6)"],
        "mod(x)": ["mod"],
        "mod(x, 6)": [],  # the function
        "mod(x, m=6) + y.mod(m=2^3)": ["mod(m=6)", "mod(m=8)"],
        "legendre(x, a=0-1) == 1": ["legendre(a=-1)"],
        "legendre(x, y)": [],
        "is_prime(y)": ["is_prime"],
        "is_prime(x + y)": [],
    }
    for (src, want), got in zip(cases.items(), run_ts(tmp_path, [[s, "7"] for s in cases], KNOWN)):
        assert got.get("props") == want, (src, got)
    bad = {"digit_sum(x + 1)": "itself", "order(x)": "2 arguments", "numerator(x, y)": "1 argument", "nope(x)": "unknown function",
           "mod(x, q=3)": "no parameter", "digit_sum(x, 3)": "takes no parameters"}
    for (src, want), got in zip(bad.items(), run_ts(tmp_path, [[s, "7"] for s in bad], KNOWN)):
        assert want in got.get("error", ""), (src, got)
