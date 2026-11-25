from multiprocessing import Pool

from termcolor import colored
from uni import Uniton, Primes, read_primes_from_file, write_primes_to_file
from uni.uni_math import PrimeCoordinate, segmented_sieve
from worker import worker_init
import os
import sys
import time
import pickle
import uni.uni_util as uu
from sympy.ntheory.generate import primerange
import math

def main():
    before = time.time()
    unitons = get_unitons(range(10_000))
    after = time.time()
    
    print(f"Time taken: {after - before} seconds")

    # with open("coordinates.txt", "w") as f:
    #     for u in unitons:
    #         coord ="<" + ",".join(list(map(lambda x: str(x), u.l_prime_coordinates))) + "..."
    #         f.write(f"{u.value}\t{coord}\n")

    # pimc = [ PrimeCoordinate(x) for x in range(1, 10_000) ]
    # for p in pimc:
    #     print(colored(p, 'light_cyan'))

    # triangles = uu.query(unitons, is_pronic=True)

    # print(uu.to_int(triangles))
    # # for t in triangles[0:min(100, len(triangles))]:
    # #     uu.clean_print(t)
    # print(uu.find_common_fields(triangles))
    # 
    # ipython kernel install --user --name=newnitons
    # uu.dump_unitons_to_csv(unitons)


from multiprocessing import Pool, cpu_count

def simple_sieve(limit):
    """Return list of primes <= limit using a basic sieve."""
    sieve = [True] * (limit + 1)
    sieve[0:2] = [False, False]
    for p in range(2, int(math.isqrt(limit)) + 1):
        if sieve[p]:
            step = p
            start = p * p
            sieve[start:limit+1:step] = [False] * ((limit - start)//step + 1)
    return [i for i, is_p in enumerate(sieve) if is_p]

def segmented_sieve_chunk(args):
    """Sieve the interval [low, high] using precomputed small primes."""
    low, high, small_primes = args
    size = high - low + 1
    sieve = [True] * size
    for p in small_primes:
        # find the first multiple of p in [low, high]
        start = ((low + p - 1) // p) * p
        for multiple in range(max(start, p*p), high + 1, p):
            sieve[multiple - low] = False
    return [low + i for i, is_p in enumerate(sieve) if is_p and (low + i) >= 2]

def parallel_primes(n, workers=None):
    if workers is None:
        workers = cpu_count()

    # 1) small primes up to sqrt(n) (single process, cheap)
    limit = int(math.isqrt(n)) + 1
    small_primes = simple_sieve(limit)

    # 2) split [limit+1 .. n] into chunks
    chunk_size = (n - limit) // workers + 1
    tasks = []
    start = limit + 1
    for _ in range(workers):
        end = min(start + chunk_size - 1, n)
        tasks.append((start, end, small_primes))
        start = end + 1
        if start > n:
            break

    # 3) run in parallel
    with Pool(processes=workers) as pool:
        parts = pool.map(segmented_sieve_chunk, tasks)

    # 4) merge
    primes = small_primes[:]
    for part in parts:
        primes.extend(part)
    return primes

def get_unitons(x):
    try:
        with open("unicache.pkl", "rb") as f:
            return pickle.load(f)
    except FileNotFoundError:
        print("Cache not found, creating new one")

    try:
        with Pool(9, initializer=worker_init, initargs=(Primes.PRIME_NUMBERS,)) as pool:
            try:
                unitons = pool.map(Uniton, x)
                pool.close()
                pool.join()
                with open("unicache.pkl", "wb") as f:
                    pickle.dump(unitons, f)
                return unitons
            except:
                pool.terminate()
                pool.join()
                raise
    except Exception as e:
        print("Error in multiprocessing")
        print(e)
        raise

if __name__ == "__main__":
    try:
        newPRIMES = []
        with open("primes.pkl", "rb") as f:
            newPRIMES = pickle.load(f)
    except FileNotFoundError:
        primes_to_gen = 5_000_000_000
        
        print(f"Generating primes up to {primes_to_gen}...")
        before = time.time()
        # newPRIMES = segmented_sieve(primes_to_gen)

        newPRIMES = parallel_primes(primes_to_gen)


        print(f"Generated {len(newPRIMES)} primes in {time.time() - before} seconds")
        with open("primes.pkl", "wb") as f:
            pickle.dump(newPRIMES, f)
        with open("primes.txt", "w") as f:
            for x in newPRIMES:
                f.write(f"{x}\n")
        # write_primes_to_file(newPRIMES)
    print(f"Initialized {len(newPRIMES)} primes")
    Primes.init_primes(newPRIMES)
    # main()