"""Offline OEIS support: local copy of the OEIS data lines, a 3-term index, and set matching.

No calls are made to the OEIS search/API. The only network access is an explicit, user-started
download of the two published bulk files (https://oeis.org/stripped.gz and names.gz), which
robots.txt does not disallow. OEIS data is CC BY-SA 4.0; results always link back to oeis.org.

How matching works (a long set vs. OEIS's short stored prefixes)
------------------------------------------------------------------
``stripped.gz`` holds only each sequence's *data line* (its first few dozen terms). A set with
10,000 items can therefore only be checked against what OEIS stores, so:

1. Candidates: every run of 3 consecutive terms of every sequence is hashed into a sorted index.
   The first few hundred 3-term windows of the query vote for (sequence, alignment offset).
   Windows that hit thousands of sequences (1,2,3 / 0,0,0 …) are skipped as uninformative.
2. Verification, two ways:
   * aligned: with the voted offset, count agreeing terms, the agreeing run and the first
     mismatch;
   * value range (sorted sets): within OEIS's stored value range, compare the value sets:
     equal / query ⊂ sequence / sequence ⊂ query, with the counts that differ.
3. Score = specificity of agreeing terms (Σ log10(|t|+2): agreeing on 101,103,107 means more than
   on 1,2,3) minus a penalty for disagreements, with a bonus for full agreement.
4. Coverage is reported explicitly: how many of the query's items could be checked at all.
5. Transforms (as OEIS recommends): divide by the common factor, ignore signs, sort, and first
   differences (e.g. primes → prime gaps).
"""

from __future__ import annotations

import gzip
import json
import math
import os
import re
import sqlite3
import threading
import time
import urllib.request
from array import array
from functools import reduce
from pathlib import Path

import numpy as np

SOURCES = {
    "stripped.gz": "https://oeis.org/stripped.gz",
    "names.gz": "https://oeis.org/names.gz",
}
USER_AGENT = "numlab/0.1 (local single-user math explorer; offline index, no search API use)"
WINDOW = 3
MATCHER_VERSION = 4  # bump when matching/scoring changes, so cached results are recomputed
MAX_QUERY_WINDOWS = 400
COMMON_WINDOW = 3000  # skip windows that hit more sequences than this
MAX_CANDIDATES = 400

_M = 1 << 64
_P = (0x9E3779B97F4A7C15, 0xC2B2AE3D27D4EB4F, 0x165667B19E3779F9)


def window_hash(a: int, b: int, c: int) -> int:
    """Deterministic 64-bit hash of three (arbitrary-size) integers."""
    return ((a % _M) * _P[0] + (b % _M) * _P[1] + (c % _M) * _P[2] + 0x27D4EB2F165667C5) % _M


def oeis_dir(data_dir) -> Path:
    d = Path(data_dir) / "oeis"
    d.mkdir(parents=True, exist_ok=True)
    return d


# ====================================================================== install
def download(data_dir, tick=None):
    """Download the two bulk files (explicitly requested by the user)."""
    d = oeis_dir(data_dir)
    for name, url in SOURCES.items():
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        tmp = d / (name + ".part")
        with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            got = 0
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                got += len(chunk)
                if tick:
                    tick(got, total or None, f"downloading {name}: {got / 2**20:.1f} MB")
        os.replace(tmp, d / name)


def parse_stripped(path: Path):
    """Yield (anum, terms) from stripped.gz. Lines look like ``A000045 ,0,1,1,2,3,5,…``."""
    pat = re.compile(r"A(\d{6,})")
    with gzip.open(path, "rt", encoding="utf-8", errors="replace") as f:
        for line in f:
            if not line or line.startswith("#"):
                continue
            m = pat.search(line)
            if not m or "," not in line:
                continue
            body = line.split(",", 1)[1]
            terms = []
            for t in body.strip().strip(",").split(","):
                t = t.strip()
                if t and (t.lstrip("-").isdigit()):
                    terms.append(int(t))
            yield int(m.group(1)), terms


def parse_names(path: Path):
    pat = re.compile(r"^A(\d{6,})\s+(.*)$")
    with gzip.open(path, "rt", encoding="utf-8", errors="replace") as f:
        for line in f:
            if line.startswith("#"):
                continue
            m = pat.match(line.strip())
            if m:
                yield int(m.group(1)), m.group(2)


