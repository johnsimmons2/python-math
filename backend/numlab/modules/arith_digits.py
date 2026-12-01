"""Milestone 5 integer properties: decimal digits and recreational number families.

Digit properties of a negative number are those of |n|; the number families are positive."""

from __future__ import annotations

import gmpy2

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import LimitError, Param, prop, setting
from numlab.engine.context import tick
from numlab.modules.arith_modular import DIGIT_LIST_MAX

G = "Digits"

KAPREKAR_DIGITS = setting("guards.kaprekar_max_digits", "int", 2_000, min=1, max=10**6, unit="digits",
                          label="Kaprekar check: max digits", description="Largest number of digits for which the Kaprekar test runs (it tries every way to split n²).")


def _digits(n: int) -> str:
    return gmpy2.digits(abs(n))


def digit_product_of(n: int) -> int:
    s = _digits(n)
    if "0" in s:
        return 0
    out = 1
    for d in range(2, 10):
        out *= d ** s.count(str(d))
    return out


def _sum(n: int) -> int:
    s = _digits(n)
    return sum(d * s.count(str(d)) for d in range(1, 10))


# =============================================================================== digits
@prop("integer", result_type="int", cost="trivial", group=G, label="digit product")
def digit_product(n, r):
    """Product of the decimal digits."""
    return digit_product_of(n)


@prop("integer", result_type="int", cost="trivial", group=G, label="digit reversal")
def digit_reverse(n, r):
    """The decimal digits read backwards (leading zeros dropped)."""
    return int(gmpy2.mpz(_digits(n)[::-1], 10))


@prop("integer", result_type="int", cost="trivial", group=G, label="distinct digits")
def distinct_digit_count(n, r):
    """How many different decimal digits occur."""
    return len(set(_digits(n)))


@prop("integer", result_type="int", cost="trivial", group=G, label="additive persistence",
      trajectory={"sequence": "digit_sum_chain", "param": "start", "label": "digit-sum chain"})
def additive_persistence(n, r):
    """How many times digits must be summed to reach a single digit."""
    n, k = abs(n), 0
    while n > 9:
        n, k = _sum(n), k + 1
    return k


@prop("integer", result_type="int", cost="trivial", group=G, label="multiplicative persistence",
      trajectory={"sequence": "digit_product_chain", "param": "start", "label": "digit-product chain"})
def multiplicative_persistence(n, r):
    """How many times digits must be multiplied to reach a single digit."""
    n, k = abs(n), 0
    while n > 9:
        n, k = digit_product_of(n), k + 1
        tick()
    return k


@prop("integer", result_type="bool", cost="trivial", group=G, label="pandigital")
def is_pandigital(n, r):
    """Every decimal digit 0–9 occurs at least once."""
    return n > 0 and len(set(_digits(n))) == 10


# =============================================================================== number families
@prop("integer", result_type="bool", cost="trivial", group=G, label="Harshad (base {base})", uses=["digit_sum_base"],
      params=[Param("base", "int", default=10, min=2, max=10**100, label="base")])
def is_harshad(n, r, *, base):
    """Positive and divisible by the sum of its digits in this base."""
    if n < 1:
        return False
    return n % (_sum(n) if base == 10 else r.get("digit_sum_base", b=base)) == 0


@prop("integer", result_type="bool", cost="moderate", group=G, label="Smith", deps=["is_prime", "factorization"])
def is_smith(n, r):
    """Composite, with digit sum equal to the digit sums of its prime factors added up."""
    if n < 4 or r.is_prime:
        return False
    return _sum(n) == sum(e * _sum(q) for q, e in r.factorization)


@prop("integer", result_type="bool", cost="trivial", group=G, label="automorphic")
def is_automorphic(n, r):
    """n² ends in the digits of n."""
    if n < 0 or n % 10 not in (0, 1, 5, 6):  # only these last digits survive squaring
        return False
    return (n * n - n) % 10 ** len(_digits(n)) == 0


@prop("integer", result_type="bool", cost="cheap", group=G, label="Kaprekar")
def is_kaprekar(n, r):
    """n² can be split into two parts that add up to n (powers of ten excluded)."""
    if n == 1:
        return True
    if n < 1 or n % 9 not in (0, 1):
        return False  # q·10^m + r ≡ q + r (mod 9), so n² ≡ n
    s = _digits(n)
    if len(s) > KAPREKAR_DIGITS.value:
        raise LimitError(f"{len(s):,} digits; the limit is {KAPREKAR_DIGITS.value:,} (Options → Size guards → Kaprekar check: max digits)")
    sq = n * n
    total = len(_digits(sq))
    for m in range(total - len(s), total):
        q, rest = divmod(sq, 10**m)
        if q + rest == n:
            return rest > 0
        tick()
    return False


@prop("integer", result_type="bool", cost="trivial", group=G, label="happy")
def is_happy(n, r):
    """Repeatedly summing the squares of the digits reaches 1."""
    if n < 1:
        return False
    while n > 6:  # every unhappy number reaches 4
        s = _digits(n)
        n = sum(d * d * s.count(str(d)) for d in range(1, 10))
    return n == 1


@prop("integer", result_type="int_list", cost="cheap", group=G, label="Zeckendorf representation")
def zeckendorf(n, r):
    """The distinct, non-consecutive Fibonacci numbers that add up to |n|, largest first."""
    n = abs(n)
    cap = DIGIT_LIST_MAX.value
    if n.bit_length() > cap:
        raise LimitError(f"{n.bit_length():,} bits; the limit is {cap:,} (Options → Size guards → Digit list cap)")
    a, b = 1, 2  # consecutive Fibonacci numbers
    while b <= n:
        a, b = b, a + b
    out = []
    while n:
        if a <= n:
            out.append(a)
            n -= a
        a, b = b - a, a
    tick()
    return out
