"""Integer properties, ported from the legacy ``uni`` package.

Changes from the legacy code:
  * computed lazily, one property at a time (was: ~40 eagerly per Uniton);
  * divisors / totient / sigma derive from the factorization (was: O(n) loops);
  * twin-prime test uses primality tests (was: O(n) list membership);
  * deficiency/abundance fixed (legacy ``i_deficiency`` was a copy of ``i_abundancy``).
"""

from __future__ import annotations

import math
from functools import reduce
from operator import mul

import flint
import gmpy2

from numlab.core.registry import GuardError, LimitError, object_class, prop, setting
from numlab.engine.context import Ticker, tick

object_class("integer", "Integer", "Arbitrary-size integers")

PROVEN_PRIME_DIGITS = 300  # above this, primality is BPSW-probable (no known counterexample)

# Size guards (Options → Size guards). A guard names its setting, and its result is never
# cached, so raising the limit recomputes the value.
ARMSTRONG_DIGITS = setting("guards.armstrong_max_digits", "int", 10_000, min=1, max=10**8, unit="digits",
                           label="Armstrong check: max digits", description="Largest number of digits for which the Armstrong (narcissistic) test runs.")
PRIME_PI_MAX = setting("guards.prime_pi_max_n", "int", 10**9, min=10, max=10**13, label="π(n): largest n",
                       description="π(n) is computed for n up to this value.")
PRIME_COORD_MAX = setting("guards.prime_coordinates_max_prime", "int", 10**7, min=2, max=10**10,
                          label="Prime coordinates: largest prime", description="Prime coordinates are listed when the largest prime factor is at most this (the vector has one entry per prime up to it).")
DIVISOR_CAP = setting("guards.divisor_list_cap", "int", 100_000, min=1, max=10**8, unit="divisors",
                      label="Divisor list cap", description="Divisors are listed only when there are at most this many.")
SEMIPERFECT_MAX = setting("guards.semiperfect_max_n", "int", 10**8, min=1, max=10**10, label="Semiperfect check: largest n",
                          description="The subset-sum check for semiperfect (and so weird) numbers runs for n up to this value; it needs about n bits of memory.")


COLLATZ_STEPS = setting("limits.collatz_max_steps", "int", 10_000_000, min=1, max=10**10, unit="steps", label="Collatz: max steps",
                        description="Collatz trajectories are followed for at most this many steps.")


def collatz_limit(steps: int):
    if steps > COLLATZ_STEPS.value:
        raise LimitError(f"more than {COLLATZ_STEPS.value:,} Collatz steps (Options → Iteration limits → Collatz: max steps)")


def _limit(what: str, cap: int, label: str):
    raise LimitError(f"{what}; the limit is {cap:,} (Options → Size guards → {label})")


def _positive(n: int, what: str = "this property"):
    if n < 1:
        raise GuardError(f"{what} is defined for positive integers")


def _digits(n: int) -> str:
    return gmpy2.digits(abs(n))


# =============================================================================== basic / digits
@prop("integer", result_type="int", cost="trivial", group="Digits", label="digits")
def num_digits(n, p):
    """Number of decimal digits of |n|."""
    return len(_digits(n))


@prop("integer", result_type="int", cost="trivial", group="Digits", label="digit sum")
def digit_sum(n, p):
    s = _digits(n)
    return sum(d * s.count(str(d)) for d in range(1, 10))


@prop("integer", result_type="int", cost="trivial", group="Digits", label="digital root", deps=["digit_sum"],
      trajectory={"sequence": "digit_sum_chain", "param": "start", "label": "digit-sum chain"})
def digital_root(n, p):
    """Repeated digit sum until one digit remains (legacy: last of digital_residues)."""
    if n == 0:
        return 0
    return 1 + (abs(n) - 1) % 9


@prop("integer", result_type="bool", cost="trivial", group="Digits", label="palindrome")
def is_palindrome(n, p):
    s = _digits(n)
    return s == s[::-1]


@prop("integer", result_type="bool", cost="cheap", group="Digits", label="Armstrong (narcissistic)")
def is_armstrong(n, p):
    """Sum of each digit raised to the number of digits equals n."""
    if n < 0:
        return False
    s = _digits(n)
    if len(s) > ARMSTRONG_DIGITS.value:
        _limit(f"{len(s):,} digits", ARMSTRONG_DIGITS.value, "Armstrong check: max digits")
    k = len(s)
    return sum(s.count(str(d)) * d**k for d in range(1, 10)) == n


