"""Default documentation for the properties in ``arith_modular``."""

from numlab.core.registry import register_docs

import numlab.modules.arith_modular  # noqa: F401  (properties must exist before their docs)

D = {
    "multiplicative_order": dict(
        summary="The smallest m ≥ 1 with a^m ≡ 1 (mod n) (default a = 10).",
        meaning="Defined when a and n share no factor. It always divides λ(n) and φ(n). "
                "For a = 10 it is the length of the repeating block of 1/n: 1/7 = 0.142857… has order 6.",
        calculation="For each prime power p^e of n, starts from φ(p^e) and divides out primes while a still reaches 1; then takes the lcm. This needs the factorization of p − 1.",
        notes="Parameterized by a. OEIS lists a = 10, skipping the n that share a factor with 10.",
        oeis="A002329",
    ),
    "is_full_reptend_prime": dict(
        summary="A prime p for which 1/p has the longest possible repeating block, p − 1 digits (default base 10).",
        meaning="Equivalently, the base is a primitive root mod p. 7, 17, 19, 23, … in base 10. Artin conjectured that about 37.4% of primes qualify.",
        calculation="The order of the base mod p equals p − 1.",
        notes="Parameterized by the base. Never true of an odd prime when the base is a perfect square.",
        oeis="A001913",
    ),
    "primitive_root": dict(
        summary="The smallest g whose powers run through every residue coprime to n.",
        meaning="Exists only for n = 1, 2, 4, p^k and 2·p^k with p an odd prime. It is a generator of the group (Z/nZ)*.",
        calculation="Tries g = 1, 2, 3, … and checks that g^(φ(n)/q) ≠ 1 for every prime q dividing φ(n).",
        notes="For primes only, see A001918. Returns 0 for n = 1, where the only residue is 0.",
        oeis="A046145",
    ),
    "legendre": dict(
        summary="(a/p): 1 if a is a nonzero square mod the odd prime p, −1 if it isn't a square, 0 if p divides a (default a = 2).",
        meaning="Half of the nonzero residues mod p are squares. (−1/p) = 1 exactly for p ≡ 1 (mod 4); (2/p) = 1 exactly for p ≡ ±1 (mod 8).",
        calculation="Quadratic reciprocity (GMP); equal to a^((p−1)/2) mod p by Euler's criterion.",
        notes="Parameterized by a, which may be negative. OEIS lists a = 2 over the primes, with 0 for p = 2.",
        oeis="A226523",
    ),
    "quadratic_residue_count": dict(
        summary="How many distinct values x² takes mod n, counting 0.",
        meaning="(p + 1)/2 for an odd prime p. Small for highly composite n, which is why squares are recognizable by their remainders: "
                "only 12 of the 64 residues mod 64 are squares.",
        calculation="Multiplicative: ⌊p^(e+1)/(2(p+1))⌋ + 1 for odd p^e, and ⌊2^e/6⌋ + 2 for 2^e.",
        oeis="A000224",
    ),
    "digits_in_base": dict(
        summary="The digits of |n| in base b, most significant first (default base 2).",
        meaning="Each entry is a digit from 0 to b − 1, so bases above 10 need no letters.",
        calculation="Repeated division, splitting the number in halves so long numbers stay fast.",
        notes="Parameterized by b. The list length is limited by Options → Size guards → Digit list cap. OEIS lists all binary digits in a row.",
        oeis="A030190",
    ),
    "digit_sum_base": dict(
        summary="The sum of the digits of |n| in base b (default base 3).",
        meaning="Congruent to n mod b − 1. By Legendre's formula, for a prime p the exponent of p in n! is (n − digit sum in base p)/(p − 1).",
        calculation="Sum of the base-b digits; popcount for b = 2.",
        notes="Parameterized by b. b = 2 is the popcount (A000120), b = 10 the ordinary digit sum (A007953).",
        oeis="A053735",
    ),
}

register_docs("integer", D)
