from .primes import read_primes_from_file, write_primes_to_file, Primes
from .uni_math import prime_factorization, prime_coordinates, digital_residues, relative_primes,    \
    proper_divisors, primes_less_than, is_factorial, is_perfect, is_semiperfect, is_binomial,       \
    is_perfect_n, is_fibonacci, is_triangular, is_pronic, is_fermat, is_lucas, is_catalan
from sympy.ntheory.factor_ import is_carmichael


class Uniton:
    def __str__(self):
        return self.__repr__()
    
    def __repr__(self):
        return f"U({self.value})"
    
    def __init__(self, value):
        self.value = value
        
        prime_factor = prime_factorization(value)
        digital_residue = digital_residues(value)
        relative_prime = relative_primes(value, prime_factor)
        proper_divisor = proper_divisors(value)
        primes_less = primes_less_than(value)
        
        proper_divisor_sum = sum(i for i in proper_divisor)
        abundancy = proper_divisor_sum - value
        
        self.i_digital_root = digital_residue[-1] if digital_residue else 0
        self.i_factor_sum = sum(prime_factor)
        self.i_max_prime_factor = max(prime_factor) if prime_factor else 0
        self.i_min_prime_factor = min(prime_factor) if prime_factor else 0
        self.i_mod9 = value % 9
        self.i_euler_totient = len(relative_prime) if relative_prime else 0
        self.i_abundancy = abundancy
        self.i_deficiency = abundancy
        
        self.l_primes_less_than = primes_less
        self.l_relative_primes = relative_prime
        self.l_prime_factors = prime_factor
        self.l_proper_divisors = proper_divisor
        self.l_prime_coordinates = prime_coordinates(value)
        self.l_digital_residues = digital_residue
        
        self.is_prime = len(prime_factor) == 1 and prime_factor[0] == value
        self.is_perfect = is_perfect(value)
        self.is_deficient = abundancy < 0
        self.is_abundant = abundancy > 0
        self.is_factorial = is_factorial(value)
        self.is_palindrome = str(value) == str(value)[::-1]
        self.is_twin_prime = self.is_prime and (self.value + 2 in Primes.PRIME_NUMBERS or self.value - 2 in Primes.PRIME_NUMBERS)
        self.is_square = float(value ** 0.5).is_integer()
        self.is_prime_power = self.is_prime or len(set(prime_factor)) == 1
        self.is_semi_prime = len(prime_factor) == 2
        self.is_semiperfect = is_semiperfect(value, proper_divisor)
        self.is_fibonacci = is_fibonacci(value)
        self.is_triangular = is_triangular(value)
        self.is_pronic = is_pronic(value)
        self.is_weird = self.is_abundant and not self.is_semiperfect
        self.is_armstrong = len(str(value)) == sum(int(i) ** len(str(value)) for i in str(value))
        self.is_evil = bin(value).count('1') % 2 == 0
        self.is_perfect_n = is_perfect_n(value)
        self.is_binomial = is_binomial(value)
        self.is_carmichael = is_carmichael(value) == 1 or is_carmichael(value) == True
        self.is_fermat = is_fermat(value)
        self.is_lucas = is_lucas(value)
        self.is_catalan = is_catalan(value)
        
    def __eq__(self, other):
        if isinstance(other, Uniton):
            return self.value == other.value
        return False
    
    def __hash__(self):
        return hash(self.value)