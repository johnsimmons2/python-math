"""Milestone 1: parameterized properties, refs, settings, domains, exact fractions."""

from fractions import Fraction

import pytest

from numlab.core import settings as opts
from numlab.core.conditions import evaluate, validate
from numlab.core.domains import DomainError, parse_domain
from numlab.core.numbers import from_wire, pack, to_wire, unpack
from numlab.core.registry import REGISTRY, ObjectClass, Param, PropDef, RefError, Registry, Resolver, setting
from numlab.modules import load_all

load_all()


@pytest.fixture(autouse=True)
def _clean_settings():
    opts.reset()
    yield
    opts.reset()


def P(n, ref):
    return Resolver(REGISTRY, "integer", n).get_ref(ref)


# ============================================================================ new properties
def test_sopfr_first_terms():  # A001414, n = 1..20
    assert [P(n, "sopfr") for n in range(1, 21)] == [0, 2, 3, 4, 5, 5, 7, 6, 6, 7, 11, 7, 13, 9, 8, 8, 17, 8, 19, 9]


def test_sopf_first_terms():  # A008472, n = 1..20
    assert [P(n, "sopf") for n in range(1, 21)] == [0, 2, 3, 2, 5, 5, 7, 2, 3, 7, 11, 5, 13, 9, 8, 2, 17, 5, 19, 7]


def test_arithmetic_derivative_first_terms():  # A003415, n = 0..20
    assert [P(n, "arithmetic_derivative") for n in range(0, 21)] == [
        0, 0, 1, 1, 4, 1, 5, 1, 12, 6, 7, 1, 16, 1, 9, 8, 32, 1, 21, 1, 24]
    assert P(27, "arithmetic_derivative") == 27 and P(3125, "arithmetic_derivative") == 3125  # p^p fixed points
    assert P(-5, "arithmetic_derivative")["kind"] == "guard"


def test_prime_signature():
    assert P(1, "prime_signature") == []
    assert P(7, "prime_signature") == [1]
    assert P(12, "prime_signature") == P(18, "prime_signature") == P(20, "prime_signature") == [2, 1]
    assert P(360, "prime_signature") == [3, 2, 1]
    # A025487 (smallest number with each signature) are exactly the n whose signature differs
    # from every smaller number's
    seen, firsts = set(), []
    for n in range(1, 100):
        s = tuple(P(n, "prime_signature"))
        if s not in seen:
            seen.add(s)
            firsts.append(n)
    assert firsts == [1, 2, 4, 6, 8, 12, 16, 24, 30, 32, 36, 48, 60, 64, 72, 96]


def test_mod_instances():
    assert [P(n, "mod") for n in range(0, 9)] == [0, 1, 2, 3, 0, 1, 2, 3, 0]  # A010873
    assert [P(n, "mod(m=9)") for n in (0, 8, 9, 10, 99, 100)] == [0, 8, 0, 1, 0, 1]  # A010878
    assert P(-7, "mod(3)") == 2  # least non-negative residue
    assert P(10**100 + 7, "mod(m=10)") == 7


def test_padic_valuation_first_terms():
    assert [P(n, "padic_valuation") for n in range(1, 21)] == [  # A007814
        0, 1, 0, 2, 0, 1, 0, 3, 0, 1, 0, 2, 0, 1, 0, 4, 0, 1, 0, 2]
    assert [P(n, "padic_valuation(p=3)") for n in range(1, 19)] == [  # A007949
        0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0, 1, 0, 0, 2]
    assert P(-48, "padic_valuation(p=2)") == 4
    assert P(7**50 * 3, "padic_valuation(p=7)") == 50
    assert P(0, "padic_valuation")["kind"] == "guard"


def test_new_props_have_docs():
    from numlab.core.registry import default_doc

    for name in ("mod", "padic_valuation", "sopfr", "sopf", "arithmetic_derivative", "prime_signature"):
        d = default_doc("integer", name)
        assert d["summary"] and d["meaning"] and d["calculation"] and d["oeis"], name


# ============================================================================ refs
def test_ref_canonicalization():
    c = lambda r: REGISTRY.canonical("integer", r)  # noqa: E731
    assert c("mod") == "mod(m=4)"
    assert c("mod(9)") == c("mod(m=9)") == c("mod( m = 3^2 )") == "mod(m=9)"
    assert c("padic_valuation") == "padic_valuation(p=2)"
    assert c("is_prime") == "is_prime"
    meta = REGISTRY.prop("integer", "mod").meta()
    assert meta["ref"] == "mod(m=4)" and meta["label"] == "n mod 4" and meta["label_template"] == "n mod {m}"
    assert meta["params"][0]["name"] == "m" and meta["params"][0]["default"] == "4"
    assert REGISTRY.parse_ref("integer", "padic_valuation(p=5)").label == "v_5(n)"


