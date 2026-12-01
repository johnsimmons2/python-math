"""Milestone 6: combinatorial properties and record sequences, checked by brute force."""

import math

import numpy as np
import pytest

from numlab.core import settings as opts
from numlab.core.registry import REGISTRY, Resolver, default_doc, is_error
from numlab.modules import load_all, records
from numlab.store import aliquot, primes

load_all()


def P(n, ref):
    return Resolver(REGISTRY, "integer", n).get_ref(ref)


def true_for(ref, hi, lo=-3):
    return [n for n in range(lo, hi) if P(n, ref) is True]


def divisors(n):
    return [d for d in range(1, n + 1) if n % d == 0]


# =============================================================================== properties
def test_partitions_by_counting():
    N = 400
    p, q = [1] + [0] * N, [1] + [0] * N
    for k in range(1, N + 1):
        for i in range(k, N + 1):
            p[i] += p[i - k]
        for i in range(N, k - 1, -1):
            q[i] += q[i - k]
    assert [P(n, "partition_count") for n in range(N + 1)] == p
    assert [P(n, "distinct_partition_count") for n in range(N + 1)] == q
    assert is_error(P(-1, "partition_count")) and is_error(P(-1, "distinct_partition_count"))
    assert P(5 * 1234 + 4, "partition_count") % 5 == 0 and P(7 * 1000 + 5, "partition_count") % 7 == 0
    assert P(100_001, "partition_count")["kind"] == "limit"


def test_goldbach_by_counting():
    ps = {n for n in range(2, 1300) if all(n % d for d in range(2, math.isqrt(n) + 1))}
    for n in range(-2, 1300):
        assert P(n, "goldbach_partitions") == sum(1 for a in ps if a <= n - a and n - a in ps), n
    assert P(1_000_000, "goldbach_partitions") == 5402  # beyond the first sieve
    assert P(10, "goldbach_partitions") == 2
    assert P(10**7 + 2, "goldbach_partitions")["kind"] == "limit"
    assert P(10**20 + 41, "goldbach_partitions") in (0, 1)  # odd: no sieve needed


def test_goldbach_sieve_edges():
    import numlab.modules.arith_combinatorial as m

    m._mark = np.zeros(0, np.bool_)
    old = opts.get("guards.goldbach_max_n")
    try:
        opts.apply({"guards.goldbach_max_n": 100_000})
        assert P(100_000, "goldbach_partitions") == 810
        assert P(100_002, "goldbach_partitions")["kind"] == "limit"
    finally:
        opts.apply({"guards.goldbach_max_n": old})
        m._mark = np.zeros(0, np.bool_)


