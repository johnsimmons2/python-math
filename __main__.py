from multiprocessing import Pool

from termcolor import colored
from newnitons.uni import Uniton, Primes, read_primes_from_file, write_primes_to_file
from newnitons.uni.uni_math import PrimeCoordinate, segmented_sieve
from newnitons.worker import worker_init
import os
import sys
import time
import pickle
import newnitons.uni.uni_util as uu
from sympy.ntheory.generate import primerange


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
        primes_to_gen = 100_000_000
        
        print(f"Generating primes up to {primes_to_gen}...")
        before = time.time()
        newPRIMES = segmented_sieve(primes_to_gen)
        print(f"Generated {len(newPRIMES)} primes in {time.time() - before} seconds")
        with open("primes.pkl", "wb") as f:
            pickle.dump(newPRIMES, f)
        
        # write_primes_to_file(newPRIMES)
    print(f"Initialized {len(newPRIMES)} primes")
    Primes.init_primes(newPRIMES)
    main()