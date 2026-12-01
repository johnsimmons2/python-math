"""Default documentation for the properties in ``arith_multiplicative``."""

from numlab.core.registry import register_docs

import numlab.modules.arith_multiplicative  # noqa: F401  (properties must exist before their docs)

F = "Read off the prime factorization n = ∏ pᵢ^eᵢ: "

D = {
    "carmichael_lambda": dict(
        summary="λ(n): the smallest exponent m with a^m ≡ 1 (mod n) for every a coprime to n.",
        meaning="The exponent of the group (Z/nZ)*. It always divides φ(n), and equals φ(n) exactly when a primitive root exists. "
                "A composite n is a Carmichael number exactly when λ(n) divides n − 1.",
        calculation=F + "the lcm of λ(p^e), where λ(p^e) = p^(e−1)(p−1), except λ(2^e) = 2^(e−2) for e ≥ 3.",
        oeis="A002322",
    ),
    "liouville": dict(
        summary="(−1)^Ω(n): +1 when n has an even number of prime factors (with multiplicity), −1 when odd.",
        meaning="Completely multiplicative. It equals the Möbius function on squarefree numbers. Its partial sums staying near √n is equivalent to the Riemann hypothesis.",
        calculation="Parity of Ω(n).",
        oeis="A008836",
    ),
    "dedekind_psi": dict(
        summary="ψ(n) = n · ∏ (1 + 1/p) over the primes dividing n.",
        meaning="The index of the congruence subgroup Γ₀(n) in the modular group. Compare φ(n) = n · ∏ (1 − 1/p); on squarefree n, ψ = σ.",
        calculation=F + "∏ p^(e−1)(p + 1).",
        oeis="A001615",
    ),
    "jordan_totient": dict(
        summary="J_k(n): how many k-tuples of integers in 1..n are jointly coprime to n (default k = 2).",
        meaning="Generalizes Euler's φ, which is J₁. Summing J_k(d) over d | n gives n^k.",
        calculation=F + "∏ p^(k(e−1)) (p^k − 1).",
        notes="Parameterized by k. The OEIS link is for k = 2; k = 3 is A059376.",
        oeis="A007434",
    ),
    "sigma_k": dict(
        summary="σ_k(n): sum of the k-th powers of the divisors of n (default k = 2).",
        meaning="k = 0 counts divisors (τ) and k = 1 sums them (σ). These are the coefficients of Eisenstein series.",
        calculation=F + "∏ (p^(k(e+1)) − 1)/(p^k − 1), or ∏ (e + 1) for k = 0.",
        notes="Parameterized by k. The OEIS link is for k = 2; k = 3 is A001158.",
        oeis="A001157",
    ),
    "unitary_divisor_count": dict(
        summary="Number of unitary divisors: d | n with gcd(d, n/d) = 1.",
        meaning="Each prime power p^e of n is taken entirely or not at all, so there are 2^ω(n). It is also the number of squarefree divisors.",
        calculation="2^ω(n).",
        oeis="A034444",
    ),
    "unitary_divisor_sum": dict(
        summary="Sum of the unitary divisors of n.",
        meaning="When it equals 2n, n is a unitary perfect number: 6, 60, 90, 87360, …",
        calculation=F + "∏ (1 + p^e).",
        oeis="A034448",
    ),
    "abundancy_index": dict(
        summary="σ(n)/n as an exact fraction.",
        meaning="Exactly 2 for perfect numbers, above 2 for abundant and below 2 for deficient ones. Numbers sharing an index are called friendly: 6 and 28 share 2. "
                "Whether 10 has a friend, i.e. another number with index 9/5, is an open question.",
        calculation="σ(n) divided by n, kept exact. Click the value to switch between decimal and fraction.",
        notes="Equal to the sum of the reciprocals of the divisors of n. OEIS lists the numerators; the denominators are A017666.",
        oeis="A017665",
    ),
    "is_harmonic": dict(
        summary="The harmonic mean of the divisors of n is an integer (Ore number).",
        meaning="1, 6, 28, 140, 270, 496, … Every perfect number is harmonic. No odd harmonic number above 1 is known, and proving there is none would also settle odd perfect numbers.",
        calculation="σ(n) divides n·τ(n).",
        oeis="A001599",
    ),
    "squarefree_part": dict(
        summary="The smallest m for which n·m is a perfect square.",
        meaning="n and m differ by a square factor, so √n is a whole multiple of √m, and Q(√n) = Q(√m). It is 1 exactly for squares. Unlike the radical, it drops primes with even exponents.",
        calculation=F + "product of the primes with odd exponent.",
        oeis="A007913",
    ),
    "largest_square_divisor": dict(
        summary="The largest perfect square that divides n.",
        meaning="n = (largest square divisor) × (squarefree part). It is 1 exactly when n is squarefree.",
        calculation=F + "∏ p^(e − e mod 2).",
        oeis="A008833",
    ),
    "is_powerful": dict(
        summary="Every prime dividing n divides it at least twice.",
        meaning="1, 4, 8, 9, 16, 25, 27, … exactly the numbers a²b³. Powerful numbers that aren't perfect powers are Achilles numbers (72 is the smallest).",
        calculation="All exponents are at least 2; 1 qualifies.",
        oeis="A001694",
    ),
    "is_kfree": dict(
        summary="No prime's k-th power divides n (default k = 3: cube-free).",
        meaning="k = 2 is squarefree. The proportion of k-free integers is 1/ζ(k): about 60.8% for k = 2 and 83.2% for k = 3.",
        calculation="All exponents are below k.",
        notes="Parameterized by k. The OEIS link is for k = 3.",
        oeis="A004709",
    ),
    "abelian_group_count": dict(
        summary="Number of abelian groups with n elements, up to isomorphism.",
        meaning="By the structure theorem, an abelian group of order p^e corresponds to a partition of e. It depends only on the prime signature, and is 1 exactly when n is squarefree.",
        calculation=F + "∏ p(eᵢ), where p(e) is the number of partitions of e.",
        oeis="A000688",
    ),
    "has_primitive_root": dict(
        summary="The multiplicative group mod n is cyclic.",
        meaning="True exactly for 1, 2, 4, p^k and 2·p^k with p an odd prime (Gauss). Then some g has powers running through every residue coprime to n.",
        calculation="Checks that form on the factorization; equivalently λ(n) = φ(n).",
        oeis="A033948",
    ),
    "is_sum_of_two_squares": dict(
        summary="n = a² + b² for some integers a, b (0 allowed).",
        meaning="True exactly when every prime p ≡ 3 (mod 4) divides n to an even power (Fermat, Euler).",
        calculation="r₂(n) > 0.",
        oeis="A001481",
    ),
    "r2": dict(
        summary="Number of ways to write n = a² + b², counting order and signs.",
        meaning="The number of lattice points on the circle of radius √n. On average it is π. For example r₂(5) = 8: (±1, ±2) and (±2, ±1).",
        calculation=F + "0 if some p ≡ 3 (mod 4) has an odd exponent, otherwise 4·∏ (e + 1) over p ≡ 1 (mod 4) (Jacobi).",
        oeis="A004018",
    ),
    "is_sum_of_three_squares": dict(
        summary="n = a² + b² + c² for some integers.",
        meaning="Fails exactly for n = 4^a(8b + 7): 7, 15, 23, 28, … (Legendre). Four squares always suffice (Lagrange).",
        calculation="Removes factors of 4 and checks n mod 8 ≠ 7; no factorization needed.",
        notes="The numbers that fail are A004215.",
        oeis="A000378",
    ),
}

register_docs("integer", D)