@pytest.mark.parametrize("ref, msg", [
    ("mod(m=0)", "at least 1"),
    ("mod(m=1/2)", "must be an integer"),
    ("mod(k=3)", "no parameter 'k'"),
    ("mod(m=3, m=4)", "given twice"),
    ("padic_valuation(p=4)", "must be prime"),
    ("is_prime(3)", "takes no parameters"),
    ("no_such_prop", "unknown property"),
    ("mod(m=", "bad property reference"),
    ("mod(m=)", "m:"),
    ("mod(m=abc)", "m:"),
])
def test_ref_errors(ref, msg):
    with pytest.raises(RefError, match=msg.replace("(", r"\(")):
        REGISTRY.parse_ref("integer", ref)


def test_instance_hashes():
    a = REGISTRY.parse_ref("integer", "mod(m=4)")
    b = REGISTRY.parse_ref("integer", "mod")
    c = REGISTRY.parse_ref("integer", "mod(m=5)")
    assert a.hash == b.hash and a.hash != c.hash
    assert a.hash != REGISTRY.prop("integer", "mod").hash  # instances are keyed apart from the property
    assert REGISTRY.parse_ref("integer", "euler_phi").hash == REGISTRY.prop("integer", "euler_phi").hash  # unchanged


def test_resolver_memoizes_by_instance():
    calls = []
    reg = Registry()
    reg.add_class(ObjectClass("t", "T"))

    def f(n, r, *, k):
        calls.append(k)
        return n * k

    reg.add_prop(PropDef("times", "t", f, "n·{k}", "int", params=(Param("k", "int", default=2),)))
    reg.finalize()
    r = Resolver(reg, "t", 5)
    assert r.get("times") == 10 and r.get("times", k=2) == 10 and r.get_ref("times(k=2)") == 10
    assert r.get("times", k=3) == 15 and r.get_ref("times(3)") == 15
    assert calls == [2, 3]
    assert set(r.values) == {"times(k=2)", "times(k=3)"}


def test_setting_backed_default_changes_the_ref():
    setting("limits.test_steps", "int", 500, min=1, max=10**6, label="test steps")
    reg = Registry()
    reg.add_class(ObjectClass("t", "T"))
    reg.add_prop(PropDef("walk", "t", lambda n, r, *, steps: min(n, steps), "walk ≤ {steps}", "int",
                         params=(Param("steps", "int", default=setting("limits.test_steps"), min=1),)))
    reg.finalize()
    a = reg.parse_ref("t", "walk")
    assert a.ref == "walk(steps=500)"
    assert reg.prop("t", "walk").meta()["params"][0]["setting"] == "limits.test_steps"
    opts.apply({"limits.test_steps": 50})
    b = reg.parse_ref("t", "walk")
    assert b.ref == "walk(steps=50)" and b.hash != a.hash
    assert reg.parse_ref("t", "walk(steps=500)").hash == a.hash  # explicit instances are unaffected
    assert Resolver(reg, "t", 70).get("walk") == 50


def test_blame_tables():
    refs = ["euler_phi", "mod(m=4)", "mod(m=5)", "num_digits", "divisors"]
    table = REGISTRY.instance_index("integer", refs)
    builtins = [n for n, p in REGISTRY.props["integer"].items() if p.kind == "builtin"]
    assert table[: len(builtins)] == builtins
    assert table[-2:] == ["mod(m=4)", "mod(m=5)"]
    # a hung instance only takes itself down
    assert REGISTRY.blamed_refs("integer", "mod(m=5)", refs) == {"mod(m=5)"}
    # a hung plain property takes down its dependents
    assert REGISTRY.blamed_refs("integer", "factorization", refs) == {"euler_phi", "divisors"}


def test_limits_propagate_through_dependents():
    opts.apply({"guards.semiperfect_max_n": 10})
    assert P(70, "is_weird")["kind"] == "limit"  # not "dependency", which would be cached
    opts.reset()
    assert P(70, "is_weird") is True


def test_uses_and_setting_backed_deps_enter_the_hash():
    setting("limits.test_cap", "int", 5, min=1)

    def build(version=1, uses=()):
        reg = Registry()
        reg.add_class(ObjectClass("t", "T"))
        reg.add_prop(PropDef("a", "t", _a, "a", "int", params=(Param("k", "int", default=setting("limits.test_cap")),), version=version))
        reg.add_prop(PropDef("b", "t", _b, "b", "int", deps=("a",)))
        reg.add_prop(PropDef("c", "t", _b, "c", "int", uses=uses))
        reg.finalize()
        return reg

    h = lambda reg, n: reg.parse_ref("t", n).hash  # noqa: E731
    assert h(build(), "c") == h(build(2), "c") != h(build(uses=("a",)), "c")
    assert h(build(uses=("a",)), "c") != h(build(2, uses=("a",)), "c")
    assert build(uses=("a",)).dependents("t", "a") == {"a", "b", "c"}
    before = h(build(), "b")
    opts.apply({"limits.test_cap": 6})
    assert h(build(), "b") != before  # b's value depends on a's default instance


