"""Milestone 1 integer properties: the first parameterized ones (n mod m, v_p(n)) and gaps
from the legacy code (sopfr, sopf, arithmetic derivative, prime signature)."""

from __future__ import annotations

from fractions import Fraction

import gmpy2

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import GuardError, Param, prop


# =============================================================================== parameterized
@prop("integer", result_type="int", cost="trivial", group="Modular", label="n mod {m}",
      params=[Param("m", "int", default=4, min=1, max=10**100, label="modulus",
                    description="The modulus m ≥ 1. n mod 9 is the legacy 'mod 9' (casting out nines).")])
def mod(n, r, *, m):
    """Least non-negative residue of n modulo m."""
    return n % m


@prop("integer", result_type="int", cost="cheap", group="Primes", label="v_{p}(n)",
      params=[Param("p", "int", default=2, min=2, max=10**100, prime=True, label="prime",
                    description="The prime p whose exponent in n is counted.")])
def padic_valuation(n, r, *, p):
    """Exponent of p in the factorization of n (how many times p divides n)."""
    if n == 0:
        raise GuardError("v_p(0) is infinite")
    if p == 2:
        return int(gmpy2.bit_scan1(abs(n)))
    _, k = gmpy2.remove(abs(n), p)
    return int(k)


# =============================================================================== from the factorization
@prop("integer", result_type="int", cost="moderate", group="Primes", label="sopfr (prime factor sum, with multiplicity)",
      deps=["factorization"])
def sopfr(n, r):
    """Sum of the prime factors of n counted with multiplicity (integer log): 12 = 2·2·3 → 7."""
    return sum(q * e for q, e in r.factorization)


@prop("integer", result_type="int", cost="moderate", group="Primes", label="sopf (distinct prime factor sum)",
      deps=["factorization"])
def sopf(n, r):
    """Sum of the distinct prime factors of n: 12 → 2 + 3 = 5."""
    return sum(q for q, _ in r.factorization)


@prop("integer", result_type="int", cost="moderate", group="Primes", label="arithmetic derivative n′",
      deps=["factorization"])
def arithmetic_derivative(n, r):
    """n′ with p′ = 1 for primes and the Leibniz rule (ab)′ = a′b + ab′; n′ = n·Σ eᵢ/pᵢ."""
    if n < 0:
        raise GuardError("computed for n ≥ 0 (for negatives, (−n)′ = −n′)")
    if n <= 1:
        return 0
    d = n * sum(Fraction(e, q) for q, e in r.factorization)
    return int(d)


@prop("integer", result_type="int_list", cost="moderate", group="Primes", label="prime signature",
      deps=["factorization"])
def prime_signature(n, r):
    """Exponents of the factorization sorted in descending order: 12 = 2²·3 and 18 = 2·3² → [2, 1]."""
    return sorted((e for _, e in r.factorization), reverse=True)