@prop("integer", result_type="int", cost="trivial", group="Binary", label="bit length")
def bit_length(n, p):
    return n.bit_length()


@prop("integer", result_type="int", cost="trivial", group="Binary", label="popcount (1-bits)")
def popcount(n, p):
    return int(gmpy2.popcount(abs(n)))


@prop("integer", result_type="bool", cost="trivial", group="Binary", label="evil", deps=["popcount"])
def is_evil(n, p):
    """Even number of 1s in binary."""
    return p.popcount % 2 == 0


# =============================================================================== primes & factors
@prop("integer", result_type="bool", cost="cheap", group="Primes")
def is_prime(n, p):
    """Proven for up to 300 digits; BPSW probable-prime test beyond that."""
    if n < 2:
        return False
    if n < 2**64:
        return bool(gmpy2.is_prime(n))
    if len(_digits(n)) <= PROVEN_PRIME_DIGITS:
        return bool(flint.fmpz(n).is_prime())
    return bool(gmpy2.is_bpsw_prp(n))


@prop("integer", result_type="factorization", cost="expensive", group="Primes")
def factorization(n, p):
    """Prime factorization as [prime, exponent] pairs. Very large hard composites may time out."""
    _positive(n, "factorization")
    if n == 1:
        return []
    if n < 2**64 or not p.is_prime:
        tick()
        fs = flint.fmpz(n).factor()
        tick()
        return [[int(q), int(e)] for q, e in sorted(fs, key=lambda t: int(t[0]))]
    return [[n, 1]]


@prop("integer", result_type="int_list", cost="moderate", group="Primes", label="prime factors", deps=["factorization"])
def prime_factors(n, p):
    """Distinct prime factors."""
    return [q for q, _ in p.factorization]


@prop("integer", result_type="int", cost="moderate", group="Primes", label="ω (distinct primes)", deps=["factorization"])
def omega(n, p):
    return len(p.factorization)


@prop("integer", result_type="int", cost="moderate", group="Primes", label="Ω (with multiplicity)", deps=["factorization"])
def big_omega(n, p):
    return sum(e for _, e in p.factorization)


@prop("integer", result_type="int", cost="moderate", group="Primes", label="largest prime factor", deps=["factorization"])
def largest_prime_factor(n, p):
    f = p.factorization
    if not f:
        raise GuardError("1 has no prime factors")
    return f[-1][0]


@prop("integer", result_type="int", cost="moderate", group="Primes", label="smallest prime factor", deps=["factorization"])
def smallest_prime_factor(n, p):
    f = p.factorization
    if not f:
        raise GuardError("1 has no prime factors")
    return f[0][0]


@prop("integer", result_type="int", cost="moderate", group="Primes", label="radical", deps=["factorization"])
def radical(n, p):
    """Product of distinct prime factors."""
    return reduce(mul, (q for q, _ in p.factorization), 1)


@prop("integer", result_type="bool", cost="moderate", group="Primes", label="semiprime", deps=["big_omega"])
def is_semiprime(n, p):
    return n > 3 and p.big_omega == 2


@prop("integer", result_type="bool", cost="moderate", group="Primes", label="squarefree", deps=["factorization"])
def is_squarefree(n, p):
    return all(e == 1 for _, e in p.factorization)


@prop("integer", result_type="int", cost="moderate", group="Primes", label="Möbius μ", deps=["factorization"])
def mobius(n, p):
    f = p.factorization
    if any(e > 1 for _, e in f):
        return 0
    return -1 if len(f) % 2 else 1


@prop("integer", result_type="bool", cost="moderate", group="Primes", label="prime power", deps=["factorization"])
def is_prime_power(n, p):
    return len(p.factorization) == 1


@prop("integer", result_type="bool", cost="cheap", group="Primes", label="twin prime", deps=["is_prime"])
def is_twin_prime(n, p):
    if not p.is_prime:
        return False
    return bool(gmpy2.is_prime(n - 2) or gmpy2.is_prime(n + 2))


@prop("integer", result_type="int", cost="cheap", group="Primes", label="next prime")
def next_prime(n, p):
    return int(gmpy2.next_prime(n))


@prop("integer", result_type="int", cost="cheap", group="Primes", label="previous prime")
def prev_prime(n, p):
    if n <= 2:
        raise GuardError("no prime below 2")
    if n == 3:
        return 2
    m = n - 1 if n % 2 == 0 else n - 2
    t = Ticker(64)
    while not gmpy2.is_prime(m):
        m -= 2
        t()
    return m