def _a(n, r, *, k):
    return n + k


def _b(n, r):
    return r.a


@pytest.mark.parametrize("ref", ["mod(m=10^10^10)", "mod(m=1e999999999)", "mod(m=prime(10^8))", "mod(m=10^9000)",
                                 "mod(m=1/0)", "mod(m=nextprime(10^400))"])
def test_refs_stay_cheap(ref):
    """Refs are parsed in the API process, so oversized expressions are refused, never computed."""
    with pytest.raises(RefError):
        REGISTRY.parse_ref("integer", ref)


# ============================================================================ settings
def test_settings_schema_and_validation():
    import numlab.settings  # noqa: F401  (declares the engine settings)

    secs = {s["name"]: s for s in opts.schema()}
    assert {"engine", "guards", "params", "display"} <= set(secs)
    keys = {x["key"]: x for x in secs["engine"]["settings"]}
    assert keys["engine.interactive_workers"]["restart"] is True
    assert keys["engine.inactivity_timeout"]["default"] == 30.0
    guards = {x["key"] for x in secs["guards"]["settings"]}
    assert {"guards.divisor_list_cap", "guards.semiperfect_max_n", "guards.prime_pi_max_n",
            "guards.armstrong_max_digits", "guards.prime_coordinates_max_prime", "guards.max_input_bits"} <= guards
    assert opts.get("params.max_domain_values") == 200
    assert opts.get("display.fraction_default") == "decimal"
    assert opts.get("display.hover_delay") == 1.5 and opts.get("display.graph_node_limit") == 150
    with pytest.raises(opts.SettingError, match="at least"):
        opts.validate({"engine.inactivity_timeout": 0})
    with pytest.raises(opts.SettingError, match="integer"):
        opts.validate({"guards.divisor_list_cap": 1.5})
    with pytest.raises(opts.SettingError, match="one of"):
        opts.validate({"display.fraction_default": "binary"})
    with pytest.raises(opts.SettingError, match="unknown"):
        opts.validate({"nope.x": 1})
    assert opts.validate({"guards.divisor_list_cap": "1,000"}) == {"guards.divisor_list_cap": 1000}


def test_guards_read_limits_from_settings():
    assert len(P(720720, "divisors")) == 240
    opts.apply({"guards.divisor_list_cap": 100})
    v = P(720720, "divisors")
    assert v["kind"] == "limit" and "240 divisors" in v["$error"] and "Options" in v["$error"]
    opts.apply({"guards.armstrong_max_digits": 2})
    assert P(153, "is_armstrong")["kind"] == "limit"
    opts.reset()
    assert P(153, "is_armstrong") is True


# ============================================================================ domains (§4.4)
R = Param("q", "rational")
I = Param("m", "int")


@pytest.mark.parametrize("text, values", [
    ("[1,5];1", [1, 2, 3, 4, 5]),
    ("[1,5]", [1, 2, 3, 4, 5]),
    ("(1,5)", [2, 3, 4]),
    ("(1,3];0.5", [Fraction(3, 2), 2, Fraction(5, 2), 3]),
    ("[0,1];1/3", [0, Fraction(1, 3), Fraction(2, 3), 1]),
    ("{2,3,5,7}", [2, 3, 5, 7]),
    ("[2,20] | {97}", list(range(2, 21)) + [97]),
    ("12", [12]),
    # extra: unions with every separator, dedupe and sorting, expressions, open ends
    ("{5, 3} ∪ [1,3] U {3}", [1, 2, 3, 5]),
    ("[2^3, 3!+4]", [8, 9, 10]),
    ("[0,1);1/4", [0, Fraction(1, 4), Fraction(1, 2), Fraction(3, 4)]),
    ("(0,1];1/4", [Fraction(1, 4), Fraction(1, 2), Fraction(3, 4), 1]),
    ("[0,1];0.3", [0, Fraction(3, 10), Fraction(3, 5), Fraction(9, 10)]),  # exact: no 0.30000000000000004
    ("(0,1);0.3", [Fraction(3, 10), Fraction(3, 5), Fraction(9, 10)]),  # upper bound not hit: nothing dropped
])
def test_domain_table(text, values):
    assert parse_domain(text, R).values == values


