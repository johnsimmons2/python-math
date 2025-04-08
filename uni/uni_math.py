from functools import reduce
import math
from fractions import Fraction
from operator import mul
from . import Primes
from sympy import binomial, catalan, factorint
from sympy.ntheory import perfect_power


def is_catalan(n, max_index=100):
    for i in range(max_index):
        if catalan(i) == n:
            return True
        if catalan(i) > n:
            break
    return False

def is_binomial(n, max_k=200):
    for k in range(1, max_k):
        for r in range(1, k):
            b = binomial(k, r)
            if b == n:
                return True
            if b > n:
                break
    return False

def is_lucas(n):
    if n < 0:
        return False
    a, b = 2, 1
    while a < n:
        a, b = b, a + b
    return a == n

def is_fermat(n):
    if n < 3:
        return False
    if (n - 1) <= 0:
        return False
    exp = math.log2(n - 1)
    return exp.is_integer() and math.log2(exp).is_integer()

def is_perfect_n(n):
    return perfect_power(n)

def is_semiperfect(n, divisors):
    if n <= 1:
        return False
    
    divisors_sum = sum(divisors)
    if divisors_sum == n:
        return True
    
    subset_sum = [False] * (n + 1)
    subset_sum[0] = True
    
    for divisor in divisors:
        for j in range(n, divisor - 1, -1):
            subset_sum[j] = subset_sum[j] or subset_sum[j - divisor]
    
    return subset_sum[n]

def is_triangular(n):
    x = 8 * n + 1
    s = math.isqrt(x)
    return s * s == x

def is_pronic(n):
    k = math.isqrt(n)
    return k * (k + 1) == n

def is_fibonacci(n):
    def is_perfect_square(x):
        s = math.isqrt(x)
        return s * s == x
    return is_perfect_square(5 * n * n + 4) or is_perfect_square(5 * n * n - 4)

def is_factorial(n):
    if n <= 1:
        return False
    
    i = 1
    while math.factorial(i) <= n:
        if math.factorial(i) == n:
            return True
        i += 1
    
    return False

def is_perfect(n):
    if n <= 1:
        return False
    
    divisors_sum = 1  
    for i in range(2, int(n**0.5) + 1):
        if n % i == 0:
            divisors_sum += i
            if i != n // i:
                divisors_sum += n // i
    
    return divisors_sum == n    

def proper_divisors(n):
    factors = []
    tmp = int(n)
    
    # Iterate from 1 to the value
    for i in range(1, tmp + 1):
        if tmp % i == 0 and i != tmp:
            factors.append(i)
    
    return factors

def relative_primes(n, prime_factors):
    coprimes = []
    factors = set(prime_factors) 
    for i in range(1, int(n)):
        is_coprime = True
        for factor in factors:
            if i % factor == 0:
                is_coprime = False
                break
        if is_coprime:
            coprimes.append(i)
    
    return coprimes

def primes_less_than(n):
    n = int(n)
    if n <= 2:
        return []
    
    # Initialize a list to track prime status of numbers
    primes = [True] * n
    primes[0] = primes[1] = False  # 0 and 1 are not prime
    
    # Mark non-prime numbers
    for i in range(2, int(n**0.5) + 1):
        if primes[i]:
            for j in range(i * i, n, i):
                primes[j] = False

    # Return all numbers that are marked as prime
    return [i for i in range(n) if primes[i]]

def digital_residues(n):
    val = int(n)
    residues = []
    while val > 9:
        val = sum([int(i) for i in str(val)])
        residues.append(val)
    return residues

def prime_factorization(n):
    factors = []
    for prime in Primes.PRIME_NUMBERS:
        if prime * prime > n:  # No need to check beyond the square root of n
            break
        exponent = 0
        while n % prime == 0:
            n //= prime
            exponent += 1
            factors.append(prime)

    if n > 1:  # If there's any prime factor left greater than sqrt(n)
        factors.append(n)
    return factors