@prop("integer", result_type="int", cost="moderate", group="Primes", label="π(n) (primes ≤ n)")
def prime_pi(n, p):
    if n < 2:
        return 0
    if n > PRIME_PI_MAX.value:
        _limit("n is too large for π(n)", PRIME_PI_MAX.value, "π(n): largest n")
    import sympy

    tick()
    return int(sympy.primepi(n))


@prop("integer", result_type="int_list", cost="moderate", group="Primes", label="prime coordinates", deps=["factorization"])
def prime_coordinates(n, p):
    """Exponent vector over 2, 3, 5, 7, … (legacy PrimeCoordinate): 360 = 2³·3²·5 → [3, 2, 1]."""
    f = p.factorization
    if not f:
        return []
    top = f[-1][0]
    if top > PRIME_COORD_MAX.value:
        _limit(f"largest prime factor {top:,}", PRIME_COORD_MAX.value, "Prime coordinates: largest prime")
    import sympy

    exps = dict(f)
    primes = list(sympy.primerange(2, top + 1))
    return [exps.get(q, 0) for q in primes]


# =============================================================================== divisors
@prop("integer", result_type="int", cost="moderate", group="Divisors", label="τ (divisor count)", deps=["factorization"])
def divisor_count(n, p):
    return reduce(mul, (e + 1 for _, e in p.factorization), 1)


