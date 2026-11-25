import random

import numpy as np
import sympy

from numlab.core.numbers import int_id, int_key, key_int, pack, to_wire, unpack
from numlab.core.registry import REGISTRY, Resolver
from numlab.modules import load_all
from numlab.store.primes import sieve_range

load_all()


def P(n, name):
    return Resolver(REGISTRY, "integer", n).get(name)


def test_key_encoding_preserves_order():
    rnd = random.Random(1)
    nums = [0, 1, -1, 255, 256, -255, -256, 2**64, -(2**64), 10**500, -(10**500)]
    nums += [rnd.randint(-(10**40), 10**40) for _ in range(500)]
    nums += [rnd.randint(-1000, 1000) for _ in range(200)]
    for n in nums:
        assert key_int(int_key(n)) == n
    assert sorted(nums) == [key_int(k) for k in sorted(int_key(n) for n in nums)]


def test_pack_roundtrip_bigints():
    v = {"a": [2**200, -(3**100), 5, True, None, "x"], "b": [[2, 3], [10**30, 1]]}
    assert unpack(pack(v)) == v


def test_wire_format():
    assert to_wire(5) == 5
    assert to_wire(2**60) == {"$int": str(2**60)}
    big = to_wire(10**3000)
    assert big["$big"]["digits"] == 3001 and big["$big"]["id"].startswith("h:")
    assert int_id(12345) == "12345"
    assert to_wire(float("inf")) == {"$float": "inf"}


def test_arithmetic_functions_match_sympy():
    for n in range(1, 300):
        assert P(n, "euler_phi") == sympy.totient(n)
        assert P(n, "divisor_sum") == sympy.divisor_sigma(n)
        assert P(n, "divisor_count") == sympy.divisor_count(n)
        assert P(n, "mobius") == sympy.mobius(n)
        assert P(n, "is_prime") == sympy.isprime(n)
        assert P(n, "divisors") == sympy.divisors(n)


def test_special_numbers():
    rng = range(1, 3000)
    assert [n for n in range(1, 10000) if P(n, "is_perfect")] == [6, 28, 496, 8128]
    assert [n for n in range(1, 1000) if P(n, "is_weird")] == [70, 836]
    assert [n for n in rng if P(n, "is_carmichael")] == [561, 1105, 1729, 2465, 2821]
    assert [n for n in range(1, 200) if P(n, "is_fibonacci")] == [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144]
    assert [n for n in range(1, 200) if P(n, "is_lucas")] == [1, 2, 3, 4, 7, 11, 18, 29, 47, 76, 123, 199]
    assert [n for n in range(1, 1000) if P(n, "is_factorial")] == [1, 2, 6, 24, 120, 720]
    assert [n for n in range(1, 500) if P(n, "is_catalan")] == [1, 2, 5, 14, 42, 132, 429]
    assert [n for n in range(1, 70000) if P(n, "is_fermat")] == [3, 5, 17, 257, 65537]
    assert P(27, "collatz_steps") == 111
    assert P(360, "prime_coordinates") == [3, 2, 1]
    assert P(1, "largest_prime_factor")["kind"] == "guard"


def test_big_numbers():
    m127 = 2**127 - 1
    assert P(m127, "is_prime") is True
    assert P(m127, "is_mersenne") is True
    f = P(2**128 + 1, "factorization")
    assert f == [[59649589127497217, 1], [5704689200685129054721, 1]]
    assert P(10**5000, "num_digits") == 5001
    assert P(10**5000, "digit_sum") == 1


def test_sieve_matches_sympy():
    got = sieve_range(0, 100_000)
    assert np.array_equal(got, np.array(list(sympy.primerange(0, 100_000)), dtype=np.uint64))
    got = sieve_range(10**9, 10**9 + 10_000)
    assert list(map(int, got)) == list(sympy.primerange(10**9, 10**9 + 10_000))
