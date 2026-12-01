"""Milestone 5 integer properties: iterated maps and continued fractions of √n.

Limits that decide a result are parameters whose defaults come from Options → Iteration limits.
Each limit is part of the cached instance, so results under different limits never mix."""

from __future__ import annotations

import functools
import math

import flint
import gmpy2

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import GuardError, LimitError, Param, prop, setting
from numlab.engine.context import Ticker, tick
from numlab.modules.number_theory import _positive, collatz_limit

G = "Dynamics"
RAISE = "(add a larger value here, or change Options → Iteration limits)"

setting("limits.aliquot_max_steps", "int", 500, min=1, max=10**6, unit="steps", label="Aliquot: max steps",
        description="An aliquot sequence is followed for at most this many steps before its fate is reported as unknown.")
setting("limits.aliquot_max_term_digits", "int", 60, min=1, max=200, unit="digits", label="Aliquot: max term size",
        description="Every step factors the current term. The sequence is given up when a term has more digits than this; above about 70 digits a single step can take minutes.")
setting("limits.lychrel_max_steps", "int", 500, min=1, max=10**5, unit="steps", label="Reverse-and-add: max steps",
        description="Reverse-and-add is given up after this many steps (196 is not known to ever reach a palindrome).")
setting("limits.sqrt_cf_max_period", "int", 1_000_000, min=1, max=10**9, unit="terms", label="√n continued fraction: max period",
        description="The period of the continued fraction of √n is searched up to this length; it grows roughly like √n. Reduced in proportion above about 300 digits.")
setting("limits.pell_max_period", "int", 20_000, min=1, max=10**7, unit="terms", label="Pell equation: max period",
        description="The Pell equation is solved when the period of √n is at most this. The solution has roughly half as many digits as the period has terms.")
LYCHREL_DIGITS = setting("guards.lychrel_max_digits", "int", 10_000, min=1, max=10**7, unit="digits", label="Reverse-and-add: max digits",
                         description="Largest number of digits for which reverse-and-add starts.")

ALIQUOT = [
    Param("max_steps", "int", default=setting("limits.aliquot_max_steps"), min=1, max=10**6, label="max steps"),
    Param("max_term_digits", "int", default=setting("limits.aliquot_max_term_digits"), min=1, max=200, label="max term size",
          description="Terms with more digits than this are not factored."),
]


# =============================================================================== Collatz
@prop("integer", result_type="int", cost="moderate", group=G, label="Collatz peak",
      trajectory={"sequence": "collatz", "param": "start", "label": "Collatz trajectory"})
def collatz_peak(n, r):
    """Largest value reached by n → n/2 or 3n+1 before 1."""
    _positive(n, "the Collatz peak")
    peak, steps, t = n, 0, Ticker(1024)
    while n != 1:
        if n & 1:
            n = 3 * n + 1
            if n > peak:
                peak = n
        else:
            n >>= 1
        steps += 1
        collatz_limit(steps)
        t()
    return peak


@prop("integer", result_type="int", cost="moderate", group=G, label="Collatz dropping time")
def collatz_stopping_time(n, r):
    """Steps of n → n/2 or 3n+1 until the value is first below n (0 for n = 1)."""
    _positive(n, "the Collatz dropping time")
    x, steps, t = n, 0, Ticker(1024)
    while x >= n and x != 1:
        x = 3 * x + 1 if x & 1 else x >> 1
        steps += 1
        collatz_limit(steps)
        t()
    return steps


# =============================================================================== aliquot sequences
def aliquot_step(n: int) -> int:
    """s(n), the sum of the proper divisors; 0 for n ≤ 1."""
    if n <= 1:
        return 0
    s = 1
    for q, e in flint.fmpz(n).factor():
        q, e = int(q), int(e)
        s *= (q ** (e + 1) - 1) // (q - 1)
    tick()
    return s - n


@functools.lru_cache(maxsize=256)
def aliquot_path(n: int, max_steps: int, max_term_digits: int) -> tuple[tuple[int, ...], str]:
    """(terms, why it ended): "zero", "cycle" (the last term repeats an earlier one), "steps" or "digits"."""
    cap = 10**max_term_digits
    out, seen = [n], {n}
    while out[-1] != 0:
        if out[-1] >= cap:
            return tuple(out), "digits"
        if len(out) > max_steps:
            return tuple(out), "steps"
        tick()
        out.append(aliquot_step(out[-1]))
        if out[-1] in seen:
            return tuple(out), "cycle"
        seen.add(out[-1])
    return tuple(out), "zero"


ALIQUOT_LINK = {"sequence": "aliquot", "param": "start", "label": "aliquot sequence"}


@prop("integer", result_type="enum", cost="expensive", group=G, label="aliquot fate", params=ALIQUOT, trajectory=ALIQUOT_LINK)
def aliquot_kind(n, r, *, max_steps, max_term_digits):
    """How the aliquot sequence of n ends."""
    _positive(n, "the aliquot sequence")
    terms, end = aliquot_path(n, max_steps, max_term_digits)
    if end == "zero":
        return "terminating"
    if end != "cycle":
        return "unknown"
    first = terms.index(terms[-1])
    length = len(terms) - 1 - first
    if first == 0:
        return {1: "perfect", 2: "amicable"}.get(length, "sociable")
    return {1: "aspiring", 2: "reaches an amicable pair"}.get(length, "reaches a sociable cycle")


