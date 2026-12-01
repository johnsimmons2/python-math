"""Milestone 4 properties, checked against definitions by brute force and literal known terms."""

import math

import pytest

from numlab.core.registry import REGISTRY, Resolver, default_doc, is_error
from numlab.modules import load_all

load_all()
N = 220


def P(n, ref):
    return Resolver(REGISTRY, "integer", n).get_ref(ref)


def prime(n):
    return n > 1 and all(n % d for d in range(2, math.isqrt(n) + 1))


PRIMES = {n for n in range(21000) if prime(n)}


def true_for(ref, hi, lo=-5):
    return [n for n in range(lo, hi) if P(n, ref) is True]


def test_orders_and_roots_by_brute_force():
    for n in range(1, N):
        units = {a % n for a in range(1, n + 1) if math.gcd(a, n) == 1}
        for a in (2, 3, 10, 221):
            got = P(n, f"multiplicative_order(a={a})")
            if math.gcd(a, n) != 1:
                assert is_error(got) and got["kind"] == "guard"
            else:
                assert got == next(m for m in range(1, n + 1) if pow(a, m, n) == 1 % n), (n, a)
        roots = [g for g in range(n) if {pow(g, k, n) for k in range(1, n + 1)} == units]
        got = P(n, "primitive_root")
        assert is_error(got) if not roots else got == roots[0], n


def test_decimal_period_and_reptend():
    def period(n, b=10):
        seen, x = {}, 1 % n
        while x not in seen:
            seen[x] = len(seen)
            x = x * b % n
        return len(seen) - seen[x]

    for n in range(1, N):
        if math.gcd(n, 10) == 1:
            assert P(n, "multiplicative_order") == period(n)
    assert true_for("is_full_reptend_prime", N) == [p for p in range(N) if p in PRIMES and 10 % p and period(p) == p - 1]
    assert true_for("is_full_reptend_prime(base=2)", N) == [p for p in range(3, N) if p in PRIMES and period(p, 2) == p - 1]
    big = 10**40 + 121  # needs the factorization of p − 1
    assert P(big, "is_prime") and pow(10, P(big, "multiplicative_order"), big) == 1


def test_residues_by_brute_force():
    for n in range(1, N):
        squares = {x * x % n for x in range(n)}
        assert P(n, "quadratic_residue_count") == len(squares), n
        for a in (-1, 2, 5, 15):
            got = P(n, f"legendre(a={a})")
            if n not in PRIMES or n == 2:
                assert is_error(got)
            else:
                assert got == (0 if a % n == 0 else 1 if a % n in squares else -1)


def test_digits_in_base():
    for n in (0, 1, 7, 255, 10**30 + 7, -50, 3**200):
        for b in (2, 3, 10, 16, 61, 1000, 10**50):
            ds = P(n, f"digits_in_base(b={b})")
            assert sum(d * b**i for i, d in enumerate(reversed(ds))) == abs(n)
            assert all(0 <= d < b for d in ds) and (ds[0] != 0 or ds == [0])
            assert P(n, f"digit_sum_base(b={b})") == sum(ds)
    assert P(10**50, "digits_in_base(b=10)") == [1] + [0] * 50
    assert P(2**20_000 - 1, "digits_in_base") == [1] * 20_000
    assert P(2**20_000, "digits_in_base")["kind"] == "limit"
    assert P(10**200_000, "digit_sum_base(b=7)") % 6 == pow(10, 200_000, 6)


def test_gaps_and_index():
    ps = sorted(PRIMES)
    assert [P(p, "next_prime_gap") for p in ps[:50]] == [b - a for a, b in zip(ps[:50], ps[1:])]
    assert [P(p, "prev_prime_gap") for p in ps[1:50]] == [b - a for a, b in zip(ps, ps[1:50])]
    assert [P(p, "prime_index") for p in ps[:50]] == list(range(1, 51))
    assert (P(24, "next_prime_gap"), P(24, "prev_prime_gap")) == (5, 1)
    assert is_error(P(2, "prev_prime_gap")) and is_error(P(9, "prime_index"))
    assert P(10**15 + 37, "prime_index")["kind"] == "limit"