@prop("integer", result_type="int", cost="moderate", group="Divisors", label="σ (divisor sum)", deps=["factorization"])
def divisor_sum(n, p):
    return reduce(mul, ((q ** (e + 1) - 1) // (q - 1) for q, e in p.factorization), 1)


@prop("integer", result_type="int", cost="moderate", group="Divisors", label="aliquot sum", deps=["divisor_sum"],
      trajectory={"sequence": "aliquot", "param": "start", "label": "aliquot sequence"})
def aliquot_sum(n, p):
    """Sum of proper divisors, σ(n) − n."""
    return p.divisor_sum - n


@prop("integer", result_type="int", cost="moderate", group="Divisors", label="abundance", deps=["divisor_sum"])
def abundance(n, p):
    """σ(n) − 2n: positive = abundant, 0 = perfect, negative = deficient."""
    return p.divisor_sum - 2 * n


@prop("integer", result_type="enum", cost="moderate", group="Divisors", label="classification", deps=["abundance"])
def abundancy_class(n, p):
    a = p.abundance
    return "perfect" if a == 0 else ("abundant" if a > 0 else "deficient")


@prop("integer", result_type="int", cost="moderate", group="Divisors", label="φ (Euler totient)", deps=["factorization"])
def euler_phi(n, p):
    return reduce(mul, (q ** (e - 1) * (q - 1) for q, e in p.factorization), 1)


@prop("integer", result_type="int_list", cost="moderate", group="Divisors", deps=["factorization", "divisor_count"])
def divisors(n, p):
    """All divisors, ascending (listed up to the divisor cap in Options, 100,000 by default)."""
    if p.divisor_count > DIVISOR_CAP.value:
        _limit(f"{p.divisor_count:,} divisors", DIVISOR_CAP.value, "Divisor list cap")
    ds = [1]
    for q, e in p.factorization:
        ds = [d * q**k for d in ds for k in range(e + 1)]
        tick()
    return sorted(ds)


@prop("integer", result_type="bool", cost="expensive", group="Divisors", label="semiperfect", deps=["divisors", "abundance"])
def is_semiperfect(n, p):
    """Some subset of the proper divisors sums to n."""
    if n < 2 or p.abundance < 0:
        return False
    if p.abundance == 0:
        return True
    if n > SEMIPERFECT_MAX.value:
        _limit("n is too large for the subset-sum check", SEMIPERFECT_MAX.value, "Semiperfect check: largest n")
    mask = (1 << (n + 1)) - 1
    bits = 1
    for d in p.divisors[:-1]:
        bits = (bits | (bits << d)) & mask
        tick()
        if bits >> n & 1:
            return True
    return False


@prop("integer", result_type="bool", cost="expensive", group="Divisors", label="weird", deps=["abundance", "is_semiperfect"])
def is_weird(n, p):
    """Abundant but not semiperfect."""
    return p.abundance > 0 and not p.is_semiperfect


@prop("integer", result_type="bool", cost="moderate", group="Divisors", label="Carmichael", deps=["factorization", "is_prime"])
def is_carmichael(n, p):
    """Korselt: composite, squarefree, and (q−1) | (n−1) for every prime q | n."""
    if n < 3 or n % 2 == 0 or p.is_prime:
        return False
    f = p.factorization
    return len(f) >= 2 and all(e == 1 and (n - 1) % (q - 1) == 0 for q, e in f)


# =============================================================================== figurate & special forms
@prop("integer", result_type="bool", cost="trivial", group="Special forms", label="square")
def is_square(n, p):
    return n >= 0 and bool(gmpy2.is_square(n))


@prop("integer", result_type="bool", cost="cheap", group="Special forms", label="perfect power")
def is_perfect_power(n, p):
    """n = mᵏ for some k ≥ 2."""
    return n >= 0 and (n in (0, 1) or bool(gmpy2.is_power(n)))


@prop("integer", result_type="bool", cost="trivial", group="Special forms", label="triangular")
def is_triangular(n, p):
    return n >= 0 and bool(gmpy2.is_square(8 * n + 1))


@prop("integer", result_type="bool", cost="trivial", group="Special forms", label="pronic")
def is_pronic(n, p):
    """n = k(k+1)."""
    if n < 0:
        return False
    k = math.isqrt(n)
    return k * (k + 1) == n


@prop("integer", result_type="bool", cost="trivial", group="Special forms", label="Fibonacci")
def is_fibonacci(n, p):
    return n >= 0 and bool(gmpy2.is_square(5 * n * n + 4) or gmpy2.is_square(5 * n * n - 4))


@prop("integer", result_type="bool", cost="cheap", group="Special forms", label="Lucas")
def is_lucas(n, p):
    if n < 1:
        return False
    a, b = 2, 1
    t = Ticker(256)
    while a < n:
        a, b = b, a + b
        t()
    return a == n or n == 1


@prop("integer", result_type="bool", cost="cheap", group="Special forms", label="factorial")
def is_factorial(n, p):
    if n < 1:
        return False
    f, i = 1, 1
    t = Ticker(64)
    while f < n:
        i += 1
        f *= i
        t()
    return f == n


@prop("integer", result_type="bool", cost="cheap", group="Special forms", label="Catalan")
def is_catalan(n, p):
    if n < 1:
        return False
    c, k = 1, 0
    t = Ticker(64)
    while c < n:
        c = c * 2 * (2 * k + 1) // (k + 2)
        k += 1
        t()
    return c == n


@prop("integer", result_type="bool", cost="trivial", group="Special forms", label="Fermat number")
def is_fermat(n, p):
    """n = 2^(2^k) + 1."""
    m = n - 1
    if m < 2 or m & (m - 1):
        return False
    k = m.bit_length() - 1
    return k > 0 and k & (k - 1) == 0


@prop("integer", result_type="bool", cost="trivial", group="Special forms", label="Mersenne number")
def is_mersenne(n, p):
    """n = 2^k − 1."""
    return n > 0 and (n + 1) & n == 0


@prop("integer", result_type="bool", cost="moderate", group="Special forms", label="perfect", deps=["abundance"])
def is_perfect(n, p):
    return p.abundance == 0


# =============================================================================== dynamics
@prop("integer", result_type="int", cost="cheap", group="Dynamics", label="Collatz steps",
      trajectory={"sequence": "collatz", "param": "start", "label": "Collatz trajectory"})
def collatz_steps(n, p):
    """Steps of n → n/2 or 3n+1 until reaching 1."""
    _positive(n, "Collatz steps")
    steps = 0
    t = Ticker(1024)
    while n != 1:
        n = n >> 1 if n % 2 == 0 else 3 * n + 1
        steps += 1
        collatz_limit(steps)
        t()
    return steps


@prop("integer", result_type="int", cost="moderate", group="Dynamics", label="totient iterations",
      trajectory={"sequence": "totient_chain", "param": "start", "label": "totient chain"})
def totient_iterations(n, p):
    """Applications of φ needed to reach 1 (n, φ(n), φ(φ(n)), …)."""
    _positive(n, "totient iterations")
    steps = 0
    while n != 1:
        n = reduce(mul, (q ** (e - 1) * (q - 1) for q, e in ((int(q), int(e)) for q, e in flint.fmpz(n).factor())), 1)
        steps += 1
        tick()
    return steps
