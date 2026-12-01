"""Default documentation for the properties in ``arith_combinatorial``."""

from numlab.core.registry import register_docs

import numlab.modules.arith_combinatorial  # noqa: F401  (properties must exist before their docs)

D = {
    "partition_count": dict(
        summary="p(n): the number of ways to write n as a sum of positive integers, ignoring order.",
        meaning="p(4) = 5: 4, 3+1, 2+2, 2+1+1, 1+1+1+1. Grows like e^(π√(2n/3)) / (4n√3) (Hardy–Ramanujan). "
                "Ramanujan: p(5k + 4) is always divisible by 5.",
        calculation="The exact Hardy–Ramanujan–Rademacher series (sympy).",
        notes="Limited by Options → Size guards → Partitions: largest n.",
        oeis="A000041",
    ),
    "distinct_partition_count": dict(
        summary="q(n): the number of ways to write n as a sum of different positive integers, ignoring order.",
        meaning="q(5) = 3: 5, 4+1, 3+2. Euler: there are equally many partitions into odd parts (5, 3+1+1, 1+1+1+1+1).",
        calculation="Combines about 1.2·√n values of p with the pentagonal number theorem.",
        notes="Limited by Options → Size guards → Partitions: largest n.",
        oeis="A000009",
    ),
    "goldbach_partitions": dict(
        summary="The number of ways to write n as a sum of two primes, ignoring order.",
        meaning="10 = 3 + 7 = 5 + 5 gives 2. Goldbach's conjecture says it is at least 1 for every even n ≥ 4. For an odd n one of the primes is 2, so it is 0 or 1.",
        calculation="Counts p ≤ n/2 with p and n − p both prime, using a prime sieve that each worker keeps.",
        notes="Even n are limited by Options → Size guards → Goldbach: largest n. The even numbers alone are A045917; A002375 counts only odd primes.",
        oeis="A061358",
    ),
    "is_polygonal": dict(
        summary="n counts the dots of a polygon with s sides (default s = 5: pentagonal).",
        meaning="The k-th one is ((s − 2)k² − (s − 4)k)/2, for k = 0, 1, 2, …: 0, 1, 5, 12, 22, 35 for s = 5. "
                "Fermat's polygonal number theorem: every positive integer is a sum of at most s of them.",
        calculation="8(s − 2)n + (s − 4)² is a square whose root gives a whole k.",
        notes="Parameterized by s. s = 3 is triangular, 4 square, 6 hexagonal (A000384). Generalized pentagonal numbers (k < 0) don't count.",
        oeis="A000326",
    ),
    "is_centered_polygonal": dict(
        summary="n counts a centre dot surrounded by layers of s-sided polygons (default s = 6).",
        meaning="s·k(k + 1)/2 + 1. For s = 6: 1, 7, 19, 37, 61, …, the differences of consecutive cubes.",
        calculation="2(n − 1)/s must be a product of two consecutive integers.",
        notes="Parameterized by s. s = 4 is A001844, s = 12 the star numbers.",
        oeis="A003215",
    ),
    "is_tetrahedral": dict(
        summary="n = k(k + 1)(k + 2)/6: the number of balls in a triangular pyramid.",
        meaning="0, 1, 4, 10, 20, 35, 56, … the sums of the first triangular numbers, also binomial(k + 2, 3).",
        calculation="Tests the integers next to the cube root of 6n.",
        oeis="A000292",
    ),
    "is_star_number": dict(
        summary="n = 6k(k − 1) + 1: the cells of a six-pointed star, as on a Chinese checkers board.",
        meaning="1, 13, 37, 73, 121, 181, … Equally, the centered 12-gonal numbers.",
        calculation="Centered polygonal with s = 12.",
        oeis="A003154",
    ),
}

register_docs("integer", D)
