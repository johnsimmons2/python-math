
from typing import List


def read_primes_from_file(filename='primes.txt'):
    primes = []
    with open(filename, 'r') as file:
        for line in file:
            primes.append(int(line.strip()))
    return primes

def write_primes_to_file(primes, filename='primes.txt'):
    with open(filename, 'w') as file:
        for prime in primes:
            file.write(f"{prime}\n")
            
class Primes:
    PRIME_NUMBERS: List = None

    @classmethod
    def init_primes(cls, primes):
        cls.PRIME_NUMBERS = primes