def test_domain_types_and_filters():
    assert parse_domain("[1,5]", I).values == [1, 2, 3, 4, 5]
    with pytest.raises(DomainError, match=r"m must be an integer; \(1,3\];0.5 produces 3/2"):
        parse_domain("(1,3];0.5", I)
    with pytest.raises(DomainError, match="at least 1"):
        parse_domain("[0,3]", Param("m", "int", min=1))
    d = parse_domain("[2,20]", Param("p", "int", prime=True))
    assert d.values == [2, 3, 5, 7, 11, 13, 17, 19] and d.skipped == 11
    assert d.notes == ["11 non-prime values skipped"]


@pytest.mark.parametrize("text, msg", [
    ("(1,1)", "contains no values"),
    ("", "contains no values"),
    ("{}", "contains no values"),
    ("[5,1]", "lower bound must not exceed upper"),
    ("[1,5];0", "step must be > 0"),
    ("[1,5];-1/2", "step must be > 0"),
    ("[1,10000]", "has 10,000 values; the limit is 200"),
    ("[1,2,3]", "lower and an upper"),
    ("7;2", "only applies to an interval"),
    ("[1,x]", "upper bound"),
])
def test_domain_errors(text, msg):
    with pytest.raises(DomainError, match=msg.replace("(", r"\(").replace(")", r"\)").replace("[", r"\[")):
        parse_domain(text, R)


def test_domain_limit_follows_settings():
    opts.apply({"params.max_domain_values": 10})
    with pytest.raises(DomainError, match="has 11 values; the limit is 10"):
        parse_domain("[0,10]", I)
    assert len(parse_domain("[1,10]", I)) == 10


def test_domain_other_forms():
    assert parse_domain("[1,3]U[5,6]U9", I).values == [1, 2, 3, 5, 6, 9]
    assert parse_domain("1U2", I).values == [1, 2]
    assert parse_domain("{up, down}", Param("d", "enum", default="up", choices=("up", "down"))).values == ["up", "down"]
    with pytest.raises(DomainError, match="one of"):
        parse_domain("left", Param("d", "enum", default="up", choices=("up", "down")))
    with pytest.raises(DomainError, match="the limit is 200"):
        parse_domain("[1,10^9000]", I)


def test_prime_filter_reports_empty():
    with pytest.raises(DomainError, match="no values.*non-prime"):
        parse_domain("{4,6,8}", Param("p", "int", prime=True))


# ============================================================================ fractions
def test_fraction_wire_and_msgpack_roundtrip():
    cases = [Fraction(3, 2), Fraction(-1, 3), Fraction(2**200 + 1, 3**90), Fraction(-1, 10**400 + 7), Fraction(10**400 + 1, 7)]
    for q in cases:
        assert unpack(pack(q)) == q
        w = to_wire(q)
        assert set(w) == {"$frac"} and from_wire(w) == q
    assert unpack(pack({"x": [Fraction(1, 3), 2**100, Fraction(-5, 7)]})) == {"x": [Fraction(1, 3), 2**100, Fraction(-5, 7)]}
    assert to_wire(Fraction(4, 2)) == 2  # integer-valued fractions are plain ints
    assert to_wire(Fraction(3, 2))["$frac"] == {"n": 3, "d": 2, "approx": 1.5}
    assert to_wire(Fraction(10**400 + 1, 7))["$frac"]["approx"] == "1.428571e399"
    assert to_wire(Fraction(-1, 10**400 + 7))["$frac"]["approx"] == "-1.000000e-400"
    assert to_wire(Fraction(2**200 + 1, 3**90))["$frac"]["n"] == {"$int": str(2**200 + 1)}


def test_conditions_compare_fractions_exactly():
    third = Fraction(1, 3)
    assert evaluate({"op": "eq", "value": from_wire(to_wire(third))}, third)
    assert evaluate({"op": "eq", "value": "1/3"}, third)
    assert not evaluate({"op": "eq", "value": 0.3333333333333333}, third)  # a decimal is its decimal value
    assert evaluate({"op": "eq", "value": 0.5}, Fraction(1, 2))
    assert evaluate({"op": "lt", "value": Fraction(1, 3)}, Fraction(3, 10))
    assert evaluate({"op": "gt", "value": 0.333}, third)
    assert evaluate({"op": "ge", "value": third}, Fraction(1, 3))
    assert evaluate({"op": "le", "value": 1}, Fraction(2, 3))
    assert evaluate({"op": "eq", "value": 2}, Fraction(4, 2))


def test_conditions_canonicalize_refs():
    assert validate("integer", [{"prop": "mod", "op": "eq", "value": 1}])[0]["prop"] == "mod(m=4)"
    with pytest.raises(ValueError, match="must be prime"):
        validate("integer", [{"prop": "padic_valuation(p=6)", "op": "defined"}])