class PrimeCoordinate:
    def __init__(self, value=0):
        self.value = value
        self.coords = self.eval(value=value)
    
    def __add__(self, other):  # coordinate-wise add
        if isinstance(other, (int, float)):
            return PrimeCoordinate(self.value + other)
        if isinstance(other, PrimeCoordinate):
            max_len = max(len(self.coords), len(other.coords))
            a = self.coords + [0] * (max_len - len(self.coords))
            b = other.coords + [0] * (max_len - len(other.coords))
            return PrimeCoordinate([x + y for x, y in zip(a, b)])
        raise TypeError(f"Unsupported type for addition: {type(other)}")

    def __neg__(self):
        return PrimeCoordinate([-x for x in self.coords])
    
    def __sub__(self, other):
        return self + (-other)

    def __str__(self):
        return f"{self.value} \t <{','.join(map(str, self.coords))}...>"

    def __repr__(self):
        return str(self)

    def shift(self, n):
        if n > 0:
            return PrimeCoordinate([0]*n + self.coords)
        elif n < 0:
            return PrimeCoordinate(self.coords[abs(n):])
        return PrimeCoordinate(self.coords)

    def scale(self, k):
        return PrimeCoordinate([x * k for x in self.coords])
    
    def sum_scale(self, k):
        return PrimeCoordinate([x + (k if x != 0 else x) for x in self.coords])
    
    @staticmethod
    def eval(**args):
        if 'value' in args:
            return prime_coords(args['value'])
        elif 'coords' in args:
            return reduce(mul, (p**e for p, e in zip(Primes.PRIME_NUMBERS, args['coords']) if e != 0), 1)
        return None


def prime_coords(number: int):
    if number == 1:
        return []

    factors = factorint(abs(number))  # {prime: exponent}
    max_prime = max(factors.keys())
    primes = Primes.PRIME_NUMBERS
    max_index = primes.index(max_prime)

    coords = [0] * (max_index + 1)
    for p, exp in factors.items():
        idx = primes.index(p)
        coords[idx] = exp

    return _trim_trailing_zeros(coords)

def prime_coordinates(number: int):
    if number == 1:
        return [0]
    
    if number == 0:
        return None
    
    primeFactors = factorint(number)
    fraction = Fraction(number).limit_denominator()
    if (not isinstance(number, int) and fraction.denominator != 1):
        numerator = _get_prime_coordinates_from_number(fraction.numerator)
        denominator = _get_prime_coordinates_from_number(fraction.denominator)
        result = _add_prime_coordinates(numerator, [-i for i in denominator])
    else:
        result = []
        if len(primeFactors) == 0:
            return result
        highest = max(primeFactors)
        
        primeHighest = Primes.PRIME_NUMBERS.index(highest)
        for i in range(primeHighest, -1, -1):
            coordinate = 0
            while number % Primes.PRIME_NUMBERS[i] == 0:
                number //= Primes.PRIME_NUMBERS[i]
                coordinate += 1
            result.append(coordinate)
        result = list(reversed(result))
    return _trim_trailing_zeros(result)

def sieve_of_eratosthenes(limit):
    # Create a boolean array "prime[0..limit]" and initialize all entries as True
    prime = [True for _ in range(limit + 1)]
    p = 2
    while p * p <= limit:
        # If prime[p] is not changed, then it is a prime
        if prime[p]:
            # Updating all multiples of p to False
            for i in range(p * p, limit + 1, p):
                prime[i] = False
        p += 1
    
    # Collecting all prime numbers
    primes = [p for p in range(2, limit + 1) if prime[p]]
    return primes

def segmented_sieve(n, batch_size=100_000):
    # First find small primes up to √n
    limit = int(math.sqrt(n)) + 1
    small_primes = sieve_of_eratosthenes(limit)
    
    primes = []
    
    # Process in batches
    low = limit
    high = min(limit + batch_size, n)
    
    while low < n:
        prime_range = [True] * (high - low + 1)
        
        # Use the small primes to mark non-primes in the current range
        for p in small_primes:
            # Find the smallest multiple of p in the [low, high] range
            start = max(p * p, (low + p - 1) // p * p)
            for i in range(start, high + 1, p):
                prime_range[i - low] = False
        
        # Collect primes in the current batch
        for i in range(low, high + 1):
            if prime_range[i - low]:
                primes.append(i)
        
        # Move to the next batch
        low = high + 1
        high = min(high + batch_size, n)
    
    return small_primes + primes

def _add_prime_coordinates(primeCoordinates1: list, primeCoordinates2: list):
    result = []
    for i in range(max(len(primeCoordinates1), len(primeCoordinates2))):
        if i >= len(primeCoordinates1):
            result.append(primeCoordinates2[i])
        elif i >= len(primeCoordinates2):
            result.append(primeCoordinates1[i])
        else:
            result.append(primeCoordinates1[i] + primeCoordinates2[i])
    return result

def _get_prime_coordinates_from_number(number: int):
    factorization = []
    for prime in Primes.PRIME_NUMBERS:
        factor = 0
        while number % prime == 0:
            factor += 1
            number //= prime
        factorization.append(factor)
    return factorization

def _trim_trailing_zeros(coordinate_list):
    # Find the last non-zero index
    last_non_zero_index = len(coordinate_list) - 1
    while last_non_zero_index >= 0 and coordinate_list[last_non_zero_index] == 0:
        last_non_zero_index -= 1
    
    # Trim the list up to the last non-zero index
    trimmed_list = coordinate_list[:last_non_zero_index + 2]

    return trimmed_list