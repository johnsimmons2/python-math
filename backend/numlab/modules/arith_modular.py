"""Milestone 4 integer properties: orders, primitive roots, residues and digits in other bases."""

from __future__ import annotations

import functools
import math

import flint
import gmpy2

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import GuardError, LimitError, Param, is_error, prop, setting
from numlab.engine.context import tick

G = "Modular"

DIGIT_LIST_MAX = setting("guards.digit_list_cap", "int", 20_000, min=1, max=10**7, unit="digits",
                         label="Digit list cap", description="Digits in a chosen base are listed only when there are at most this many.")


@functools.lru_cache(maxsize=4096)
def _prime_divisors(m: int) -> tuple[int, ...]:
    tick()
    out = tuple(sorted(int(q) for q, _ in flint.fmpz(m).factor()))
    tick()
    return out


def order_mod(a: int, factors) -> int:
    """Order of a modulo the number with these [prime, exponent] factors (a coprime to it)."""
    out = 1
    for q, e in factors:
        pe = q**e
        m = q ** (e - 1) * (q - 1)
        for s in {q, *_prime_divisors(q - 1)} if q > 2 else (2,):
            while m % s == 0 and pow(a, m // s, pe) == 1 % pe:
                m //= s
        out = math.lcm(out, m)
    return out


# =============================================================================== multiplicative group
# "expensive": for a prime n this factors n − 1, which can be as hard as factoring any number its size
@prop("integer", result_type="int", cost="expensive", group=G, label="order of {a} mod n", deps=["factorization"],
      params=[Param("a", "int", default=10, min=2, max=10**100, label="base a",
                    description="Must share no factor with n. a = 10 gives the period of the decimal expansion of 1/n.")])
def multiplicative_order(n, r, *, a):
    """Smallest m ≥ 1 with a^m ≡ 1 (mod n), for a coprime to n."""
    f = r.factorization
    if math.gcd(a, n) != 1:
        raise GuardError(f"{a} and n share a factor, so no power of {a} is 1 mod n")
    return order_mod(a, f)


@prop("integer", result_type="bool", cost="expensive", group=G, label="full reptend prime (base {base})",
      deps=["is_prime"], uses=["multiplicative_order"],
      params=[Param("base", "int", default=10, min=2, max=10**100, label="base")])
def is_full_reptend_prime(n, r, *, base):
    """Prime p for which 1/p has the longest possible period, p − 1, in this base."""
    if not r.is_prime or base % n == 0:
        return False
    m = r.get("multiplicative_order", a=base)
    if is_error(m):
        raise GuardError(m["$error"])
    return m == n - 1


@prop("integer", result_type="int", cost="expensive", group=G, label="smallest primitive root",
      deps=["factorization", "has_primitive_root"])
def primitive_root(n, r):
    """Smallest g whose powers run through every residue coprime to n."""
    if not r.has_primitive_root:
        raise GuardError("n has no primitive root (it is not 1, 2, 4, p^k or 2p^k)")
    if n == 1:
        return 0
    phi = math.prod(q ** (e - 1) * (q - 1) for q, e in r.factorization)
    tests = set()
    for q, e in r.factorization:
        if q > 2:
            tests.update(_prime_divisors(q - 1))
        if e > 1:
            tests.add(q)
    g = 1
    while math.gcd(g, n) != 1 or any(pow(g, phi // s, n) == 1 for s in tests):
        g += 1
        tick()
    return g


# =============================================================================== residues
@prop("integer", result_type="int", cost="cheap", group=G, label="Legendre symbol ({a}/n)", deps=["is_prime"],
      params=[Param("a", "int", default=2, min=-(10**100), max=10**100, label="a")])
def legendre(n, r, *, a):
    """For an odd prime n: 1 if a is a nonzero square mod n, −1 if it is not a square, 0 if n divides a."""
    if n == 2 or not r.is_prime:
        raise GuardError("the Legendre symbol is defined for odd primes n")
    return int(gmpy2.legendre(a, n))


@prop("integer", result_type="int", cost="moderate", group=G, label="squares mod n", deps=["factorization"])
def quadratic_residue_count(n, r):
    """Number of distinct values of x² mod n (0 included)."""
    return math.prod(2**e // 6 + 2 if q == 2 else q ** (e + 1) // (2 * (q + 1)) + 1 for q, e in r.factorization)


# =============================================================================== digits in base b
def _digits_base(n: int, b: int) -> list[int]:
    """Digits of n ≥ 0, most significant first; splits in halves, so huge numbers stay fast."""
    powers = [b]
    while powers[-1] * powers[-1] <= n:
        powers.append(powers[-1] * powers[-1])
        tick()

    def go(x: int, k: int, pad: bool) -> list[int]:
        # x < b^(2^k)
        if k == 0:
            return [x]
        hi, lo = divmod(x, powers[k - 1])
        if not pad and hi == 0:
            return go(lo, k - 1, False)
        return go(hi, k - 1, pad) + go(lo, k - 1, True)

    out = go(n, len(powers), False)
    tick()
    return out


def digits_of(n: int, b: int) -> list[int]:
    """Digits of n ≥ 0 in base b, within the digit list cap."""
    cap = DIGIT_LIST_MAX.value
    if n.bit_length() > cap * math.log2(b) + 1 or n >= b**cap:
        raise LimitError(f"more than {cap:,} digits; the limit is {cap:,} (Options → Size guards → Digit list cap)")
    return _digits_base(n, b)


BASE = dict(min=2, max=10**100, label="base")


@prop("integer", result_type="int_list", cost="trivial", group=G, label="digits in base {b}",
      params=[Param("b", "int", default=2, **BASE)])
def digits_in_base(n, r, *, b):
    """Digits of |n| in base b, most significant first."""
    return digits_of(abs(n), b)


@prop("integer", result_type="int", cost="trivial", group=G, label="digit sum in base {b}",
      params=[Param("b", "int", default=3, description="b = 2 is the popcount and b = 10 the ordinary digit sum.", **BASE)])
def digit_sum_base(n, r, *, b):
    """Sum of the digits of |n| in base b."""
    n = abs(n)
    if b == 2:
        return int(gmpy2.popcount(n))
    return sum(_digits_base(n, b))
