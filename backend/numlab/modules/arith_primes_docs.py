"""Default documentation for the properties in ``arith_primes``."""

from numlab.core.registry import register_docs

import numlab.modules.arith_primes  # noqa: F401  (properties must exist before their docs)

PRP = "Primality above 64 bits uses a probable-prime test for the neighbouring numbers."

D = {
    "next_prime_gap": dict(
        summary="Distance from n to the next larger prime.",
        meaning="For a prime n this is the prime gap p(k+1) − p(k), A001223. On average it is about ln n. Bertrand's postulate says it is at most n.",
        calculation="Next prime − n.",
        oeis="A013632",
    ),
    "prev_prime_gap": dict(
        summary="Distance from n down to the next smaller prime.",
        meaning="Defined for n > 2. For n = p + 2, where p is prime and n is not, it is 2.",
        calculation="n − previous prime.",
        oeis="A049711",
    ),
    "prime_index": dict(
        summary="The k for which n is the k-th prime.",
        meaning="2 is the 1st prime, 3 the 2nd, 5 the 3rd. Roughly n / ln n, by the prime number theorem.",
        calculation="π(n), for primes only. Limited by Options → Size guards → π(n): largest n.",
        notes="OEIS uses 0 where n is not prime.",
        oeis="A049084",
    ),
    "is_sophie_germain": dict(
        summary="A prime p for which 2p + 1 is also prime.",
        meaning="2p + 1 is then a safe prime. Sophie Germain proved the first case of Fermat's Last Theorem for these exponents. It is not known whether there are infinitely many.",
        calculation="Primality of n and 2n + 1.", notes=PRP,
        oeis="A005384",
    ),
    "is_safe_prime": dict(
        summary="A prime p for which (p − 1)/2 is also prime.",
        meaning="p − 1 then has a large prime factor, which makes discrete logarithms mod p hard; used in Diffie–Hellman.",
        calculation="Primality of n and (n − 1)/2.", notes=PRP,
        oeis="A005385",
    ),
    "is_cousin_prime": dict(
        summary="A prime with another prime exactly 4 away.",
        meaning="(3, 7), (7, 11), (13, 17), … 7 is the only prime in two such pairs.",
        calculation="Primality of n, n − 4 and n + 4.", notes=PRP + " OEIS lists the pairs, so 7 appears twice.",
        oeis="A094343",
    ),
    "is_sexy_prime": dict(
        summary="A prime with another prime exactly 6 away.",
        meaning="Named after the Latin sex, six. (5, 11), (7, 13), (11, 17), … The primes may have another prime between them.",
        calculation="Primality of n, n − 6 and n + 6.", notes=PRP,
        oeis="A136207",
    ),
    "is_chen_prime": dict(
        summary="A prime p for which p + 2 is prime or a product of two primes.",
        meaning="Chen Jingrun proved in 1966 that there are infinitely many, the closest known result to the twin prime conjecture.",
        calculation="Primality of n; then n + 2 is tested for primality, divided by small primes, and factored only if still undecided.",
        oeis="A109611",
    ),
    "is_pythagorean_prime": dict(
        summary="A prime of the form 4k + 1.",
        meaning="Exactly the primes that are the hypotenuse of a right triangle with integer sides, and the odd primes that are a sum of two squares.",
        calculation="n mod 4 = 1 and n is prime.",
        oeis="A002144",
    ),
    "is_emirp": dict(
        summary="A prime that becomes a different prime when its decimal digits are reversed.",
        meaning="13 and 31, 17 and 71, … Palindromic primes are excluded, since reversing them changes nothing.",
        calculation="Primality of n and of its reversal.", notes=PRP,
        oeis="A006567",
    ),
    "is_palindromic_prime": dict(
        summary="A prime that reads the same backwards in decimal.",
        meaning="2, 3, 5, 7, 11, 101, 131, … 11 is the only one with an even number of digits, because the others are divisible by 11.",
        calculation="Palindrome and prime.",
        oeis="A002385",
    ),
    "is_circular_prime": dict(
        summary="A prime that stays prime under every rotation of its decimal digits.",
        meaning="197, 971 and 719 are all prime. Above one digit only 1, 3, 7 and 9 can occur. "
                "Beyond six digits the only known ones are repunits.",
        calculation="Primality of every rotation, after rejecting any prime of two or more digits that contains 0, 2, 4, 5, 6 or 8.",
        oeis="A068652",
    ),
    "is_fermat_pseudoprime": dict(
        summary="A composite n with base^(n−1) ≡ 1 (mod n) (default base 2).",
        meaning="It passes the Fermat primality test without being prime: 341 = 11·31 is the first for base 2. Carmichael numbers pass for every base coprime to them.",
        calculation="Modular exponentiation, then a primality test.",
        notes="Parameterized by the base. Base 3 is A005935.",
        oeis="A001567",
    ),
    "is_strong_pseudoprime": dict(
        summary="An odd composite n that passes the Miller–Rabin test to a base (default 2).",
        meaning="Much rarer than Fermat pseudoprimes: 2047 is the first for base 2. No composite passes for more than a quarter of the bases below it, "
                "which is what makes Miller–Rabin reliable.",
        calculation="With n − 1 = 2^s·d: base^d ≡ 1, or base^(2^i·d) ≡ −1 for some i < s (mod n).",
        notes="Parameterized by the base. Base 3 is A020229.",
        oeis="A001262",
    ),
    "is_wieferich": dict(
        summary="A prime p with 2^(p−1) ≡ 1 (mod p²).",
        meaning="Only 1093 and 3511 are known, although large searches have been made. Wieferich showed in 1909 that a counterexample to the first case of Fermat's Last Theorem would need one.",
        calculation="Modular exponentiation mod n², for primes.",
        oeis="A001220",
    ),
}

register_docs("integer", D)