def test_figurate_numbers():
    H = 5000
    for s in (3, 4, 5, 6, 7, 12, 101):
        assert true_for(f"is_polygonal(s={s})", H) == sorted({((s - 2) * k * k - (s - 4) * k) // 2 for k in range(H)} & set(range(H))), s
        assert true_for(f"is_centered_polygonal(s={s})", H) == sorted({s * k * (k + 1) // 2 + 1 for k in range(H)} & set(range(H))), s
    assert true_for("is_polygonal(s=3)", 500) == true_for("is_triangular", 500)
    assert true_for("is_tetrahedral", H) == sorted({k * (k + 1) * (k + 2) // 6 for k in range(60)} & set(range(H)))
    assert true_for("is_star_number", H) == [6 * k * (k - 1) + 1 for k in range(1, 60) if 6 * k * (k - 1) + 1 < H]
    k = 10**40 + 3
    big = k * (k + 1) * (k + 2) // 6
    assert P(big, "is_tetrahedral") is True and P(big + 1, "is_tetrahedral") is False
    assert P(k * (3 * k - 1) // 2, "is_polygonal") is True
    for ref in ("is_polygonal", "is_tetrahedral", "is_star_number", "is_centered_polygonal"):
        for n in (-5, 0, 1, 2, 12):
            assert type(P(n, ref)) is bool


# =============================================================================== live sequences
def terms(name, **params):
    return REGISTRY.sequences[name].generate(params)


def test_highly_composite_and_superabundant_by_scan():
    hc, sa, best_t, best_s = [], [], 0, (0, 1)
    for n in range(1, 60_000):
        # trial division is enough here
        m, t, s, d = n, 1, 1, 2
        while d * d <= m:
            e = 0
            while m % d == 0:
                m, e = m // d, e + 1
            if e:
                t, s = t * (e + 1), s * (d ** (e + 1) - 1) // (d - 1)
            d += 1
        if m > 1:
            t, s = t * 2, s * (m + 1)
        if t > best_t:
            hc.append(n)
            best_t = t
        if s * best_s[1] > best_s[0] * n:
            sa.append(n)
            best_s = (s, n)
    assert terms("highly_composite", count=len(hc)) == hc
    assert terms("superabundant", count=len(sa)) == sa
    long = terms("highly_composite", count=400)
    assert len(long) == 400 and long == sorted(long) and long[:100] == terms("highly_composite", count=100)
    assert 6746328388800 in long  # Ramanujan's missing one is 293318625600
    assert 293318625600 in long


def test_signature_representatives():
    def rep(n):
        exps, d = [], 2
        while n > 1:
            e = 0
            while n % d == 0:
                n, e = n // d, e + 1
            if e:
                exps.append(e)
            d += 1
        out = 1
        for q, e in zip((2, 3, 5, 7, 11, 13), sorted(exps, reverse=True)):
            out *= q**e
        return out

    scan = [n for n in range(1, 4000) if rep(n) == n]
    assert terms("signature_representatives", count=len(scan)) == scan
    t = terms("signature_representatives", count=5000)
    assert len(set(t)) == 5000 and t == sorted(t) and t[:1000] == terms("signature_representatives", count=1000)


# =============================================================================== s(n) store
def test_divisor_sum_sieve():
    got = aliquot.s_range(0, 3000)
    assert got.dtype == np.uint32 and got[0] == 0 and got[1] == 0
    assert all(int(got[n]) == sum(divisors(n)) - n for n in range(1, 3000))
    lo = 10**9 - 2000
    seg = aliquot.s_range(lo, 10**9)
    for n in (lo, lo + 1, lo + 777, 10**9 - 1):
        assert int(seg[n - lo]) == P(n, "aliquot_sum")
    assert int(aliquot.s_range(735134400, 735134401)[0]) == P(735134400, "aliquot_sum") < 2**32  # the maximum up to 10^9
    a, b = aliquot.SEGMENT - 5, aliquot.SEGMENT + 5  # across a segment boundary
    assert [int(v) for v in aliquot.s_range(0, b)[a:]] == [P(n, "aliquot_sum") for n in range(a, b)]


def test_cycles():
    s = aliquot.s_range(0, 1_000_001)
    amicable = [n for c in aliquot.cycles(s, 2, 2) for n in c]
    assert amicable[:6] == [220, 284, 1184, 1210, 2620, 2924] and len(amicable) % 2 == 0
    assert sorted(n for n in amicable if n < 3000) == [n for n in range(2, 3000) if not is_error(P(n, "amicable_partner"))]
    sociable = aliquot.cycles(s, 3, 64)
    assert sociable[0] == [12496, 14288, 15472, 14536, 14264]
    assert len(sociable[1]) == 28 and sociable[1][0] == 14316 and max(sociable[1]) == 629072
    assert [c[0] for c in aliquot.cycles(s, 1, 1)] == [6, 28, 496, 8128]
    # a cycle that leaves the array is not reported
    assert aliquot.cycles(s[:284], 2, 2) == [] and aliquot.cycles(s[:285], 2, 2) == [[220, 284]]


def test_store_blocks(tmp_path, monkeypatch):
    monkeypatch.setattr(aliquot, "SPAN", 1000)
    assert aliquot.missing_blocks(tmp_path, 2500) == [0, 1, 2]
    for k in (0, 1, 2):
        aliquot.write_block(tmp_path, k)
    assert aliquot.missing_blocks(tmp_path, 2999) == [] and aliquot.missing_blocks(tmp_path, 3000) == [3]
    assert aliquot.load(tmp_path, 2500).tolist() == aliquot.s_range(0, 2501).tolist()


def test_record_prime_gaps(tmp_path, monkeypatch):
    monkeypatch.setattr(primes, "SPAN", 50_000)  # several blocks, so records cross their borders
    for k in range(9):
        primes.write_block(tmp_path, k)
    monkeypatch.setattr(records, "_data_dir", lambda: tmp_path)
    ps = [int(p) for p in primes.sieve_range(0, 450_000)]
    for upto in (3, 10, 100, 9551, 9587, 49_999, 50_000, 123_456, 400_000):
        want, best = [], 0
        for a, b in zip(ps, ps[1:]):
            if b > upto:
                break
            if b - a > best:
                best = b - a
                want.append(a)
        assert records._record_gaps(upto) == want, upto
    assert records._record_gaps(400_000)[:10] == [2, 3, 7, 23, 89, 113, 523, 887, 1129, 1327]
    assert (tmp_path / "seq" / "primes" / "gaps_000001.json").exists()


def test_every_property_is_documented():
    ps = [p for p in REGISTRY.props["integer"].values() if p.func.__module__ == "numlab.modules.arith_combinatorial"]
    assert len(ps) == 7
    for p in ps:
        d = default_doc("integer", p.name)
        assert d["summary"] and d["meaning"] and d["calculation"] and d["oeis"].startswith("A"), p.name


@pytest.mark.parametrize("ref", ["is_polygonal(s=2)", "is_centered_polygonal(s=0)"])
def test_parameter_ranges(ref):
    with pytest.raises(ValueError):
        REGISTRY.parse_ref("integer", ref)
