"""Record-setting sequences. "Is n a record?" depends on every smaller number, so these are
sequences rather than properties.

* live: highly composite, superabundant and prime-signature representatives are generated from
  products of small primes, without scanning integers;
* precomputed: amicable pairs and sociable cycles use the dense s(n) store, record prime gaps
  the prime blocks. ``requires`` names the blocks the API makes sure exist first."""

from __future__ import annotations

import json
import os

import gmpy2
import numpy as np

import numlab.modules.number_theory  # noqa: F401  (registers the integer class first)
from numlab.core.registry import SequenceDef, SequenceParam, sequence
from numlab.engine.context import tick


def _primes():
    p = 2
    while True:
        yield p
        p = int(gmpy2.next_prime(p))


# =============================================================================== live: records over prime products
def _records(bound: int, value_of_power, better) -> list[int]:
    """All n ≤ bound where a multiplicative function exceeds its value at every smaller number.

    Keeps, over the primes so far, only partial products not dominated by a smaller one with at
    least the same value: a dominated partial could be swapped for the smaller one in any record,
    which would then not be a record."""
    front = [(1, 1)]
    primorial = 1
    for p in _primes():
        primorial *= p
        if primorial > bound:
            return [n for n, _ in front]
        cands = []
        e, pe = 0, 1
        while pe <= bound:
            f = value_of_power(p, e)
            lim = bound // pe
            for n, v in front:
                if n > lim:
                    break
                cands.append((n * pe, v * f))
            e, pe = e + 1, pe * p
        cands.sort(key=lambda c: c[0])
        front = []
        for c in cands:
            if not front or better(c, front[-1]):
                front.append(c)
        tick()


def _first_records(count: int, value_of_power, better) -> list[int]:
    bound = 10**12
    while len(out := _records(bound, value_of_power, better)) < count:
        bound = bound * bound if bound < 10**24 else bound * 10**24
    return out[:count]


def _tau(p, e):
    return e + 1


def _sigma(p, e):
    return (p ** (e + 1) - 1) // (p - 1)


def _more(a, b):
    return a[1] > b[1]


def _more_abundant(a, b):  # σ(a)/a > σ(b)/b, exactly
    return a[1] * b[0] > b[1] * a[0]


def _signature_reps(count: int) -> list[int]:
    """The smallest number of each prime signature: products of primorials, in order."""
    bound = 1000
    while True:
        prims, x = [], 1
        for p in _primes():
            x *= p
            if x > bound:
                break
            prims.append(x)
        out = [1]
        for q in prims:  # multiply in every power of each primorial
            layer = out
            while layer:
                layer = [n * q for n in layer if n * q <= bound]
                out = out + layer
            tick()
        if len(out) >= count:
            return sorted(out)[:count]
        bound = bound * bound if bound < 10**12 else bound * 10**6


def _count_param(default: int, most: int) -> SequenceParam:
    return SequenceParam("count", "Number of terms", "int", default, f"1 to {most:,}", min=1, max=most)


sequence(SequenceDef(
    name="highly_composite", label="Highly composite numbers", cls="integer",
    description="Numbers with more divisors than every smaller number (A002182)",
    params=[_count_param(100, 2000)],
    generate=lambda p, ctx=None: _first_records(p["count"], _tau, _more),
))
sequence(SequenceDef(
    name="superabundant", label="Superabundant numbers", cls="integer",
    description="Numbers with a larger σ(n)/n than every smaller number (A004394)",
    params=[_count_param(100, 1000)],
    generate=lambda p, ctx=None: _first_records(p["count"], _sigma, _more_abundant),
))
sequence(SequenceDef(
    name="signature_representatives", label="Prime signature representatives", cls="integer",
    description="The smallest number with each prime signature; equally, the products of primorials (A025487)",
    params=[_count_param(500, 200_000)],
    generate=lambda p, ctx=None: _signature_reps(p["count"]),
))


# =============================================================================== precomputed: aliquot cycles
def _data_dir():
    from numlab.engine import tasks

    return tasks._data_dir


def _upto(default: int, most: int, least: int = 2) -> SequenceParam:
    return SequenceParam("upto", "Up to", "int", default, f"at most {most:,}", min=least, max=most)


def _cycles(upto: int, min_len: int, max_len: int) -> list[int]:
    from numlab.store import aliquot

    s = aliquot.load(_data_dir(), upto, tick=tick)
    return [n for c in aliquot.cycles(s, min_len, max_len, tick=tick) for n in c]


CYCLES_MAX = 200_000_000

sequence(SequenceDef(
    name="amicable_pairs", label="Amicable pairs", cls="integer",
    description="Pairs whose members are each the sum of the other's proper divisors (A259180), smaller member first. "
                "Lists the pairs with both members in range. Uses a stored table of s(n), about 4 bytes per number.",
    params=[_upto(100_000, CYCLES_MAX)],
    requires=lambda p: ("aliquot", p["upto"]),
    generate=lambda p, ctx=None: _cycles(p["upto"], 2, 2),
))
sequence(SequenceDef(
    name="sociable_cycles", label="Sociable cycles", cls="integer",
    description="Aliquot cycles of three or more numbers, each cycle in order from its smallest member. "
                "Lists the cycles with every member in range. Uses a stored table of s(n), about 4 bytes per number.",
    params=[_upto(2_000_000, CYCLES_MAX)],
    requires=lambda p: ("aliquot", p["upto"]),
    generate=lambda p, ctx=None: _cycles(p["upto"], 3, 64),
))


# =============================================================================== precomputed: record prime gaps
def block_gaps(data_dir, k: int) -> dict:
    """First and last prime of block k and the record gaps inside it, stored next to the block."""
    from numlab.store.primes import block_path

    path = block_path(data_dir, k).with_name(f"gaps_{k:06d}.json")
    if path.exists():
        return json.loads(path.read_text())
    a = np.load(block_path(data_dir, k), mmap_mode="r")
    gaps = np.diff(a).astype(np.int64)
    best = np.maximum.accumulate(gaps)
    idx = np.nonzero(np.concatenate(([True], best[1:] > best[:-1])))[0]
    out = {"first": int(a[0]), "last": int(a[-1]), "records": [[int(a[i]), int(gaps[i])] for i in idx]}
    tmp = path.with_suffix(f".tmp{os.getpid()}")
    tmp.write_text(json.dumps(out))
    os.replace(tmp, path)
    return out


def _record_gaps(upto: int) -> list[int]:
    from numlab.store.primes import SPAN

    out, best, last = [], 0, None
    for k in range(upto // SPAN + 1):
        b = block_gaps(_data_dir(), k)
        tick(k)
        head = [[last, b["first"] - last]] if last is not None else []
        for p, g in head + b["records"]:
            if p + g > upto:
                break
            if g > best:
                best = g
                out.append(p)
        last = b["last"]
    return out


sequence(SequenceDef(
    name="record_prime_gaps", label="Record prime gaps", cls="integer",
    description="Primes followed by a larger gap than any smaller prime (A002386); the next prime is in range too. Uses the prime store.",
    params=[_upto(100_000_000, 10**11, least=3)],
    requires=lambda p: ("primes", p["upto"]),
    generate=lambda p, ctx=None: _record_gaps(p["upto"]),
))
