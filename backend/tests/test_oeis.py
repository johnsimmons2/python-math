"""OEIS matching against a small fixture shaped like stripped.gz / names.gz (no network)."""

import gzip

import pytest
import sympy

from numlab import oeis

PRIMES = list(sympy.primerange(2, 180))[:40]
TWIN = [p for p in sympy.primerange(2, 240) if sympy.isprime(p - 2) or sympy.isprime(p + 2)][:30]
FIB = [0, 1]
while len(FIB) < 35:
    FIB.append(FIB[-1] + FIB[-2])

FIXTURE = {
    27: ("The positive integers.", list(range(1, 61))),
    40: ("The prime numbers.", PRIMES),
    45: ("Fibonacci numbers.", FIB),
    290: ("The squares.", [n * n for n in range(41)]),
    1223: ("Prime gaps.", [b - a for a, b in zip(PRIMES, PRIMES[1:])]),
    1097: ("Twin primes.", TWIN),
    5843: ("The nonnegative even numbers.", list(range(0, 82, 2))),
    8578: ("Prime numbers at the beginning of the 20th century (today 1 is no longer regarded as a prime).", [1] + PRIMES[:39]),
}


def write_fixture(data_dir):
    d = oeis.oeis_dir(data_dir)
    with gzip.open(d / "stripped.gz", "wt") as f:
        f.write("# OEIS Sequence Data (fixture)\n")
        for a, (_, terms) in sorted(FIXTURE.items()):
            f.write(f"A{a:06d} ," + ",".join(map(str, terms)) + ",\n")
    with gzip.open(d / "names.gz", "wt") as f:
        f.write("# OEIS Sequence Names (fixture)\n")
        for a, (name, _) in sorted(FIXTURE.items()):
            f.write(f"A{a:06d} {name}\n")


@pytest.fixture(scope="module")
def data_dir(tmp_path_factory):
    d = tmp_path_factory.mktemp("oeisdata")
    write_fixture(d)
    meta = oeis.build_index(d)
    assert meta["sequences"] == len(FIXTURE)
    return d


def top(res, n=5):
    return [(r["anum"], r["kind"], r["variant"]) for r in res["results"][:n]]


def test_long_set_matches_short_stored_prefix(data_dir):
    S = list(sympy.primerange(2, 10_000))  # 1,229 items vs 40 stored terms
    res = oeis.match(data_dir, S)
    first = res["results"][0]
    assert first["anum"] == "A000040" and first["kind"] in ("aligned", "same-values")
    assert first["coverage"]["unchecked"] == len(S) - 40  # honest about what could be verified
    names = [r["anum"] for r in res["results"]]
    assert "A008578" in names and names.index("A008578") > names.index("A000040")


def test_subset_and_specific_match(data_dir):
    S = [p for p in sympy.primerange(2, 10_000) if sympy.isprime(p - 2) or sympy.isprime(p + 2)]
    res = oeis.match(data_dir, S)
    assert res["results"][0]["anum"] == "A001097"
    rel = {r["anum"]: r for r in res["results"]}
    assert rel["A000040"]["kind"] == "subset"  # twin primes ⊂ primes within the stored range
    assert res["results"][0]["coverage"]["unchecked"] == len(S) - 30  # values beyond 227 can't be checked offline
    assert all(r["score"] > 0 for r in res["results"])


def test_transforms(data_dir):
    doubled = oeis.match(data_dir, [2 * n * n for n in range(1, 300)])
    assert ("A000290", "aligned", "divided by 2") in [(r["anum"], r["kind"], r["variant"]) for r in doubled["results"]]
    gaps = oeis.match(data_dir, list(sympy.primerange(2, 5000)))
    assert any(r["anum"] == "A001223" and r["variant"] == "first differences" for r in gaps["results"])


def test_partial_match_reports_first_difference(data_dir):
    S = PRIMES[:20] + [999, 1000, 1001]
    r = next(r for r in oeis.match(data_dir, S)["results"] if r["anum"] == "A000040")
    assert r["alignment"]["run"] == 20 and r["alignment"]["first_bad"]["yours"] == 999


def test_short_and_uninformative_queries_do_not_crash(data_dir):
    assert oeis.match(data_dir, [1, 2])["results"] == []
    oeis.match(data_dir, list(range(1, 200)))


def test_sequence_lookup(data_dir):
    s = oeis.sequence(data_dir, oeis.parse_anum("https://oeis.org/A000045"))
    assert s["anum"] == "A000045" and s["terms"][:8] == [0, 1, 1, 2, 3, 5, 8, 13] and s["name"] == "Fibonacci numbers."
    with pytest.raises(KeyError):
        oeis.sequence(data_dir, 999999)
