"""Default documentation for the properties in ``arith_basic`` (style of ``integer_docs``)."""

from numlab.core.registry import register_docs

import numlab.modules.arith_basic  # noqa: F401  (properties must exist before their docs)

D = {
    "mod": dict(
        summary="Remainder of n on division by m (default m = 4).",
        meaning="Classifies integers into m residue classes; n ≡ a (mod m) when m divides n − a. "
                "n mod 9 equals the digit sum mod 9 (casting out nines), and n mod 4 decides e.g. which odd "
                "primes are sums of two squares (those ≡ 1 mod 4).",
        calculation="Python's n % m, which is always in 0 … m−1, also for negative n.",
        notes="Parameterized: the default instance is n mod 4. Other moduli, e.g. mod(m=9), are separate "
              "instances with their own cached values. The OEIS link is for m = 4; n mod 9 is A010878.",
        oeis="A010873",
    ),
    "padic_valuation": dict(
        summary="v_p(n): the exponent of the prime p in n (default p = 2).",
        meaning="How many times p divides n. v_2(n) is the number of trailing zero bits; v_p is additive, "
                "v_p(ab) = v_p(a) + v_p(b), and the p-adic absolute value is |n|_p = p^(−v_p(n)).",
        calculation="Divides out p with gmpy2.remove (for p = 2, the index of the lowest 1-bit), so it needs no "
                    "factorization and works for huge n.",
        notes="Parameterized: p must be prime. Undefined for n = 0 (infinite valuation). The OEIS link is for p = 2; p = 3 is A007949.",
        oeis="A007814",
    ),
    "sopfr": dict(
        summary="Sum of the prime factors of n, counted with multiplicity.",
        meaning="Also called the integer logarithm: 12 = 2·2·3 gives 7. It is completely additive, "
                "sopfr(ab) = sopfr(a) + sopfr(b), and equals n exactly when n is prime or 4.",
        calculation="Σ p·e over the factorization.",
        notes="The legacy code's i_factor_sum.",
        oeis="A001414",
    ),
    "sopf": dict(
        summary="Sum of the distinct prime factors of n.",
        meaning="Like sopfr but ignoring multiplicity: 12 → 2 + 3 = 5. It is additive over coprime factors.",
        calculation="Σ p over the distinct primes of the factorization.",
        oeis="A008472",
    ),
    "arithmetic_derivative": dict(
        summary="n′: the derivative defined by p′ = 1 for primes and the product rule (ab)′ = a′b + ab′.",
        meaning="An analogue of differentiation for integers: 0′ = 1′ = 0, p′ = 1, (p^k)′ = k·p^(k−1). "
                "The positive fixed points n′ = n are exactly the numbers p^p (4, 27, 3125, …).",
        calculation="n′ = n · Σ eᵢ/pᵢ over the factorization n = ∏ pᵢ^eᵢ, computed in integers as Σ eᵢ·(n/pᵢ).",
        notes="Computed for n ≥ 0; for negatives the usual extension is (−n)′ = −n′.",
        oeis="A003415",
    ),
    "prime_signature": dict(
        summary="The exponents of the prime factorization, sorted in descending order.",
        meaning="The 'shape' of the factorization regardless of which primes occur: 12 = 2²·3, 18 = 2·3² and "
                "20 = 2²·5 all have signature [2, 1]. Primes have [1], semiprimes pq have [1, 1]. Many functions, "
                "e.g. τ(n) = ∏(eᵢ + 1), depend only on the signature. Unlike prime coordinates, it forgets which "
                "primes carry the exponents.",
        calculation="Exponents from the factorization, sorted descending. 1 has the empty signature [].",
        notes="The smallest number with each signature is A025487 (1, 2, 4, 6, 8, 12, 16, 24, …).",
        oeis="A118914",
    ),
}

register_docs("integer", D)
