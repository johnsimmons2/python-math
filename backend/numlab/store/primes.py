"""Dense prime store: primes kept as uint64 .npy blocks, read via memory-mapping.

Block k holds the primes in [k*SPAN, (k+1)*SPAN). Blocks are sieved independently in parallel
batch-pool workers with a numba segmented sieve. Index lookups (the i-th prime) and
``pi(x)`` use cumulative block counts plus a binary search inside a block.
"""

from __future__ import annotations

import bisect
import json
import math
import os
import threading
from pathlib import Path

import numpy as np
from numba import njit

SPAN = 100_000_000  # numbers per block (~5.4M primes, ~43 MB per block near 1e9)
SEGMENT = 1 << 22


@njit(cache=True)
def _small_primes(limit):
    if limit < 2:
        return np.empty(0, np.int64)
    s = np.ones(limit + 1, np.bool_)
    s[0] = False
    s[1] = False
    i = 2
    while i * i <= limit:
        if s[i]:
            s[i * i :: i] = False
        i += 1
    return np.nonzero(s)[0].astype(np.int64)


@njit(cache=True)
def _sieve_segment(lo, hi, base):
    """Primes in [lo, hi) given all primes <= sqrt(hi)."""
    n = hi - lo
    mark = np.ones(n, np.bool_)
    for p in base:
        if p * p >= hi:
            break
        start = max(p * p, ((lo + p - 1) // p) * p)
        for m in range(start, hi, p):
            mark[m - lo] = False
    for v in range(lo, min(hi, 2)):
        mark[v - lo] = False
    return (np.nonzero(mark)[0] + lo).astype(np.uint64)


def sieve_range(lo: int, hi: int, tick=None) -> np.ndarray:
    base = _small_primes(int(math.isqrt(hi)) + 1)
    parts = []
    seg = lo
    total = hi - lo
    while seg < hi:
        end = min(seg + SEGMENT, hi)
        parts.append(_sieve_segment(seg, end, base))
        seg = end
        if tick:
            tick(seg - lo, total)
    return np.concatenate(parts) if parts else np.empty(0, np.uint64)


def block_path(data_dir: Path, k: int) -> Path:
    return Path(data_dir) / "seq" / "primes" / f"block_{k:06d}.npy"


def write_block(data_dir: Path, k: int, tick=None) -> int:
    """Sieve block k and atomically write it. Returns the prime count. (Runs in a worker.)"""
    arr = sieve_range(k * SPAN, (k + 1) * SPAN, tick)
    path = block_path(data_dir, k)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".tmp{os.getpid()}.npy")
    np.save(tmp, arr)
    os.replace(tmp, path)
    return int(arr.size)


def nth_prime_upper_bound(n: int) -> int:
    if n < 6:
        return 15
    ln = math.log(n)
    return int(n * (ln + math.log(ln))) + 3


class PrimeStore:
    def __init__(self, data_dir: Path):
        self.dir = Path(data_dir) / "seq" / "primes"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.meta_path = self.dir / "meta.json"
        self._lock = threading.Lock()
        self._mmaps: dict[int, np.ndarray] = {}
        self.counts: dict[int, int] = {}
        if self.meta_path.exists():
            self.counts = {int(k): v for k, v in json.loads(self.meta_path.read_text())["counts"].items()}
        # drop entries whose files vanished
        self.counts = {k: v for k, v in self.counts.items() if block_path(self.dir.parents[1], k).exists()}

    def _save(self):
        tmp = self.meta_path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"span": SPAN, "counts": self.counts}))
        os.replace(tmp, self.meta_path)

    def add_block(self, k: int, count: int):
        with self._lock:
            self.counts[k] = count
            self._save()

    def contiguous_blocks(self) -> int:
        k = 0
        while k in self.counts:
            k += 1
        return k

    def sieved_upto(self) -> int:
        return self.contiguous_blocks() * SPAN

    def missing_blocks_for_value(self, x: int) -> list[int]:
        need = x // SPAN + 1
        return [k for k in range(need) if k not in self.counts]

    def missing_blocks_for_count(self, n: int) -> list[int]:
        return self.missing_blocks_for_value(nth_prime_upper_bound(n))

    def _block(self, k: int) -> np.ndarray:
        a = self._mmaps.get(k)
        if a is None:
            a = np.load(block_path(self.dir.parents[1], k), mmap_mode="r")
            self._mmaps[k] = a
        return a

    def _cum(self) -> list[int]:
        cum, s = [], 0
        for k in range(self.contiguous_blocks()):
            s += self.counts[k]
            cum.append(s)
        return cum

    def pi(self, x: int) -> int:
        """Number of primes <= x (blocks covering x must be present)."""
        if x < 2:
            return 0
        k = x // SPAN
        before = sum(self.counts[j] for j in range(k))
        return before + int(np.searchsorted(self._block(k), np.uint64(x), side="right"))

    def window(self, offset: int, limit: int) -> list[int]:
        """Primes with 0-based indices [offset, offset+limit) (blocks must be present)."""
        cum = self._cum()
        out: list[int] = []
        i = offset
        end = offset + limit
        while i < end:
            k = bisect.bisect_right(cum, i)
            if k >= len(cum):
                break
            start = cum[k - 1] if k else 0
            blk = self._block(k)
            take = blk[i - start : min(end - start, len(blk))]
            out.extend(int(v) for v in take)
            i += len(take)
            if not len(take):
                break
        return out
