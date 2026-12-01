"""Milestone 2 properties, checked against definitions by brute force (not against the formulas)."""

import math
from fractions import Fraction

import pytest

from numlab.core.registry import REGISTRY, Resolver, default_doc, is_error
from numlab.modules import load_all

load_all()
N = 220


def P(n, ref):
    return Resolver(REGISTRY, "integer", n).get_ref(ref)


def divs(n):
    return [d for d in range(1, n + 1) if n % d == 0]


def test_group_functions_by_brute_force():
    for n in range(1, N):
        units = [a for a in range(1, n + 1) if math.gcd(a, n) == 1]
        m = next(m for m in range(1, n + 1) if all(pow(a, m, n) == 1 % n for a in units))
        assert P(n, "carmichael_lambda") == m, n
        assert P(n, "has_primitive_root") == (m == len(units)), n


def test_divisor_functions_by_brute_force():
    for n in range(1, N):
        ds = divs(n)
        un = [d for d in ds if math.gcd(d, n // d) == 1]
        assert (P(n, "unitary_divisor_count"), P(n, "unitary_divisor_sum")) == (len(un), sum(un))
        assert P(n, "abundancy_index") == Fraction(sum(ds), n)
        assert P(n, "is_harmonic") == (Fraction(n * len(ds), sum(ds)).denominator == 1)
        for k in (0, 1, 2, 5):
            assert P(n, f"sigma_k(k={k})") == sum(d**k for d in ds)
        sq = max(d for d in ds if math.isqrt(d) ** 2 == d)
        assert P(n, "largest_square_divisor") == sq and P(n, "squarefree_part") == n // sq
        for k in (2, 3, 4):
            assert P(n, f"is_kfree(k={k})") == (not any(n % b**k == 0 for b in range(2, n + 1)))
        ps = [q for q in ds if len(divs(q)) == 2]
        assert P(n, "is_powerful") == all(n % (q * q) == 0 for q in ps)
        assert P(n, "dedekind_psi") == n * math.prod(Fraction(q + 1, q) for q in ps)


def test_jordan_by_brute_force():
    for n in range(1, 40):
        assert P(n, "jordan_totient(k=1)") == P(n, "euler_phi")
        assert P(n, "jordan_totient") == sum(1 for a in range(1, n + 1) for b in range(1, n + 1) if math.gcd(a, b, n) == 1)


def test_sums_of_squares_by_brute_force():
    s = range(-16, 17)
    for n in range(0, N):
        ways = sum(1 for a in s for b in s if a * a + b * b == n)
        assert P(n, "r2") == ways and P(n, "is_sum_of_two_squares") == (ways > 0), n
        assert P(n, "is_sum_of_three_squares") == any(
            a * a + b * b + c * c == n for a in range(16) for b in range(16) for c in range(16)), n


def test_known_values_and_edges():
    assert [P(n, "abelian_group_count") for n in (1, 4, 8, 16, 32, 64, 72)] == [1, 2, 3, 5, 7, 11, 6]
    assert [P(n, "liouville") for n in range(1, 13)] == [1, -1, -1, 1, -1, 1, -1, -1, 1, 1, -1, -1]
    assert [n for n in range(1, 700) if P(n, "is_harmonic")] == [1, 6, 28, 140, 270, 496, 672]
    assert P(28, "abundancy_index") == 2 and isinstance(P(28, "abundancy_index"), int)
    assert P(10, "abundancy_index") == Fraction(9, 5)
    for c in (561, 1105, 1729):
        assert (c - 1) % P(c, "carmichael_lambda") == 0
    assert P(2**127 - 1, "carmichael_lambda") == 2**127 - 2
    for ref in ("carmichael_lambda", "abundancy_index", "is_powerful", "sigma_k"):
        assert is_error(P(0, ref)) and is_error(P(-6, ref))
    assert P(-1, "r2") == 0 and P(-1, "is_sum_of_two_squares") is False


@pytest.mark.parametrize("ref", ["is_kfree(k=1)", "jordan_totient(k=0)", "sigma_k(k=-1)"])
def test_parameter_ranges(ref):
    with pytest.raises(ValueError):
        REGISTRY.parse_ref("integer", ref)


def test_every_property_is_documented():
    import numlab.modules.arith_multiplicative as m

    for p in REGISTRY.props["integer"].values():
        if p.func.__module__ == m.__name__:
            d = default_doc("integer", p.name)
            assert d["summary"] and d["meaning"] and d["calculation"] and d["oeis"].startswith("A"), p.name
