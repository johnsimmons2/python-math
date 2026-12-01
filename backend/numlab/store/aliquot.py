"""Dense store of s(n) = σ(n) − n (the sum of proper divisors) for every n, in uint32 .npy blocks.

Block k holds s(n) for n in [k*SPAN, (k+1)*SPAN). Blocks are sieved independently in parallel
batch-pool workers and reused by every scan that needs s(n) for all n: amicable pairs and
sociable cycles now, abundance scans later. σ(n) is s(n) + n."""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np
from numba import njit

SPAN = 10_000_000  # numbers per block (40 MB on disk)
SEGMENT = 1 << 20
MAX_N = 10**9  # s(n) ≤ 4.19·n up to here (the maximum is at n = 735134400), so it fits in 32 bits
MAX_CYCLE = 64


@njit(cache=True)
def _segment(lo, hi):
    """s(n) for n in [lo, hi): each divisor pair (d, n/d) with d ≤ √n is added once."""
    out = np.zeros(hi - lo, np.int64)
    d = 1
    while d * d < hi:
        first = max(d * d, ((lo + d - 1) // d) * d)
        for m in range(first, hi, d):
            if m == 0:
                continue
            q = m // d
            if d == 1:
                if m > 1:
                    out[m - lo] += 1
            elif q == d:
                out[m - lo] += d
            else:
                out[m - lo] += d + q
        d += 1
    return out


def s_range(lo: int, hi: int, tick=None) -> np.ndarray:
    out = np.empty(hi - lo, np.uint32)
    for a in range(lo, hi, SEGMENT):
        b = min(a + SEGMENT, hi)
        out[a - lo : b - lo] = _segment(a, b)
        if tick:
            tick(b - lo, hi - lo)
    return out


def block_path(data_dir: Path, k: int) -> Path:
    return Path(data_dir) / "seq" / "aliquot" / f"block_{k:06d}.npy"


def write_block(data_dir: Path, k: int, tick=None) -> int:
    """Sieve block k and atomically write it. (Runs in a worker.)"""
    path = block_path(data_dir, k)
    if path.exists():
        return k
    arr = s_range(k * SPAN, (k + 1) * SPAN, tick)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".tmp{os.getpid()}.npy")
    np.save(tmp, arr)
    os.replace(tmp, path)
    return k


def missing_blocks(data_dir: Path, upto: int) -> list[int]:
    return [k for k in range(upto // SPAN + 1) if not block_path(data_dir, k).exists()]


def load(data_dir: Path, upto: int, tick=None) -> np.ndarray:
    """s(0..upto) in memory (blocks must be present)."""
    out = np.empty(upto + 1, np.uint32)
    for k in range(upto // SPAN + 1):
        a, b = k * SPAN, min((k + 1) * SPAN, upto + 1)
        out[a:b] = np.load(block_path(data_dir, k), mmap_mode="r")[: b - a]
        if tick:
            tick()
    return out


@njit(cache=True)
def _cycles(s, lo, hi, found, lens):
    """Smallest members in [lo, hi) of cycles whose terms all lie inside the array."""
    n_max = len(s) - 1
    cnt = 0
    for n in range(lo, hi):
        x = n
        for k in range(1, MAX_CYCLE + 1):
            x = s[x]
            if x < n or x > n_max:  # not the smallest member, or leaves the range
                break
            if x == n:
                if cnt < len(found):
                    found[cnt] = n
                    lens[cnt] = k
                cnt += 1
                break
    return cnt


def cycles(s: np.ndarray, min_len: int, max_len: int, tick=None) -> list[list[int]]:
    """Aliquot cycles with every member in the array, ordered by smallest member."""
    out = []
    step = 1 << 20
    found, lens = np.empty(1 << 16, np.int64), np.empty(1 << 16, np.int64)
    for a in range(2, len(s), step):
        cnt = _cycles(s, a, min(a + step, len(s)), found, lens)
        if cnt > len(found):
            raise RuntimeError("more cycles than expected in one chunk")
        for n, k in zip(found[:cnt].tolist(), lens[:cnt].tolist()):
            if min_len <= k <= max_len:
                c, x = [], n
                for _ in range(k):
                    c.append(x)
                    x = int(s[x])
                out.append(c)
        if tick:
            tick(a, len(s))
    return out
