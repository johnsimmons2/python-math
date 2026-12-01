"""Milestone 6 integer properties: partitions, Goldbach decompositions and figurate numbers."""

from __future__ import annotations

import math

import gmpy2
import numpy as np

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import GuardError, LimitError, Param, prop, setting
from numlab.engine.context import Ticker, tick

G = "Combinatorial"
F = "Special forms"

PARTITION_MAX = setting("guards.partition_max_n", "int", 100_000, min=1, max=10**8, label="Partitions: largest n",
                        description="Partitions are counted for n up to this value; p(n) has roughly 1.1·√n digits.")
GOLDBACH_MAX = setting("guards.goldbach_max_n", "int", 10**7, min=100, max=10**9, label="Goldbach: largest n",
                       description="Goldbach decompositions are counted for n up to this value. Each worker keeps one byte of memory per number up to the largest n asked for.")


def _limit(n: int, s, label: str):
    if n > s.value:
        raise LimitError(f"n is too large; the limit is {s.value:,} (Options → Size guards → {label})")


# =============================================================================== partitions
def _p(n: int) -> int:
    from sympy import partition

    return int(partition(n))


@prop("integer", result_type="int", cost="moderate", group=G, label="partitions p(n)")
def partition_count(n, r):
    """Number of ways to write n as a sum of positive integers, ignoring order."""
    if n < 0:
        raise GuardError("partitions are counted for n ≥ 0")
    _limit(n, PARTITION_MAX, "Partitions: largest n")
    return _p(n)


@prop("integer", result_type="int", cost="moderate", group=G, label="partitions into distinct parts q(n)")
def distinct_partition_count(n, r):
    """Number of ways to write n as a sum of different positive integers, ignoring order."""
    if n < 0:
        raise GuardError("partitions are counted for n ≥ 0")
    _limit(n, PARTITION_MAX, "Partitions: largest n")
    # ∏(1 + x^k) = ∏(1 − x^2k) / ∏(1 − x^k), with Euler's pentagonal theorem for the numerator
    out, j = _p(n), 1
    while (g := j * (3 * j - 1)) <= n:
        t = _p(n - g)
        if g + 2 * j <= n:
            t += _p(n - g - 2 * j)
        out += -t if j % 2 else t
        j += 1
        tick()
    return out


# =============================================================================== Goldbach
_mark = np.zeros(0, np.bool_)


def _prime_marks(n: int) -> np.ndarray:
    """Boolean array covering 0..n; grows by doubling and is kept by the worker."""
    global _mark
    if len(_mark) <= n:
        from numlab.store.primes import sieve_range

        size = max(1 << 16, min(2 * n, GOLDBACH_MAX.value), n) + 1
        m = np.zeros(size, np.bool_)
        m[sieve_range(0, size, tick=lambda *a: tick()).astype(np.int64)] = True
        _mark = m
    return _mark


@prop("integer", result_type="int", cost="moderate", group=G, label="Goldbach partitions (n = p + q)")
def goldbach_partitions(n, r):
    """Number of ways to write n as a sum of two primes, ignoring order."""
    if n < 4:
        return 0
    if n % 2:  # one of the two primes must be 2
        return int(gmpy2.is_prime(n - 2))
    _limit(n, GOLDBACH_MAX, "Goldbach: largest n")
    m = _prime_marks(n)
    h = n // 2
    return int(np.count_nonzero(m[2 : h + 1] & m[h : n - 1][::-1]))


# =============================================================================== figurate numbers
@prop("integer", result_type="bool", cost="trivial", group=F, label="{s}-gonal",
      params=[Param("s", "int", default=5, min=3, max=10**9, label="sides",
                    description="s = 3 is triangular, 4 square, 5 pentagonal, 6 hexagonal.")])
def is_polygonal(n, r, *, s):
    """n = ((s − 2)k² − (s − 4)k)/2 for some k ≥ 0."""
    if n <= 0:
        return n == 0
    d = 8 * (s - 2) * n + (s - 4) ** 2
    root = math.isqrt(d)
    return root * root == d and (root + s - 4) % (2 * (s - 2)) == 0


@prop("integer", result_type="bool", cost="trivial", group=F, label="centered {s}-gonal",
      params=[Param("s", "int", default=6, min=3, max=10**9, label="sides",
                    description="A point surrounded by layers with s sides: 1, 1 + s, 1 + 3s, 1 + 6s, …")])
def is_centered_polygonal(n, r, *, s):
    """n = s·k(k + 1)/2 + 1 for some k ≥ 0."""
    if n < 1 or 2 * (n - 1) % s:
        return False
    m = 2 * (n - 1) // s
    k = math.isqrt(m)
    return k * (k + 1) == m


@prop("integer", result_type="bool", cost="trivial", group=F, label="tetrahedral")
def is_tetrahedral(n, r):
    """n = k(k + 1)(k + 2)/6 for some k ≥ 0."""
    if n <= 0:
        return n == 0
    k = int(gmpy2.iroot(gmpy2.mpz(6 * n), 3)[0])
    return any(j * (j + 1) * (j + 2) == 6 * n for j in (k - 1, k))


@prop("integer", result_type="bool", cost="trivial", group=F, label="star number", uses=["is_centered_polygonal"])
def is_star_number(n, r):
    """n = 6k(k − 1) + 1: the number of cells in a six-pointed star."""
    return r.get("is_centered_polygonal", s=12)
