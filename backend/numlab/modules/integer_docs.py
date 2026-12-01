"""Default documentation for the built-in integer properties.

These are the starting texts shown in hover cards and property pages. Users can edit them in
the app; edits are stored in the database (``prop_docs``) and override these defaults. OEIS
references were entered from memory and are worth spot-checking.
"""

from numlab.core.registry import register_docs

D = {
    # ------------------------------------------------------------------ digits
    "num_digits": dict(
        summary="How many decimal digits the number has.",
        meaning="A rough measure of size: n has d digits when 10^(d−1) ≤ |n| < 10^d.",
        calculation="Length of the exact decimal representation of |n| (GMP digit conversion, so it works for huge numbers).",
        oeis="A055642",
    ),
    "digit_sum": dict(
        summary="Sum of the decimal digits.",
        meaning="n and its digit sum leave the same remainder mod 9 (the basis of 'casting out nines').",
        calculation="Counts each digit 1–9 in the decimal string and sums count × digit.",
        oeis="A007953",
    ),
    "digital_root": dict(
        summary="Repeated digit sum until a single digit remains.",
        meaning="Equals n mod 9, except multiples of 9 give 9 (and 0 gives 0).",
        calculation="Closed form 1 + (|n| − 1) mod 9 instead of iterating digit sums.",
        notes="The legacy code took the last of the 'digital residues'; the closed form gives the same result.",
        oeis="A010888",
    ),
    "is_palindrome": dict(
        summary="Reads the same forwards and backwards in base 10.",
        meaning="Palindromes are a classic recreational class; every one-digit number is a palindrome.",
        calculation="Compares the decimal string of |n| with its reverse.",
        oeis="A002113",
    ),
    "is_armstrong": dict(
        summary="Equals the sum of its digits each raised to the number of digits (narcissistic number).",
        meaning="E.g. 153 = 1³ + 5³ + 3³. There are only 88 such numbers in base 10.",
        calculation="Sum over digits of digit^k where k is the digit count; checked up to 10,000 digits by default (Options → Size guards).",
        oeis="A005188",
    ),
    # ------------------------------------------------------------------ binary
    "bit_length": dict(
        summary="Number of bits needed to write |n| in binary.",
        meaning="⌊log₂|n|⌋ + 1 for n ≠ 0; 0 for n = 0.",
        calculation="Python int.bit_length().",
        notes="OEIS A070939 gives 1 for n = 0 (writing '0' takes one digit); here it is 0.",
        oeis="A070939",
    ),
    "popcount": dict(
        summary="Number of 1s in the binary representation (Hamming weight).",
        meaning="Also called the binary weight; drives the Thue–Morse sequence via its parity.",
        calculation="gmpy2.popcount(|n|).",
        oeis="A000120",
    ),
    "is_evil": dict(
        summary="Has an even number of 1s in binary.",
        meaning="Evil numbers and odious numbers (odd popcount) split the integers evenly; their indicator is the Thue–Morse sequence.",
        calculation="popcount(n) is even.",
        oeis="A001969",
    ),
    # ------------------------------------------------------------------ primes
    "is_prime": dict(
        summary="Has exactly two positive divisors: 1 and itself.",
        meaning="Primes are the multiplicative building blocks of the integers.",
        calculation="Below 2^64: deterministic test (gmpy2). Up to 300 digits: proven with FLINT. Above: BPSW probable-prime test (no known counterexample).",
        notes="Results above 300 digits are 'probable prime', not proven.",
        oeis="A000040",
    ),
    "factorization": dict(
        summary="Prime factorization as (prime, exponent) pairs.",
        meaning="By the fundamental theorem of arithmetic every n ≥ 2 factors uniquely into primes; 1 is the empty product.",
        calculation="FLINT fmpz.factor (trial division, Pollard rho/Brent, ECM, quadratic sieve as appropriate). Primes are detected first and returned directly.",
        notes="Numbers with two large prime factors (e.g. 200-digit semiprimes) can take very long; the watchdog stops them after the inactivity timeout and only this property and those depending on it are marked as timed out.",
        oeis="A027746",
    ),
    "prime_factors": dict(
        summary="The distinct primes dividing n.",
        meaning="The 'support' of n's factorization.",
        calculation="Primes from the factorization, ascending.",
        oeis="A027748",
    ),
    "omega": dict(
        summary="ω(n): number of distinct prime factors.",
        meaning="An additive arithmetic function; on average about ln ln n (Hardy–Ramanujan).",
        calculation="Length of the factorization.",
        oeis="A001221",
    ),
    "big_omega": dict(
        summary="Ω(n): number of prime factors counted with multiplicity.",
        meaning="Ω(n) = 1 exactly for primes; Ω(n) = 2 for semiprimes.",
        calculation="Sum of the exponents in the factorization.",
        oeis="A001222",
    ),
    "largest_prime_factor": dict(
        summary="The largest prime dividing n.",
        meaning="n is 'B-smooth' when this is ≤ B; smoothness matters in factoring algorithms.",
        calculation="Last prime of the factorization. Undefined for 1.",
        oeis="A006530",
    ),
    "smallest_prime_factor": dict(
        summary="The smallest prime dividing n.",
        meaning="Equals n exactly when n is prime.",
        calculation="First prime of the factorization. Undefined for 1.",
        oeis="A020639",
    ),
    "radical": dict(
        summary="rad(n): product of the distinct primes dividing n.",
        meaning="The largest squarefree divisor of n; central to the abc conjecture.",
        calculation="Product of the distinct prime factors.",
        oeis="A007947",
    ),
    "is_semiprime": dict(
        summary="Product of exactly two primes (not necessarily distinct).",
        meaning="E.g. 6 = 2·3 and 9 = 3·3. RSA moduli are large semiprimes.",
        calculation="Ω(n) = 2.",
        oeis="A001358",
    ),
    "is_squarefree": dict(
        summary="Not divisible by any square greater than 1.",
        meaning="About 6/π² ≈ 60.8% of integers are squarefree.",
        calculation="Every exponent in the factorization is 1.",
        oeis="A005117",
    ),
    "mobius": dict(
        summary="Möbius function μ(n): 0 if n has a squared factor, else (−1)^(number of prime factors).",
        meaning="The key to Möbius inversion; its partial sums (Mertens function) relate to the Riemann hypothesis.",
        calculation="From the factorization.",
        oeis="A008683",
    ),
    "is_prime_power": dict(
        summary="n = p^k for a prime p and k ≥ 1.",
        meaning="Prime powers are exactly the orders of finite fields.",
        calculation="The factorization has a single prime.",
        oeis="A246655",
    ),
    "is_twin_prime": dict(
        summary="A prime p such that p − 2 or p + 2 is also prime.",
        meaning="Whether infinitely many twin primes exist is the open twin prime conjecture.",
        calculation="is_prime(n) and (is_prime(n − 2) or is_prime(n + 2)).",
        notes="Legacy code searched a prime list (O(n)); this uses primality tests.",
        oeis="A001097",
    ),
    "next_prime": dict(
        summary="The smallest prime greater than n.",
        meaning="Prime gaps around n average about ln n.",
        calculation="gmpy2.next_prime(n).",
        oeis="A151800",
    ),
    "prev_prime": dict(
        summary="The largest prime smaller than n.",
        meaning="Undefined for n ≤ 2.",
        calculation="Steps down over odd numbers testing primality.",
        oeis="A151799",
    ),
    "prime_pi": dict(
        summary="π(n): how many primes are ≤ n.",
        meaning="π(n) ~ n / ln n by the prime number theorem.",
        calculation="sympy.primepi; limited to n ≤ 10⁹ by default (Options → Size guards).",
        oeis="A000720",
    ),
    "prime_coordinates": dict(
        summary="Exponent vector of n over the primes 2, 3, 5, 7, …",
        meaning="Treats integers as vectors: multiplication becomes vector addition (the legacy PrimeCoordinate idea). 360 = 2³·3²·5 → [3, 2, 1].",
        calculation="Exponents from the factorization placed at each prime's index; limited to largest prime factor ≤ 10⁷ by default (Options → Size guards).",
    ),
    # ------------------------------------------------------------------ divisors
    "divisor_count": dict(
        summary="τ(n) (also d(n)): number of positive divisors.",
        meaning="τ is multiplicative; τ(n) = ∏(eᵢ + 1) over the prime exponents. Highly composite numbers set records.",
        calculation="∏(e + 1) from the factorization.",
        oeis="A000005",
    ),
    "divisor_sum": dict(
        summary="σ(n): sum of all positive divisors.",
        meaning="Compares n with its divisors: σ(n) = 2n means perfect.",
        calculation="∏ (p^(e+1) − 1)/(p − 1) from the factorization.",
        oeis="A000203",
    ),
    "aliquot_sum": dict(
        summary="s(n) = σ(n) − n: sum of the proper divisors.",
        meaning="Iterating s gives aliquot sequences; s(n) = n for perfect numbers, amicable pairs swap.",
        calculation="divisor_sum − n.",
        oeis="A001065",
    ),
    "abundance": dict(
        summary="σ(n) − 2n: how far n is from being perfect.",
        meaning="Positive = abundant, zero = perfect, negative = deficient.",
        calculation="divisor_sum − 2n.",
        notes="Fixes a legacy bug where 'deficiency' was a copy of 'abundancy'.",
        oeis="A033880",
    ),
    "abundancy_class": dict(
        summary="Perfect, abundant or deficient.",
        meaning="Classifies n by comparing σ(n) with 2n. Every prime is deficient; every multiple of 6 beyond 6 is abundant.",
        calculation="Sign of the abundance.",
    ),
    "euler_phi": dict(
        summary="φ(n): how many integers in 1..n are coprime to n.",
        meaning="The size of the multiplicative group mod n; Euler's theorem says a^φ(n) ≡ 1 (mod n) for gcd(a, n) = 1.",
        calculation="∏ p^(e−1)(p − 1) from the factorization (legacy code listed all coprimes, O(n)).",
        oeis="A000010",
    ),
    "divisors": dict(
        summary="All positive divisors of n, ascending.",
        meaning="Their count is τ(n) and their sum σ(n).",
        calculation="Generated from the factorization; capped at 100,000 divisors by default (Options → Size guards).",
        oeis="A027750",
    ),
    "is_semiperfect": dict(
        summary="Some subset of the proper divisors sums exactly to n.",
        meaning="Also called pseudoperfect. Every perfect number is semiperfect; abundant numbers usually are.",
        calculation="Subset-sum over the divisors using a big-integer bitset; limited to n ≤ 10⁸ by default (Options → Size guards).",
        oeis="A005835",
    ),
    "is_weird": dict(
        summary="Abundant but not semiperfect.",
        meaning="Rare: 70 is the smallest. No odd weird number is known.",
        calculation="abundance > 0 and not semiperfect.",
        oeis="A006037",
    ),
    "is_carmichael": dict(
        summary="A composite n with a^(n−1) ≡ 1 (mod n) for every a coprime to n.",
        meaning="Carmichael numbers fool the Fermat primality test; 561 is the smallest.",
        calculation="Korselt's criterion: odd, composite, squarefree, at least two prime factors, and (p − 1) | (n − 1) for every prime p | n.",
        oeis="A002997",
    ),
    # ------------------------------------------------------------------ special forms
    "is_square": dict(summary="n = m² for an integer m.", meaning="Perfect squares.", calculation="gmpy2.is_square.", oeis="A000290"),
    "is_perfect_power": dict(
        summary="n = m^k for integers m and k ≥ 2.",
        meaning="Includes squares, cubes and higher powers (and 0, 1 by convention here).",
        calculation="gmpy2.is_power.",
        oeis="A001597",
    ),
    "is_triangular": dict(
        summary="n = k(k+1)/2 for some k.",
        meaning="Counts of dots in a triangle; sums 1 + 2 + … + k.",
        calculation="8n + 1 is a perfect square.",
        oeis="A000217",
    ),
    "is_pronic": dict(
        summary="n = k(k+1) for some k (oblong number).",
        meaning="Twice a triangular number.",
        calculation="k = ⌊√n⌋ and k(k+1) = n.",
        oeis="A002378",
    ),
    "is_fibonacci": dict(
        summary="Appears in the Fibonacci sequence 0, 1, 1, 2, 3, 5, 8, …",
        meaning="Consecutive ratios approach the golden ratio φ.",
        calculation="5n² + 4 or 5n² − 4 is a perfect square (Gessel's test).",
        oeis="A000045",
    ),
    "is_lucas": dict(
        summary="Appears in the Lucas sequence 2, 1, 3, 4, 7, 11, …",
        meaning="Same recurrence as Fibonacci with different start values.",
        calculation="Generates Lucas numbers up to n.",
        oeis="A000032",
    ),
    "is_factorial": dict(
        summary="n = k! for some k.",
        meaning="1, 2, 6, 24, 120, …",
        calculation="Multiplies 1·2·3·… until reaching or passing n.",
        oeis="A000142",
    ),
    "is_catalan": dict(
        summary="Appears in the Catalan numbers 1, 1, 2, 5, 14, 42, …",
        meaning="Count binary trees, balanced parentheses, triangulations and much more.",
        calculation="C(k+1) = C(k)·2(2k+1)/(k+2) until reaching or passing n.",
        oeis="A000108",
    ),
    "is_fermat": dict(
        summary="n = 2^(2^k) + 1 (a Fermat number).",
        meaning="Only F0–F4 (3, 5, 17, 257, 65537) are known to be prime.",
        calculation="n − 1 is a power of two whose exponent is itself a power of two.",
        oeis="A000215",
    ),
    "is_mersenne": dict(
        summary="n = 2^k − 1 (a Mersenne number).",
        meaning="Mersenne primes give even perfect numbers 2^(k−1)(2^k − 1).",
        calculation="n + 1 is a power of two.",
        oeis="A000225",
    ),
    "is_perfect": dict(
        summary="Equals the sum of its proper divisors.",
        meaning="6, 28, 496, 8128, … All known ones are even; odd perfect numbers are an open question.",
        calculation="abundance = 0.",
        oeis="A000396",
    ),
    # ------------------------------------------------------------------ dynamics
    "totient_iterations": dict(
        summary="How many times φ must be applied to reach 1.",
        meaning="n, φ(n), φ(φ(n)), … always reaches 1; this counts the steps. Its growth is about log₂ n, since φ(n) is even for n > 2.",
        calculation="Iterates Euler's totient (via factorization) until the value is 1. The steps open as a 'totient chain' tab.",
        oeis="A003434",
    ),
    "collatz_steps": dict(
        summary="Steps of n → n/2 (even) or 3n + 1 (odd) until reaching 1.",
        meaning="The Collatz conjecture says every positive integer reaches 1; it is verified far beyond 2⁶⁰ but unproven.",
        calculation="Iterates the map, reporting progress to the watchdog.",
        oeis="A006577",
    ),
}

register_docs("integer", D)
