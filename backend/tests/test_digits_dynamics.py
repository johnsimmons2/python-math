"""Milestone 5 properties, checked against definitions by brute force and literal known terms."""

import math

import pytest

from numlab.core import settings as opts
from numlab.core.registry import REGISTRY, Resolver, default_doc, is_error
from numlab.modules import load_all
from numlab.modules.arith_dynamics import aliquot_path

load_all()
N = 1200


def P(n, ref):
    return Resolver(REGISTRY, "integer", n).get_ref(ref)


def true_for(ref, hi, lo=-3):
    return [n for n in range(lo, hi) if P(n, ref) is True]


def ds(n):
    return [int(c) for c in str(n)]


def s(n):
    return sum(d for d in range(1, n // 2 + 1) if n % d == 0)


def test_digit_functions():
    for n in range(N):
        assert P(n, "digit_product") == math.prod(ds(n)) and P(n, "digit_reverse") == int(str(n)[::-1])
        assert P(n, "distinct_digit_count") == len(set(str(n)))
        for ref, f in (("additive_persistence", sum), ("multiplicative_persistence", math.prod)):
            x, k = n, 0
            while x > 9:
                x, k = f(ds(x)), k + 1
            assert P(n, ref) == k
    assert P(-120, "digit_reverse") == 21 and P(-34, "digit_product") == 12
    assert P(277777788888899, "multiplicative_persistence") == 11 and P(199, "additive_persistence") == 3
    assert P(19999999999999999999999, "additive_persistence") == 4
    assert P(10**6000 + 7, "digit_reverse") == 7 * 10**6000 + 1  # beyond int()'s text limit
    assert P(1023456789, "is_pandigital") is True and P(123456789, "is_pandigital") is False
    assert P(11223344556677889900, "is_pandigital") is True


def test_number_families():
    def prime_factors(n):
        out, d = [], 2
        while n > 1:
            while n % d == 0:
                out.append(d)
                n //= d
            d += 1
        return out

    def happy(n):
        seen = set()
        while n not in seen:
            seen.add(n)
            n = sum(d * d for d in ds(n))
        return n == 1

    def kaprekar(n):
        t = str(n * n)
        return n == 1 or any(int(t[i:]) > 0 and int(t[:i]) + int(t[i:]) == n for i in range(1, len(t)))

    H = 6000
    assert true_for("is_harshad", H) == [n for n in range(1, H) if n % sum(ds(n)) == 0]
    assert true_for("is_harshad(base=2)", H) == [n for n in range(1, H) if n % n.bit_count() == 0]
    smith = [n for n in range(2, 1500) if len(f := prime_factors(n)) > 1 and sum(ds(n)) == sum(sum(ds(q)) for q in f)]
    assert true_for("is_smith", 1500) == smith and P(4937775, "is_smith") is True
    assert true_for("is_automorphic", H) == [n for n in range(H) if str(n * n).endswith(str(n))]
    assert true_for("is_kaprekar", H) == [n for n in range(1, H) if kaprekar(n)]
    assert P(10**9, "is_kaprekar") is False and P(857143, "is_kaprekar") is True
    assert true_for("is_happy", H) == [n for n in range(1, H) if happy(n)]
    assert P(10**3000, "is_kaprekar")["kind"] == "limit"


def test_zeckendorf():
    fib = [1, 2]
    while fib[-1] < 10**40:
        fib.append(fib[-1] + fib[-2])
    for n in [*range(N), 10**30 + 1, fib[100], fib[100] - 1, -50]:
        z = P(n, "zeckendorf")
        idx = [fib.index(t) for t in z]
        assert sum(z) == abs(n) and all(a - b >= 2 for a, b in zip(idx, idx[1:]))
    assert P(100, "zeckendorf") == [89, 8, 3] and P(0, "zeckendorf") == []
    assert P(1 << 20_000, "zeckendorf")["kind"] == "limit"


def test_collatz():
    for n in range(1, N):
        path = [n]
        while path[-1] != 1:
            path.append(path[-1] // 2 if path[-1] % 2 == 0 else 3 * path[-1] + 1)
        assert P(n, "collatz_peak") == max(path)
        assert P(n, "collatz_stopping_time") == next((i for i, x in enumerate(path) if x < n), 0)
    old = opts.get("limits.collatz_max_steps")
    try:
        opts.apply({"limits.collatz_max_steps": 111})
        assert P(27, "collatz_steps") == 111
        opts.apply({"limits.collatz_max_steps": 110})
        for ref in ("collatz_steps", "collatz_peak"):
            assert P(27, ref)["kind"] == "limit"
        assert P(27, "collatz_stopping_time") == 96
    finally:
        opts.apply({"limits.collatz_max_steps": old})


def test_aliquot_by_brute_force():
    for n in range(1, 400):
        path = [n]
        while path[-1] and path[-1] not in path[:-1] and path[-1] < 60_000 and len(path) < 40:
            path.append(s(path[-1]))
        kind, length = P(n, "aliquot_kind(max_steps=39,max_term_digits=5)"), P(n, "aliquot_length(max_steps=39,max_term_digits=5)")
        if path[-1] == 0:
            assert (kind, length) == ("terminating", len(path)), n
        elif path[-1] in path[:-1]:
            first = path.index(path[-1])
            expect = {(0, 1): "perfect", (0, 2): "amicable", (1, 1): "aspiring", (1, 2): "reaches an amicable pair"}
            assert kind == expect[(min(first, 1), len(path) - 1 - first)] and length == len(path) - 1, n
    assert [P(n, "aliquot_kind") for n in (12, 6, 220, 12496, 25, 562, 276)] == [
        "terminating", "perfect", "amicable", "sociable", "aspiring", "reaches an amicable pair", "unknown"]
    assert P(138, "aliquot_length") == 179 and max(aliquot_path(138, 500, 60)[0]) == 179931895322
    assert is_error(P(0, "aliquot_kind")) and is_error(P(-4, "aliquot_length"))


def test_aliquot_limits_are_explained_and_cached():
    got = P(276, "aliquot_length(max_steps=10)")
    assert got["kind"] == "guard" and "after 10 steps" in got["$error"] and "limit is 10 steps" in got["$error"]
    got = P(276, "aliquot_length(max_term_digits=6)")
    assert "limit is 6 digits" in got["$error"] and "the term has 7 digits" in got["$error"]
    assert P(10**80 + 1, "aliquot_kind") == "unknown"  # too large to factor at all
    terms, end = aliquot_path(276, 10, 60)
    assert len(terms) == 11 and end == "steps"
    assert P(138, "aliquot_kind(max_steps=178)") == "terminating" and P(138, "aliquot_kind(max_steps=177)") == "unknown"


def test_option_defaults_are_part_of_the_ref():
    p = REGISTRY.prop("integer", "aliquot_kind")
    assert p.ref() == "aliquot_kind(max_steps=500,max_term_digits=60)"
    old = REGISTRY.instance("integer", "aliquot_kind")
    try:
        opts.apply({"limits.aliquot_max_steps": 5})
        assert p.ref() == "aliquot_kind(max_steps=5,max_term_digits=60)"
        assert REGISTRY.instance("integer", "aliquot_kind").hash != old.hash
        assert P(276, "aliquot_kind") == "unknown" and P(138, "aliquot_kind") == "unknown"
        seq = next(q for q in REGISTRY.sequences["aliquot"].meta()["params"] if q["name"] == "max_steps")
        assert seq["default"] == 5
    finally:
        opts.reset(["limits.aliquot_max_steps"])
    assert P(138, "aliquot_kind") == "terminating"


def test_amicable_partner():
    pairs = {220: 284, 284: 220, 1184: 1210, 1210: 1184, 2620: 2924, 2924: 2620}
    for n in range(1, 3000):
        got = P(n, "amicable_partner")
        assert got == pairs[n] if n in pairs else is_error(got), n


def test_lychrel():
    for n in range(N):
        x, k = n, 0
        while str(x) != str(x)[::-1] and k < 60:
            x, k = x + int(str(x)[::-1]), k + 1
        got = P(n, "lychrel_steps(max_steps=60)")
        assert is_error(got) if str(x) != str(x)[::-1] else got == k, n
    assert P(89, "lychrel_steps") == 24 and P(1186060307891929990, "lychrel_steps") == 261
    assert "no palindrome after 500 steps" in P(196, "lychrel_steps")["$error"]
    assert P(10**20_000 + 5, "lychrel_steps")["kind"] == "limit"


def test_pell_and_periods():
    known = [0, 1, 2, 0, 1, 2, 4, 2, 0, 1, 2, 2, 5, 4, 2, 0, 1, 2, 6, 2, 6, 6, 4, 2, 0]
    assert [P(n, "sqrt_cf_period") for n in range(1, 26)] == known
    for n in range(2, 400):
        got = P(n, "pell_solution")
        if math.isqrt(n) ** 2 == n:
            assert is_error(got) and P(n, "sqrt_cf_period") == 0
            continue
        x, y = got
        assert x * x - n * y * y == 1 and y > 0
        if y < 3000:  # smallest
            assert not any(math.isqrt(n * t * t + 1) ** 2 == n * t * t + 1 for t in range(1, y)), n
    assert P(61, "pell_solution") == [1766319049, 226153980]
    assert "longer than 10 terms" in P(61, "sqrt_cf_period(max_period=10)")["$error"]
    assert P(61, "sqrt_cf_period(max_period=11)") == 11
    assert P(10**1000 + 1, "sqrt_cf_period") == 1  # huge, but k² + 1


BOOLS = [p.name for p in REGISTRY.props["integer"].values()
         if p.func.__module__ == "numlab.modules.arith_digits" and p.result_type == "bool"]


@pytest.mark.parametrize("name", BOOLS)
def test_flags_are_plain_bools(name):
    for n in (-7, 0, 1, 2, 5, 9, 76, 2**89 - 1):
        assert type(P(n, name)) is bool, (name, n)


def test_every_property_is_documented():
    ps = [p for p in REGISTRY.props["integer"].values()
          if p.func.__module__ in ("numlab.modules.arith_digits", "numlab.modules.arith_dynamics")]
    assert len(ps) == 20
    for p in ps:
        d = default_doc("integer", p.name)
        assert d["summary"] and d["meaning"] and d["calculation"] and d["oeis"].startswith("A"), p.name
