"""Milestone 4 integer properties: prime gaps, prime families and pseudoprimes."""

from __future__ import annotations

import flint
import gmpy2

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import GuardError, Param, prop
from numlab.engine.context import tick

G = "Prime families"


def _prime(m: int) -> bool:
    return m > 1 and bool(gmpy2.is_prime(m))


def _base_param():
    return [Param("base", "int", default=2, min=2, max=10**100, label="base")]


# =============================================================================== position and gaps
@prop("integer", result_type="int", cost="cheap", group=G, label="gap to next prime", deps=["next_prime"])
def next_prime_gap(n, r):
    """Distance from n to the next larger prime."""
    return r.next_prime - n


@prop("integer", result_type="int", cost="cheap", group=G, label="gap to previous prime", deps=["prev_prime"])
def prev_prime_gap(n, r):
    """Distance from n down to the next smaller prime."""
    return n - r.prev_prime


@prop("integer", result_type="int", cost="moderate", group=G, label="prime index", deps=["is_prime", "prime_pi"])
def prime_index(n, r):
    """k such that n is the k-th prime (2 is the first)."""
    if not r.is_prime:
        raise GuardError("only primes have an index")
    return r.prime_pi


# =============================================================================== pairs and neighbours
@prop("integer", result_type="bool", cost="cheap", group=G, label="Sophie Germain prime", deps=["is_prime"])
def is_sophie_germain(n, r):
    """n and 2n + 1 are both prime."""
    return r.is_prime and _prime(2 * n + 1)


@prop("integer", result_type="bool", cost="cheap", group=G, label="safe prime", deps=["is_prime"])
def is_safe_prime(n, r):
    """n and (n − 1)/2 are both prime."""
    return r.is_prime and n > 2 and _prime((n - 1) // 2)


@prop("integer", result_type="bool", cost="cheap", group=G, label="cousin prime", deps=["is_prime"])
def is_cousin_prime(n, r):
    """Prime with another prime at distance 4."""
    return r.is_prime and (_prime(n - 4) or _prime(n + 4))


@prop("integer", result_type="bool", cost="cheap", group=G, label="sexy prime", deps=["is_prime"])
def is_sexy_prime(n, r):
    """Prime with another prime at distance 6."""
    return r.is_prime and (_prime(n - 6) or _prime(n + 6))


@prop("integer", result_type="bool", cost="moderate", group=G, label="Chen prime", deps=["is_prime"])
def is_chen_prime(n, r):
    """n is prime and n + 2 is prime or a product of two primes."""
    if not r.is_prime:
        return False
    m = n + 2
    if _prime(m):
        return True
    # a small factor settles it without factoring the rest
    for q in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if m % q == 0:
            return _prime(m // q)
    tick()
    fs = flint.fmpz(m).factor()
    tick()
    return sum(int(e) for _, e in fs) == 2


@prop("integer", result_type="bool", cost="cheap", group=G, label="Pythagorean prime", deps=["is_prime"])
def is_pythagorean_prime(n, r):
    """Prime of the form 4k + 1, the hypotenuse of a right triangle with integer sides."""
    return n % 4 == 1 and r.is_prime


# =============================================================================== decimal digits
@prop("integer", result_type="bool", cost="cheap", group=G, label="emirp", deps=["is_prime"])
def is_emirp(n, r):
    """Prime whose decimal reversal is a different prime."""
    if not r.is_prime:
        return False
    m = int(gmpy2.mpz(gmpy2.digits(n)[::-1]))
    return m != n and _prime(m)


@prop("integer", result_type="bool", cost="cheap", group=G, label="palindromic prime", deps=["is_prime", "is_palindrome"])
def is_palindromic_prime(n, r):
    """Prime that reads the same backwards in decimal."""
    return n > 1 and r.is_palindrome and r.is_prime


@prop("integer", result_type="bool", cost="cheap", group=G, label="circular prime", deps=["is_prime"])
def is_circular_prime(n, r):
    """Prime that stays prime under every rotation of its decimal digits."""
    if not r.is_prime:
        return False
    s = gmpy2.digits(n)
    if len(s) > 1 and not set(s) <= set("1379"):
        return False  # some rotation ends in an even digit or 5
    for i in range(1, len(s)):
        tick()
        if not _prime(int(gmpy2.mpz(s[i:] + s[:i]))):
            return False
    return True


# =============================================================================== pseudoprimes
@prop("integer", result_type="bool", cost="cheap", group=G, label="Fermat pseudoprime (base {base})", deps=["is_prime"],
      params=_base_param())
def is_fermat_pseudoprime(n, r, *, base):
    """Composite n that passes the Fermat test: base^(n−1) ≡ 1 (mod n)."""
    if n < 4 or gmpy2.powmod(base, n - 1, n) != 1:
        return False
    return not r.is_prime


@prop("integer", result_type="bool", cost="cheap", group=G, label="strong pseudoprime (base {base})", deps=["is_prime"],
      params=_base_param())
def is_strong_pseudoprime(n, r, *, base):
    """Odd composite n that passes the Miller–Rabin test to this base."""
    if n < 9 or n % 2 == 0:
        return False
    s = gmpy2.bit_scan1(n - 1)
    x = gmpy2.powmod(base, (n - 1) >> s, n)
    passes = x == 1 or x == n - 1
    for _ in range(s - 1):
        if passes:
            break
        x = x * x % n
        passes = x == n - 1
    return bool(passes) and not r.is_prime


@prop("integer", result_type="bool", cost="cheap", group=G, label="Wieferich prime", deps=["is_prime"])
def is_wieferich(n, r):
    """Prime p with 2^(p−1) ≡ 1 (mod p²)."""
    return n > 2 and r.is_prime and gmpy2.powmod(2, n - 1, n * n) == 1
