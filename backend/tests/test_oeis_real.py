"""Ranking regression against the real downloaded OEIS index (skipped when it isn't installed)."""

import gmpy2
import pytest
import sympy

from numlab import oeis
from numlab.settings import DEFAULT_DATA_DIR

pytestmark = pytest.mark.skipif(not oeis.status(DEFAULT_DATA_DIR)["installed"], reason="real OEIS data not installed")


def _collatz(n):
    out = [n]
    while n != 1:
        n = n // 2 if n % 2 == 0 else 3 * n + 1
        out.append(n)
    return out


CASES = {
    "A000040": list(sympy.primerange(2, 10_000)),
    "A001097": [p for p in sympy.primerange(2, 10_000) if sympy.isprime(p - 2) or sympy.isprime(p + 2)],
    "A000045": [int(gmpy2.fib(n)) for n in range(300)],
    "A016777": list(range(1, 200, 3)),
    "A001597": sorted({m**k for m in range(1, 71) for k in range(2, 13) if m**k <= 5000}),
    "A008884": _collatz(27),
    "A002144": [p for p in sympy.primerange(2, 20_000) if p % 4 == 1],
}


@pytest.mark.parametrize("expected", list(CASES))
def test_top_match(expected):
    assert oeis.match(DEFAULT_DATA_DIR, CASES[expected])["results"][0]["anum"] == expected
