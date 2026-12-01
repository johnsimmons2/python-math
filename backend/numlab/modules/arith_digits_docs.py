"""Default documentation for the properties in ``arith_digits``."""

from numlab.core.registry import register_docs

import numlab.modules.arith_digits  # noqa: F401  (properties must exist before their docs)

D = {
    "digit_product": dict(
        summary="The product of the decimal digits of |n|.",
        meaning="0 as soon as one digit is 0. Only the primes 2, 3, 5 and 7 can divide it.",
        calculation="Counts each digit and multiplies powers.",
        oeis="A007954",
    ),
    "digit_reverse": dict(
        summary="The decimal digits of |n| read backwards.",
        meaning="Trailing zeros disappear: 120 becomes 21. n and its reversal have the same digit sum, so they differ by a multiple of 9.",
        calculation="Reverses the decimal text.",
        oeis="A004086",
    ),
    "distinct_digit_count": dict(
        summary="How many different decimal digits occur in n.",
        meaning="From 1 (repdigits) to 10 (pandigital numbers).",
        calculation="Size of the set of digits.",
        oeis="A043537",
    ),
    "additive_persistence": dict(
        summary="How many times the digits must be summed to reach one digit.",
        meaning="0 for single digits, and it grows extremely slowly: 199 is the first with 3, and the first with 4 has 23 digits. The digit reached is the digital root.",
        calculation="Repeats the digit sum.",
        oeis="A031286",
    ),
    "multiplicative_persistence": dict(
        summary="How many times the digits must be multiplied to reach one digit.",
        meaning="277777788888899 is the smallest number with 11. It is conjectured that no number has more.",
        calculation="Repeats the digit product. The chain opens as its own tab.",
        oeis="A031346",
    ),
    "is_pandigital": dict(
        summary="All ten decimal digits occur.",
        meaning="Repeats are allowed, so 1023456789 is the smallest and there are many longer ones.",
        calculation="Ten distinct digits.",
        oeis="A171102",
    ),
    "is_harshad": dict(
        summary="Divisible by the sum of its digits (default base 10); also called a Niven number.",
        meaning="1, 2, …, 10, 12, 18, 20, 21, 24, … At most 20 consecutive integers can all be Harshad in base 10.",
        calculation="n mod (digit sum) = 0.",
        notes="Parameterized by the base. Base 2 is A049445.",
        oeis="A005349",
    ),
    "is_smith": dict(
        summary="Composite, and its digit sum equals the total digit sum of its prime factors (with multiplicity).",
        meaning="22 = 2·11 and 2+2 = 2+1+1. Named after a telephone number: 4937775 = 3·5·5·65837. There are infinitely many.",
        calculation="Compares the digit sum with those of the prime factors.",
        oeis="A006753",
    ),
    "is_automorphic": dict(
        summary="n² ends in the digits of n.",
        meaning="5² = 25, 76² = 5776. Apart from 0 and 1 there are at most two with a given number of digits, one ending in 5 and one in 6.",
        calculation="n² − n is divisible by 10^(number of digits).",
        oeis="A003226",
    ),
    "is_kaprekar": dict(
        summary="n² can be cut into two parts that add up to n.",
        meaning="45² = 2025 and 20 + 25 = 45. The right part may start with zeros but can't be all zeros, which excludes powers of ten.",
        calculation="Tries each cut of n² that leaves at most as many digits on the left as n has. Only n ≡ 0 or 1 (mod 9) can work.",
        oeis="A006886",
    ),
    "is_happy": dict(
        summary="Replacing n by the sum of the squares of its digits eventually gives 1.",
        meaning="19 → 82 → 68 → 100 → 1. Every other number ends in the cycle 4, 16, 37, 58, 89, 145, 42, 20.",
        calculation="Iterates until a single digit up to 6 is reached; only 1 is happy.",
        oeis="A007770",
    ),
    "zeckendorf": dict(
        summary="The distinct, non-consecutive Fibonacci numbers that add up to |n|, largest first.",
        meaning="Every positive integer has exactly one such sum (Zeckendorf). 100 = 89 + 8 + 3.",
        calculation="Subtracts the largest Fibonacci number that fits, repeatedly.",
        notes="Empty for 0. The number of terms is A007895; the 0/1 Fibonacci digits are A014417.",
        oeis="A035516",
    ),
}

register_docs("integer", D)
