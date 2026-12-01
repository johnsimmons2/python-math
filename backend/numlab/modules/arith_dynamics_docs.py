"""Default documentation for the properties in ``arith_dynamics``."""

from numlab.core.registry import register_docs

import numlab.modules.arith_dynamics  # noqa: F401  (properties must exist before their docs)

LIMITS = "The defaults come from Options → Iteration limits. Add a larger value in the property's row to follow one number further; each setting is cached separately."

D = {
    "collatz_peak": dict(
        summary="The largest value on the Collatz trajectory of n.",
        meaning="27 climbs to 9232 before falling to 1. It is n itself when the trajectory never rises above its start.",
        calculation="Follows n → n/2 or 3n + 1 to 1, keeping the maximum.",
        oeis="A025586",
    ),
    "collatz_stopping_time": dict(
        summary="Collatz steps until the value is first below n.",
        meaning="1 for every even n and 3 for every n = 4k + 1 above 1. The Collatz conjecture is equivalent to this being finite for every n > 1.",
        calculation="Follows n → n/2 or 3n + 1 until it is below n; 0 for n = 1.",
        notes="Counts 3n + 1 and the halving after it as two steps, like the Collatz step count. A126241 counts them as one.",
        oeis="A102419",
    ),
    "aliquot_kind": dict(
        summary="How the aliquot sequence n, s(n), s(s(n)), … ends, where s is the sum of proper divisors.",
        meaning="terminating: reaches 0 (through a prime and 1). perfect: s(n) = n. amicable: n is in a cycle of two. sociable: n is in a longer cycle. "
                "aspiring: reaches a perfect number other than n. It may also run into an amicable pair or a sociable cycle. "
                "unknown: still running at the limits. The smallest open case is 276.",
        calculation="Factors each term, until 0, a repeat, the maximum number of steps, or a term with too many digits. Aliquot length says which limit stopped it.",
        notes="Parameterized by max_steps and max_term_digits. " + LIMITS + " OEIS lists the starts that are still open.",
        oeis="A131884",
    ),
    "aliquot_length": dict(
        summary="How many different terms the aliquot sequence of n has, counting n and the final 0.",
        meaning="2 for n = 1, 3 for primes, 1 for perfect numbers, 2 for amicable ones. 138 has 179 terms and climbs to 179931895322.",
        calculation="Follows the sequence as in aliquot fate. If a limit stops it, says after how many steps and how large the term was.",
        notes="Parameterized by max_steps and max_term_digits. " + LIMITS,
        oeis="A098007",
    ),
    "amicable_partner": dict(
        summary="The other member of an amicable pair.",
        meaning="220 and 284: the proper divisors of each add up to the other. Undefined for numbers that aren't amicable.",
        calculation="m = s(n); amicable when s(m) = n and m ≠ n.",
        notes="OEIS lists the amicable numbers.",
        oeis="A063990",
    ),
    "lychrel_steps": dict(
        summary="How many times n must be added to its reversal to reach a palindrome.",
        meaning="59 → 154 → 605 → 1111. 89 needs 24 steps. 196 is the smallest number for which no palindrome is known (a Lychrel candidate).",
        calculation="Repeats n + reverse(n); 0 if n is already a palindrome. Given up after max_steps.",
        notes="Parameterized by max_steps. " + LIMITS,
        oeis="A033665",
    ),
    "sqrt_cf_period": dict(
        summary="The length of the repeating part of the continued fraction of √n.",
        meaning="√7 = [2; 1, 1, 1, 4, …] has period 4. 0 for squares. Odd periods are exactly those for which x² − n·y² = −1 has a solution.",
        calculation="The exact integer algorithm, until the partial quotient 2⌊√n⌋.",
        notes="Parameterized by max_period. " + LIMITS,
        oeis="A003285",
    ),
    "pell_solution": dict(
        summary="The smallest x, y ≥ 1 with x² − n·y² = 1.",
        meaning="All other solutions are powers of x + y√n. The size is unpredictable: n = 61 needs x = 1766319049. Undefined for squares.",
        calculation="The convergent of √n at the end of its first period, squared if the period is odd.",
        notes="Parameterized by max_period. " + LIMITS + " OEIS lists x; y is A002349.",
        oeis="A002350",
    ),
}

register_docs("integer", D)