def build_index(data_dir, tick=None) -> dict:
    """Parse the downloaded files into oeis.db (terms + names) and the 3-term window index."""
    d = oeis_dir(data_dir)
    stripped, names = d / "stripped.gz", d / "names.gz"
    if not stripped.exists():
        raise FileNotFoundError("stripped.gz has not been downloaded")
    db_tmp = d / "oeis.db.part"
    if db_tmp.exists():
        db_tmp.unlink()
    con = sqlite3.connect(db_tmp)
    con.execute("CREATE TABLE seq (anum INTEGER PRIMARY KEY, n INTEGER, terms TEXT, name TEXT)")
    hs, ss, ps = array("Q"), array("i"), array("h")
    rows, count = [], 0
    for anum, terms in parse_stripped(stripped):
        rows.append((anum, len(terms), ",".join(map(str, terms))))
        for i in range(min(len(terms) - WINDOW + 1, 32767)):
            hs.append(window_hash(terms[i], terms[i + 1], terms[i + 2]))
            ss.append(anum)
            ps.append(i)
        count += 1
        if len(rows) >= 20000:
            con.executemany("INSERT INTO seq(anum, n, terms) VALUES (?,?,?)", rows)
            rows = []
            if tick:
                tick(count, None, f"indexed {count:,} sequences")
    if rows:
        con.executemany("INSERT INTO seq(anum, n, terms) VALUES (?,?,?)", rows)
    if names.exists():
        batch = []
        for anum, name in parse_names(names):
            batch.append((name, anum))
            if len(batch) >= 50000:
                con.executemany("UPDATE seq SET name=? WHERE anum=?", batch)
                batch = []
        if batch:
            con.executemany("UPDATE seq SET name=? WHERE anum=?", batch)
    con.commit()
    con.close()

    h = np.frombuffer(hs, dtype=np.uint64)
    order = np.argsort(h, kind="stable")
    np.save(d / "idx_h.npy.part.npy", h[order])
    np.save(d / "idx_s.npy.part.npy", np.frombuffer(ss, dtype=np.int32)[order])
    np.save(d / "idx_p.npy.part.npy", np.frombuffer(ps, dtype=np.int16)[order])
    for k in ("h", "s", "p"):
        os.replace(d / f"idx_{k}.npy.part.npy", d / f"idx_{k}.npy")
    os.replace(db_tmp, d / "oeis.db")
    meta = {"sequences": count, "windows": int(len(h)), "built_at": time.time(), "version": int(time.time())}
    (d / "meta.json").write_text(json.dumps(meta))
    return meta


def status(data_dir) -> dict:
    d = oeis_dir(data_dir)
    files = {n: (d / n).stat().st_size if (d / n).exists() else None for n in SOURCES}
    meta = json.loads((d / "meta.json").read_text()) if (d / "meta.json").exists() else None
    return {"files": files, "index": meta, "installed": bool(meta and (d / "oeis.db").exists())}


# ====================================================================== lookup
class Index:
    _cache: dict = {}

    def __init__(self, data_dir):
        d = oeis_dir(data_dir)
        self.dir = d
        self.meta = json.loads((d / "meta.json").read_text())
        self.h = np.load(d / "idx_h.npy", mmap_mode="r")
        self.s = np.load(d / "idx_s.npy", mmap_mode="r")
        self.p = np.load(d / "idx_p.npy", mmap_mode="r")
        self.con = sqlite3.connect(d / "oeis.db", check_same_thread=False)
        self.lock = threading.Lock()  # one connection shared by API threads

    @classmethod
    def get(cls, data_dir) -> "Index":
        d = oeis_dir(data_dir)
        version = json.loads((d / "meta.json").read_text())["version"] if (d / "meta.json").exists() else None
        if version is None:
            raise FileNotFoundError("the OEIS index is not installed")
        hit = cls._cache.get(str(d))
        if hit is None or hit.meta["version"] != version:
            hit = cls._cache[str(d)] = Index(data_dir)
        return hit

    def lookup(self, h: int):
        key = np.uint64(h)
        lo = int(np.searchsorted(self.h, key, "left"))
        hi = int(np.searchsorted(self.h, key, "right"))
        return lo, hi

    def sequences(self, anums) -> dict[int, tuple[list[int], str]]:
        out = {}
        anums = list(anums)
        for i in range(0, len(anums), 500):
            chunk = anums[i : i + 500]
            q = f"SELECT anum, terms, name FROM seq WHERE anum IN ({','.join('?' * len(chunk))})"
            with self.lock:
                rows = self.con.execute(q, chunk).fetchall()
            for anum, terms, name in rows:
                out[anum] = ([int(t) for t in terms.split(",")] if terms else [], name or "")
        return out