@prop("integer", result_type="int", cost="expensive", group=G, label="aliquot length", params=ALIQUOT, trajectory=ALIQUOT_LINK)
def aliquot_length(n, r, *, max_steps, max_term_digits):
    """Number of different terms in the aliquot sequence of n, counting n itself and the final 0."""
    _positive(n, "the aliquot sequence")
    terms, end = aliquot_path(n, max_steps, max_term_digits)
    if end in ("steps", "digits"):
        steps, size = len(terms) - 1, len(gmpy2.digits(terms[-1]))
        why = f"{max_term_digits:,} digits" if end == "digits" else f"{max_steps:,} steps"
        raise GuardError(f"unknown: still running after {steps:,} steps, where the term has {size:,} digits; the limit is {why} {RAISE}")
    return len(terms) - (end == "cycle")


@prop("integer", result_type="int", cost="moderate", group=G, label="amicable partner", deps=["aliquot_sum"])
def amicable_partner(n, r):
    """The other number of an amicable pair: each is the sum of the other's proper divisors."""
    m = r.aliquot_sum
    if m == n or m < 2 or aliquot_step(m) != n:
        raise GuardError("not amicable")
    return m


# =============================================================================== reverse and add
@prop("integer", result_type="int", cost="moderate", group=G, label="reverse-and-add steps",
      params=[Param("max_steps", "int", default=setting("limits.lychrel_max_steps"), min=1, max=10**5, label="max steps")])
def lychrel_steps(n, r, *, max_steps):
    """Steps of n → n + (n reversed) until a palindrome (0 if n already is one)."""
    if n < 0:
        raise GuardError("reverse-and-add is defined for n ≥ 0")
    x = gmpy2.mpz(n)
    s = gmpy2.digits(x)
    if len(s) > LYCHREL_DIGITS.value:
        raise LimitError(f"{len(s):,} digits; the limit is {LYCHREL_DIGITS.value:,} (Options → Size guards → Reverse-and-add: max digits)")
    steps = 0
    while s != s[::-1]:
        if steps == max_steps:
            raise GuardError(f"no palindrome after {steps:,} steps, where the number has {len(s):,} digits {RAISE}")
        x += gmpy2.mpz(s[::-1], 10)
        s = gmpy2.digits(x)
        steps += 1
        tick()
    return steps


# =============================================================================== continued fraction of √n
def _sqrt_cf(n: int, max_terms: int):
    """Partial quotients of √n after the first, for one whole period (n not a square)."""
    a0 = math.isqrt(n)
    m, d, a = 0, 1, a0
    if n.bit_length() > 1024:  # each term costs more: keep the total work comparable
        max_terms = min(max_terms, max(100, max_terms * 1024 // n.bit_length()))
    t = Ticker(1024)
    for _ in range(max_terms):
        m = d * a - m
        d = (n - m * m) // d
        a = (a0 + m) // d
        yield a
        t()
        if a == 2 * a0:
            return
    raise GuardError(f"the period of √n is longer than {max_terms:,} terms {RAISE}")


@prop("integer", result_type="int", cost="expensive", group=G, label="period of √n (continued fraction)",
      params=[Param("max_period", "int", default=setting("limits.sqrt_cf_max_period"), min=1, max=10**9, label="max period")])
def sqrt_cf_period(n, r, *, max_period):
    """Length of the repeating part of the continued fraction of √n (0 if n is a square)."""
    if n < 0:
        raise GuardError("√n is real for n ≥ 0")
    if gmpy2.is_square(n):
        return 0
    return sum(1 for _ in _sqrt_cf(n, max_period))


@prop("integer", result_type="int_list", cost="expensive", group=G, label="Pell solution [x, y]",
      params=[Param("max_period", "int", default=setting("limits.pell_max_period"), min=1, max=10**7, label="max period")])
def pell_solution(n, r, *, max_period):
    """Smallest x, y ≥ 1 with x² − n·y² = 1."""
    if n < 1 or gmpy2.is_square(n):
        raise GuardError("x² − n·y² = 1 has no solution with y ≥ 1 when n is a square or not positive")
    # the convergent p/q of √n just before the period repeats solves p² − n·q² = ±1
    p0, p, q0, q = gmpy2.mpz(1), gmpy2.mpz(math.isqrt(n)), gmpy2.mpz(0), gmpy2.mpz(1)
    period = 0
    x, y = p, q
    for a in _sqrt_cf(n, max_period):
        period += 1
        x, y = p, q
        p0, p = p, a * p + p0
        q0, q = q, a * q + q0
    if period % 2:  # the sign is −1; squaring x + y√n fixes it
        x, y = x * x + n * y * y, 2 * x * y
    return [int(x), int(y)]
