"""Milestone 2 integer properties: multiplicative structure. Nearly all are read off the prime
factorization, so once that is cached they cost almost nothing."""

from __future__ import annotations

import math
from fractions import Fraction

import gmpy2

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import Param, prop

G = "Multiplicative"


# =============================================================================== arithmetic functions
@prop("integer", result_type="int", cost="moderate", group=G, label="λ (Carmichael function)", deps=["factorization"])
def carmichael_lambda(n, r):
    """Smallest m ≥ 1 with a^m ≡ 1 (mod n) for every a coprime to n."""
    out = 1
    for q, e in r.factorization:
        out = math.lcm(out, 2 ** (e - 2) if q == 2 and e >= 3 else q ** (e - 1) * (q - 1))
    return out


@prop("integer", result_type="int", cost="moderate", group=G, label="Liouville λ", deps=["big_omega"])
def liouville(n, r):
    """(−1)^Ω(n): +1 for an even number of prime factors (with multiplicity), −1 for odd."""
    return -1 if r.big_omega % 2 else 1


@prop("integer", result_type="int", cost="moderate", group=G, label="ψ (Dedekind)", deps=["factorization"])
def dedekind_psi(n, r):
    """n · ∏ (1 + 1/p) over the primes dividing n."""
    return math.prod(q ** (e - 1) * (q + 1) for q, e in r.factorization)


@prop("integer", result_type="int", cost="moderate", group=G, label="J_{k} (Jordan totient)", deps=["factorization"],
      params=[Param("k", "int", default=2, min=1, max=1000, label="order",
                    description="J_k counts k-tuples in 1..n that are jointly coprime to n; J_1 is Euler's φ.")])
def jordan_totient(n, r, *, k):
    """n^k · ∏ (1 − 1/p^k) over the primes dividing n."""
    return math.prod(q ** (k * (e - 1)) * (q**k - 1) for q, e in r.factorization)


@prop("integer", result_type="int", cost="moderate", group=G, label="σ_{k} (sum of k-th powers of divisors)",
      deps=["factorization"],
      params=[Param("k", "int", default=2, min=0, max=1000, label="power",
                    description="Divisors are raised to this power before summing; k = 0 is τ and k = 1 is σ.")])
def sigma_k(n, r, *, k):
    """Sum of d^k over the positive divisors d of n."""
    if k == 0:
        return math.prod(e + 1 for _, e in r.factorization)
    return math.prod((q ** (k * (e + 1)) - 1) // (q**k - 1) for q, e in r.factorization)


# =============================================================================== divisors
@prop("integer", result_type="int", cost="moderate", group=G, label="unitary divisor count", deps=["omega"])
def unitary_divisor_count(n, r):
    """Number of divisors d with gcd(d, n/d) = 1, which is 2^ω(n)."""
    return 1 << r.omega


@prop("integer", result_type="int", cost="moderate", group=G, label="unitary divisor sum", deps=["factorization"])
def unitary_divisor_sum(n, r):
    """Sum of the divisors d with gcd(d, n/d) = 1: ∏ (1 + p^e)."""
    return math.prod(1 + q**e for q, e in r.factorization)


@prop("integer", result_type="rational", cost="moderate", group=G, label="abundancy index σ(n)/n", deps=["divisor_sum"])
def abundancy_index(n, r):
    """σ(n)/n as an exact fraction; exactly 2 for perfect numbers."""
    return Fraction(r.divisor_sum, n)


@prop("integer", result_type="bool", cost="moderate", group=G, label="harmonic (Ore)", deps=["divisor_count", "divisor_sum"])
def is_harmonic(n, r):
    """The harmonic mean of the divisors, n·τ(n)/σ(n), is an integer."""
    return n * r.divisor_count % r.divisor_sum == 0


# =============================================================================== squares and powers inside n
@prop("integer", result_type="int", cost="moderate", group=G, label="squarefree part (core)", deps=["factorization"])
def squarefree_part(n, r):
    """The smallest m ≥ 1 for which n·m is a perfect square: product of primes with odd exponent."""
    return math.prod(q for q, e in r.factorization if e % 2)


@prop("integer", result_type="int", cost="moderate", group=G, label="largest square divisor", deps=["factorization"])
def largest_square_divisor(n, r):
    """The largest perfect square dividing n; n = this × its squarefree part."""
    return math.prod(q ** (e - e % 2) for q, e in r.factorization)


@prop("integer", result_type="bool", cost="moderate", group=G, label="powerful (squareful)", deps=["factorization"])
def is_powerful(n, r):
    """p | n implies p² | n: every exponent is at least 2 (1 counts)."""
    return all(e >= 2 for _, e in r.factorization)


@prop("integer", result_type="bool", cost="moderate", group=G, label="{k}-free", deps=["factorization"],
      params=[Param("k", "int", default=3, min=2, max=10**6, label="power",
                    description="k = 2 is squarefree, k = 3 is cube-free.")])
def is_kfree(n, r, *, k):
    """Not divisible by the k-th power of any prime."""
    return all(e < k for _, e in r.factorization)


# =============================================================================== algebraic structure
def _partitions(e):
    from sympy import partition

    return int(partition(e))


@prop("integer", result_type="int", cost="moderate", group=G, label="abelian groups of order n", deps=["factorization"])
def abelian_group_count(n, r):
    """Number of abelian groups of order n up to isomorphism: ∏ p(eᵢ), p = partition count."""
    return math.prod(_partitions(e) for _, e in r.factorization)


@prop("integer", result_type="bool", cost="moderate", group=G, label="has a primitive root", deps=["factorization"])
def has_primitive_root(n, r):
    """(Z/nZ)* is cyclic: n is 1, 2, 4, p^k or 2·p^k for an odd prime p."""
    f = r.factorization
    if n in (1, 2, 4):
        return True
    odd = [q for q, _ in f if q != 2]
    twos = sum(e for q, e in f if q == 2)
    return len(odd) == 1 and twos <= 1


# =============================================================================== sums of squares
@prop("integer", result_type="bool", cost="moderate", group=G, label="sum of two squares", deps=["r2"])
def is_sum_of_two_squares(n, r):
    """n = a² + b² for integers a, b (0 allowed)."""
    return n >= 0 and r.r2 > 0


@prop("integer", result_type="int", cost="moderate", group=G, label="r₂ (ways as a² + b²)", deps=["factorization"])
def r2(n, r):
    """Number of integer pairs (a, b), counting order and signs, with a² + b² = n."""
    if n <= 0:
        return 1 if n == 0 else 0
    out = 4
    for q, e in r.factorization:
        if q % 4 == 1:
            out *= e + 1
        elif q % 4 == 3 and e % 2:
            return 0
    return out


@prop("integer", result_type="bool", cost="trivial", group=G, label="sum of three squares")
def is_sum_of_three_squares(n, r):
    """n = a² + b² + c²; fails exactly when n = 4^a(8b + 7) (Legendre)."""
    if n <= 0:
        return n == 0
    n >>= gmpy2.bit_scan1(n) // 2 * 2
    return n % 8 != 7