def test_prime_families_by_definition():
    H = 2000
    pr = [p for p in range(H) if p in PRIMES]

    def omega(n):
        return sum(1 for d in range(2, n + 1) for k in range(1, 12) if d in PRIMES and n % d**k == 0) if n < 2100 else None

    checks = {
        "is_sophie_germain": lambda p: 2 * p + 1 in PRIMES,
        "is_safe_prime": lambda p: p % 2 and (p - 1) // 2 in PRIMES,
        "is_cousin_prime": lambda p: p - 4 in PRIMES or p + 4 in PRIMES,
        "is_sexy_prime": lambda p: p - 6 in PRIMES or p + 6 in PRIMES,
        "is_pythagorean_prime": lambda p: any(math.isqrt(p * p - a * a) ** 2 == p * p - a * a for a in range(1, p)),
        "is_emirp": lambda p: int(str(p)[::-1]) in PRIMES and str(p) != str(p)[::-1],
        "is_palindromic_prime": lambda p: str(p) == str(p)[::-1],
        "is_circular_prime": lambda p: all(prime(int(str(p)[i:] + str(p)[:i])) for i in range(len(str(p)))),
        "is_chen_prime": lambda p: omega(p + 2) in (1, 2),
    }
    for ref, f in checks.items():
        assert true_for(ref, H) == [p for p in pr if f(p)], ref


def test_chen_factors_large_cofactor():
    assert P(41 * 43 - 2, "is_chen_prime") is prime(41 * 43 - 2)  # 1761 = 3·587
    for p in (10007, 19991):
        m, k = p + 2, 0
        for d in range(2, m + 1):
            while m % d == 0:
                m, k = m // d, k + 1
        assert P(p, "is_chen_prime") == (p in PRIMES and k <= 2)


def test_pseudoprimes():
    def strong(n, b):
        s, d = 0, n - 1
        while d % 2 == 0:
            s, d = s + 1, d // 2
        return pow(b, d, n) == 1 or any(pow(b, d << i, n) == n - 1 for i in range(s))

    for b in (2, 3, 15):
        comp = [n for n in range(4, 9000) if n not in PRIMES]
        assert true_for(f"is_fermat_pseudoprime(base={b})", 9000) == [n for n in comp if pow(b, n - 1, n) == 1]
        assert true_for(f"is_strong_pseudoprime(base={b})", 9000) == [n for n in comp if n % 2 and strong(n, b)]
    assert true_for("is_fermat_pseudoprime", 1800) == [341, 561, 645, 1105, 1387, 1729]
    assert true_for("is_strong_pseudoprime", 5000) == [2047, 3277, 4033, 4681]
    assert true_for("is_wieferich", 4000) == [1093, 3511]


BOOLS = [p.name for p in REGISTRY.props["integer"].values()
         if p.func.__module__ == "numlab.modules.arith_primes" and p.result_type == "bool"]


@pytest.mark.parametrize("name", BOOLS)
def test_flags_are_plain_bools(name):
    for n in (-7, -1, 0, 1, 2, 3, 4, 341, 2**89 - 1, 10**30):
        assert type(P(n, name)) is bool, (name, n)


@pytest.mark.parametrize("ref", ["multiplicative_order(a=1)", "digits_in_base(b=1)", "digit_sum_base(b=0)",
                                 "is_fermat_pseudoprime(base=1)", "legendre(a=1/2)"])
def test_parameter_ranges(ref):
    with pytest.raises(ValueError):
        REGISTRY.parse_ref("integer", ref)


def test_every_property_is_documented():
    import numlab.modules.arith_modular as a
    import numlab.modules.arith_primes as b

    ps = [p for p in REGISTRY.props["integer"].values() if p.func.__module__ in (a.__name__, b.__name__)]
    assert len(ps) == 22
    for p in ps:
        d = default_doc("integer", p.name)
        assert d["summary"] and d["meaning"] and d["calculation"] and d["oeis"].startswith("A"), p.name