def anum_str(a: int) -> str:
    return f"A{a:06d}"


def parse_anum(text: str) -> int:
    m = re.search(r"A?(\d{1,7})\b", text.strip().upper().replace("HTTPS://OEIS.ORG/", ""))
    if not m:
        raise ValueError("expected an OEIS A-number such as A000045 or https://oeis.org/A000045")
    return int(m.group(1))


def _spec(v: int) -> float:
    return math.log10(abs(v) + 2)


def _variants(S: list[int]) -> list[tuple[str, list[int]]]:
    out = [("as given", S)]
    if len(S) >= 3:
        g = reduce(math.gcd, (abs(x) for x in S if x), 0)
        if g > 1:
            out.append((f"divided by {g}", [x // g for x in S]))
        if any(x < 0 for x in S):
            out.append(("ignoring signs", [abs(x) for x in S]))
        if S != sorted(S):
            out.append(("sorted", sorted(S)))
    if len(S) >= 6 and all(b > a for a, b in zip(S, S[1:])):
        out.append(("first differences", [b - a for a, b in zip(S, S[1:])]))
    return out


def _verify(V: list[int], T: list[int], d: int) -> dict:
    """Compare query V against sequence T where V[j] corresponds to T[j - d]."""
    j0, j1 = max(0, d), min(len(V), len(T) + d)
    agree = mismatch = run = 0
    first_bad = None
    spec = 0.0
    in_run = True
    for j in range(j0, j1):
        if V[j] == T[j - d]:
            agree += 1
            spec += _spec(V[j])
            if in_run:
                run += 1
        else:
            mismatch += 1
            in_run = False
            if first_bad is None:
                first_bad = {"index": j, "yours": V[j], "oeis": T[j - d], "oeis_index": j - d}
    return {"overlap": max(0, j1 - j0), "agree": agree, "mismatch": mismatch, "run": run, "first_bad": first_bad, "spec": spec, "start": j0, "t_start": j0 - d}


def _value_range(V: list[int], T: list[int]) -> dict | None:
    """Set comparison inside the value range both cover (meaningful for sorted, distinct data)."""
    if len(T) < 3 or len(V) < 3:
        return None
    if any(b <= a for a, b in zip(T, T[1:])):
        return None  # only for strictly increasing OEIS sequences
    lo, hi = max(min(V), T[0]), min(max(V), T[-1])
    if lo > hi:
        return None
    A = {x for x in V if lo <= x <= hi}
    B = {x for x in T if lo <= x <= hi}
    if len(A | B) < 3:
        return None
    both = A & B
    rel = "equal" if A == B else "subset" if A < B else "superset" if A > B else "overlap"
    return {"lo": lo, "hi": hi, "both": len(both), "only_yours": len(A - B), "only_oeis": len(B - A), "relation": rel,
            "spec": sum(_spec(x) for x in both), "examples_only_yours": sorted(A - B)[:200], "examples_only_oeis": sorted(B - A)[:200]}


def match(data_dir, S: list[int], *, total_items: int | None = None, limit: int = 30, tick=None) -> dict:
    """Rank OEIS sequences that plausibly describe the query (see module docstring)."""
    idx = Index.get(data_dir)
    total_items = total_items or len(S)
    results: dict[int, dict] = {}
    for vi, (vname, V) in enumerate(_variants(S)):
        # Vote for (sequence, offset). A window shared by thousands of sequences (2,3,5 / 1,2,3)
        # still counts, but only for sequences that line up from their very start (offset 0 at
        # the query's start), since "starts exactly like the query" is strong evidence.
        keys = []
        for i in range(min(len(V) - WINDOW + 1, MAX_QUERY_WINDOWS)):
            lo, hi = idx.lookup(window_hash(V[i], V[i + 1], V[i + 2]))
            if hi == lo:
                continue
            seqs_i = np.asarray(idx.s[lo:hi], dtype=np.int64)
            offs = i - np.asarray(idx.p[lo:hi], dtype=np.int64)
            if hi - lo > COMMON_WINDOW:
                keep = offs == 0
                seqs_i, offs = seqs_i[keep], offs[keep]
            keys.append(seqs_i * 65536 + (offs + 32768))
            if tick and i % 50 == 0:
                tick()
        if not keys:
            continue
        uniq, counts = np.unique(np.concatenate(keys), return_counts=True)
        top = np.argsort(-counts, kind="stable")[:MAX_CANDIDATES]
        cands = [((int(uniq[k] // 65536), int(uniq[k] % 65536) - 32768), int(counts[k])) for k in top]
        seqs = idx.sequences({a for (a, _), _ in cands})
        for (anum, d), v in cands:
            if anum not in seqs:
                continue
            T, name = seqs[anum]
            al = _verify(V, T, d)
            vr = _value_range(V, T) if vname in ("as given", "sorted") else None
            score = al["spec"] - 2.0 * al["mismatch"] * max(1.0, al["spec"] / max(1, al["agree"]))
            kind = None
            if al["agree"] >= 4 and al["mismatch"] == 0:
                kind = "aligned"
                score += 3
            elif al["run"] >= 6:
                kind = "partial"
            if vr:
                vscore = vr["spec"] - 2.0 * (vr["only_yours"] + vr["only_oeis"])
                if vr["relation"] == "equal" and vr["both"] >= 4 and vscore + 3 > score:
                    kind, score = "same-values", vscore + 3
                elif vr["relation"] == "subset" and vr["both"] >= 4 and kind is None:
                    kind, score = "subset", vr["spec"] * 0.6
                elif vr["relation"] == "superset" and vr["both"] >= 4 and kind is None:
                    kind, score = "superset", vr["spec"] * 0.4
            if kind is None or score <= 0:
                continue
            by_value = kind in ("same-values", "subset", "superset") and vr is not None
            # items at the start of the query that this sequence does not explain (it starts later)
            starts_later = sum(1 for x in V if x < T[0]) if by_value and T else al["start"]
            # evidence saturates: beyond ~40 strong agreements more terms shouldn't keep outranking
            confidence = 100 * (1 - math.exp(-score / 60))
            if vi > 0:
                confidence *= 0.85  # transformed matches rank below direct ones
            # mild prior for OEIS's core sequences (low A-numbers: A000040, A000045, ...)
            score = confidence + 15 * max(0.0, 1 - math.log10(anum + 1) / 6)
            prev = results.get(anum)
            if prev and prev["score"] >= score:
                continue
            checked_upto = al["start"] + al["overlap"]
            results[anum] = {
                "anum": anum_str(anum),
                "name": name,
                "variant": vname,
                "kind": kind,
                "score": round(score, 2),
                "starts_later": starts_later,
                "stored_terms": len(T),
                "stored_max": T[-1] if T else None,
                "alignment": {**al, "offset": d},
                "value_range": vr,
                "coverage": {
                    # how many of the query's items could actually be compared with stored OEIS data
                    "checked": (vr["both"] + vr["only_yours"]) if by_value else al["overlap"],
                    "query_items": len(V),
                    "total_items": total_items,
                    "unchecked": (
                        sum(1 for x in V if x > vr["hi"]) + (total_items - len(V)) if by_value else max(0, total_items - checked_upto)
                    ),
                    "checked_upto_value": vr["hi"] if by_value else (V[checked_upto - 1] if checked_upto else None),
                },
                "preview": T[:24],
                "_votes": v,
            }
    def tier(r):
        if r["kind"] in ("aligned", "same-values"):
            return 0 if r["starts_later"] == 0 else 1  # explains the set from its first item?
        return 1 if r["kind"] in ("subset", "superset") else 2

    ranked = sorted(results.values(), key=lambda r: (tier(r), -r["score"], r["anum"]))[:limit]
    for r in ranked:
        r.pop("_votes", None)
    return {"index_version": idx.meta["version"], "sequences": idx.meta["sequences"], "results": ranked}


def sequence(data_dir, anum: int) -> dict:
    idx = Index.get(data_dir)
    hit = idx.sequences([anum]).get(anum)
    if not hit:
        raise KeyError(f"{anum_str(anum)} is not in the local OEIS copy")
    terms, name = hit
    return {"anum": anum_str(anum), "name": name, "terms": terms}
