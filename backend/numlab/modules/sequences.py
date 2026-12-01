"""Built-in sequences. Index-addressable ones define ``term(i, params)``; others ``generate``."""

from __future__ import annotations

import gmpy2

from numlab.core.registry import GuardError, SequenceDef, SequenceParam, sequence
from numlab.engine.context import Ticker

COUNT = SequenceParam("count", "Number of terms", "int", 1000)


def _count(params) -> int:
    return int(params.get("count") or 0)


def _indexed(name, label, description, term, start=0):
    def t(i, params):
        return term(i + start)

    sequence(
        SequenceDef(
            name=name,
            label=label,
            cls="integer",
            description=description,
            params=[COUNT],
            term=t,
            length=_count,
        )
    )


sequence(
    SequenceDef(
        name="primes",
        label="Primes",
        cls="integer",
        description="Prime numbers, from the dense prime store (sieved in parallel and cached on disk).",
        params=[
            SequenceParam("upto", "Primes ≤", "int", 1000, "Upper bound (leave empty to use count)"),
            SequenceParam("count", "or first N primes", "int", None),
        ],
        special="primes",
    )
)

_indexed("fibonacci", "Fibonacci", "F(0)=0, F(1)=1, F(n)=F(n−1)+F(n−2)", lambda n: int(gmpy2.fib(n)))
_indexed("lucas", "Lucas", "L(0)=2, L(1)=1, L(n)=L(n−1)+L(n−2)", lambda n: int(gmpy2.lucas(n)))
_indexed("squares", "Squares", "n²", lambda n: n * n)
_indexed("cubes", "Cubes", "n³", lambda n: n**3)
_indexed("triangular", "Triangular", "n(n+1)/2", lambda n: n * (n + 1) // 2)
_indexed("pronic", "Pronic", "n(n+1)", lambda n: n * (n + 1))
_indexed("factorials", "Factorials", "n!", lambda n: int(gmpy2.fac(n)))
_indexed("catalan", "Catalan", "C(n) = binomial(2n, n)/(n+1)", lambda n: int(gmpy2.comb(2 * n, n)) // (n + 1))
_indexed("powers_of_two", "Powers of two", "2ⁿ", lambda n: 1 << n)
_indexed("mersenne", "Mersenne numbers", "2ⁿ − 1 (from n = 1)", lambda n: (1 << n) - 1, start=1)


def _fermat(n):
    if n > 32:
        raise GuardError("Fermat numbers beyond F(32) are too large")
    return (1 << (1 << n)) + 1


_indexed("fermat", "Fermat numbers", "2^(2ⁿ) + 1", _fermat)


def _collatz(params, ctx=None):
    n = int(params.get("start") or 27)
    if n < 1:
        raise GuardError("start must be positive")
    out = [n]
    t = Ticker(1024)
    while n != 1:
        n = n >> 1 if n % 2 == 0 else 3 * n + 1
        out.append(n)
        t()
        if len(out) > 10_000_000:
            raise GuardError("trajectory longer than 10 million steps")
    return out


sequence(
    SequenceDef(
        name="collatz",
        label="Collatz trajectory",
        cls="integer",
        description="n, then n/2 if even or 3n+1 if odd, until reaching 1",
        params=[SequenceParam("start", "Start", "int", 27)],
        generate=_collatz,
    )
)


def _chain(params, step, stop, limit=100_000):
    n = int(params.get("start") or 0)
    out = [n]
    seen = {n}
    t = Ticker(64)
    while not stop(n):
        n = step(n)
        out.append(n)
        t()
        if n in seen:  # a cycle (aliquot: perfect/amicable/sociable numbers)
            break
        seen.add(n)
        if len(out) > limit:
            raise GuardError(f"more than {limit:,} steps")
    return out


def _digit_sum(n):
    s = gmpy2.digits(abs(n))
    return sum(d * s.count(str(d)) for d in range(1, 10))


def _phi(n):
    import flint

    out = 1
    for q, e in flint.fmpz(n).factor():
        q, e = int(q), int(e)
        out *= q ** (e - 1) * (q - 1)
    return out


def _aliquot(n):
    import flint

    if n <= 1:
        return 0
    s = 1
    for q, e in flint.fmpz(n).factor():
        q, e = int(q), int(e)
        s *= (q ** (e + 1) - 1) // (q - 1)
    return s - n


def _positive_start(params):
    if int(params.get("start") or 0) < 1:
        raise GuardError("start must be a positive integer")


sequence(SequenceDef(
    name="digit_sum_chain", label="Digit-sum chain", cls="integer",
    description="n, its digit sum, that number's digit sum, … down to one digit (the digital root)",
    params=[SequenceParam("start", "Start", "int", 99999)],
    generate=lambda p, ctx=None: (_positive_start(p), _chain(p, _digit_sum, lambda n: n < 10))[1],
))
sequence(SequenceDef(
    name="totient_chain", label="Totient chain", cls="integer",
    description="n, φ(n), φ(φ(n)), … down to 1",
    params=[SequenceParam("start", "Start", "int", 1000)],
    generate=lambda p, ctx=None: (_positive_start(p), _chain(p, _phi, lambda n: n == 1))[1],
))
sequence(SequenceDef(
    name="aliquot", label="Aliquot sequence", cls="integer",
    description="n, s(n), s(s(n)), … where s is the sum of proper divisors; stops at 0 or when it repeats (perfect, amicable, sociable). Some starts (e.g. 276) grow for a very long time; the watchdog stops runaway ones.",
    params=[SequenceParam("start", "Start", "int", 220)],
    generate=lambda p, ctx=None: (_positive_start(p), _chain(p, _aliquot, lambda n: n == 0, limit=2000))[1],
))
