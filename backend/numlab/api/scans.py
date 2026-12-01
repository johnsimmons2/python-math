"""Whole-collection scans: filtered sub-collections and property statistics.

Both split a base collection into chunks and run ``scan_chunk`` jobs on the batch pool in
parallel. A chunk whose job fails (e.g. one object hits the inactivity timeout) is counted
as "failed" rather than aborting the scan; the count is reported to the user.
"""

from __future__ import annotations

import asyncio
import math
from collections import Counter
from fractions import Fraction

from numlab.api.formulas import payload as formula_payload
from numlab.core.conditions import describe as describe_cond
from numlab.core.numbers import int_key, to_wire
from numlab.core.registry import REGISTRY, is_error
from numlab.engine.supervisor import JobError

MAX_FILTER_BASE = 200_000_000
MAX_FILTER_RESULT = 20_000_000
PERSIST_SCAN_LIMIT = 200_000  # persist scanned values (moderate+ cost) for scans up to this size


def _chunk_size(n: int) -> int:
    return max(2000, min(50_000, n // 400 + 1))


class Scanner:
    def __init__(self, collections, sup, store, settings):
        self.col = collections
        self.sup = sup
        self.store = store
        self.settings = settings
        self._filter_tasks: dict[str, asyncio.Task] = {}
        self._limited: set[str] = set()  # filters whose result depends on an Options limit

    # ------------------------------------------------------------------ chunk runner
    async def _run_chunks(self, base, cls, ranges, owner, label, *, props=None, where=None, mode="all", negate=False,
                          extra_formulas=None):
        """ranges: list of (offset, count) in the base collection. Yields per-range results in order."""
        sem = asyncio.Semaphore(max(2, self.settings.batch_workers * 2))
        out: list = [None] * len(ranges)
        failed = 0
        total = len(ranges)

        async def run(i, off, cnt):
            nonlocal failed
            async with sem:
                vals = await self.col.window(base, off, cnt, owner)
                names = list(props or []) + [c["prop"] for c in (where or [])]
                job = self.sup.submit(
                    "scan_chunk",
                    {"cls": cls, "items": vals, "props": props or [], "where": where, "mode": mode, "negate": negate,
                     "formulas": (extra_formulas or []) + formula_payload(cls, names)},
                    pool="batch",
                    priority=15,
                    owner=owner,
                    label=f"{label} · chunk {i + 1}/{total}",
                )
                try:
                    res = await asyncio.wrap_future(job.future)
                except JobError as e:
                    if e.kind == "cancelled":
                        raise
                    failed += len(vals)
                    out[i] = (off, vals, None)
                    return
                out[i] = (off, vals, res)
                if props and len(vals) * len(ranges) <= PERSIST_SCAN_LIMIT:
                    await asyncio.to_thread(self._persist, cls, vals, res["values"])

        await asyncio.gather(*(run(i, off, cnt) for i, (off, cnt) in enumerate(ranges)))
        return out, failed

    def _persist(self, cls, vals, columns):
        rows = []
        keys = [int_key(x) for x in vals]
        for name, col in columns.items():
            if name.split("(", 1)[0] not in REGISTRY.props.get(cls, {}):
                continue  # temporary (metric) expressions are not persisted
            d = REGISTRY.parse_ref(cls, name)
            if d.prop.cost in ("moderate", "expensive"):
                rows.extend((d.hash, k, v) for k, v in zip(keys, col) if not (isinstance(v, dict) and v.get("kind") == "limit"))
        self.store.put_values(rows)

    # ------------------------------------------------------------------ filtered collections
    def title(self, spec: dict) -> str:
        conds = [describe_cond(spec["cls"], c) for c in spec["where"]]
        joined = (" and " if spec["mode"] == "all" else " or ").join(conds)
        if spec["negate"]:
            joined = f"not ({joined})" if len(conds) > 1 else f"not {joined}"
        return f"{joined} · in {self.col.title(spec['base'])}"

    async def filtered(self, spec: dict, owner) -> dict:
        """Materialize a filter spec: {"items": [...], "failed": n}. Cached by spec hash."""
        h = self.col.spec_hash(spec)
        data = await asyncio.to_thread(self.store.get_seq, h)
        if data is not None:
            return data
        task = self._filter_tasks.get(h)
        if task is None or (task.done() and task.exception() is not None):
            task = asyncio.ensure_future(self._materialize(spec, h, owner))
            self._filter_tasks[h] = task
        return await asyncio.shield(task)

    async def _materialize(self, spec, h, owner):
        base = spec["base"]
        n = await self.col.length(base, owner)
        if n > MAX_FILTER_BASE:
            raise ValueError(f"filtering is limited to {MAX_FILTER_BASE:,} base items for now")
        size = _chunk_size(n)
        ranges = [(o, min(size, n - o)) for o in range(0, n, size)]
        out, failed = await self._run_chunks(
            base, spec["cls"], ranges, owner, f"filter: {self.title(spec)[:60]}",
            where=spec["where"], mode=spec["mode"], negate=spec["negate"],
        )
        items: list[int] = []
        for off, vals, res in out:
            if res is not None:
                items.extend(vals[i] for i in res["match"])
                if len(items) > MAX_FILTER_RESULT:
                    raise ValueError(f"more than {MAX_FILTER_RESULT:,} matches; narrow the condition")
        data = {"items": items, "failed": failed}
        # a result that met an Options limit is kept in memory only (see forget_limited)
        if any(res is not None and res["limited"] for _, _, res in out):
            self._limited.add(h)
        else:
            await asyncio.to_thread(self.store.put_seq, h, data)
        return data

    def forget_limited(self):
        """Settings changed: filters that met a limit are materialized again when next used."""
        for h in self._limited:
            self._filter_tasks.pop(h, None)
        self._limited.clear()

    # ------------------------------------------------------------------ grouping
    def _ranges(self, n: int, scope: str, offset: int, limit: int, sample: int):
        if scope == "page":
            offset = max(0, min(offset, n))
            ranges, sampled = [(offset, min(limit, n - offset))], False
        elif n <= sample:
            ranges, sampled = [(0, n)], False
        else:
            blocks = 20
            per = max(1, sample // blocks)
            ranges, sampled = [((n - per) * b // (blocks - 1), per) for b in range(blocks)], True
        pieces = []
        for off, cnt in ranges:
            for o in range(off, off + cnt, 2000):
                pieces.append((o, min(2000, off + cnt - o)))
        return pieces, sampled

    async def groupby(self, spec: dict, prop: str, scope: str, offset: int, limit: int, sample: int, owner,
                      per_group: int = 300, max_groups: int = 2000):
        """Group the scanned objects by their exact value of `prop`: value -> count + objects."""
        cls = spec["cls"]
        n = await self.col.length(spec, owner)
        pieces, sampled = self._ranges(n, scope, offset, limit, sample)
        out, failed = await self._run_chunks(spec, cls, pieces, owner, f"group by {prop}", props=[prop])
        groups: dict = {}
        for off, vals, res in out:
            if res is None:
                continue
            for x, v in zip(vals, res["values"][prop]):
                key = ("undefined",) if is_error(v) or v is None else ("v", _hashable(v))
                g = groups.get(key)
                if g is None:
                    g = groups[key] = {"value": None if key[0] == "undefined" else v, "undefined": key[0] == "undefined", "count": 0, "items": []}
                g["count"] += 1
                if len(g["items"]) < per_group:
                    g["items"].append(x)

        def order(item):
            key, g = item
            if key[0] == "undefined":
                return (2, 0, "")
            v = g["value"]
            if isinstance(v, bool):
                return (0, int(v), "")
            if isinstance(v, (int, float, Fraction)):
                return (0, v, "")
            return (1, -g["count"], str(v))

        ordered = sorted(groups.items(), key=order)
        scanned = sum(len(vals) for _, vals, res in out if res is not None)
        return {
            "prop": prop,
            "scanned": scanned,
            "failed": failed,
            "sampled": sampled,
            "distinct": sum(1 for k in groups if k[0] != "undefined"),
            "truncated": len(ordered) > max_groups,
            "groups": [
                {
                    "value": to_wire(g["value"]),
                    "undefined": g["undefined"],
                    "count": g["count"],
                    "items": [self.col.objects.wire_item(cls, x) for x in g["items"]],
                }
                for _, g in ordered[:max_groups]
            ],
        }

    # ------------------------------------------------------------------ tab metrics
    async def metrics(self, spec: dict, metrics: list[dict], temp_defs: list[dict], sample: int, owner):
        """Aggregate formula expressions over the collection (sampled when large)."""
        cls = spec["cls"]
        n = await self.col.length(spec, owner)
        pieces, sampled = self._ranges(n, "all", 0, 0, sample)
        props = [d["name"] for d in temp_defs]
        out, failed = await self._run_chunks(spec, cls, pieces, owner, "tab metrics", props=props, extra_formulas=temp_defs)
        cols: dict[str, list] = {p: [] for p in props}
        scanned = 0
        for _, vals, res in out:
            if res is None:
                continue
            scanned += len(vals)
            for p in props:
                cols[p].extend(res["values"][p])
        results = []
        for m in metrics:
            ex = cols.get(m.get("expr_prop")) if m.get("expr_prop") else None
            wh = cols.get(m.get("where_prop")) if m.get("where_prop") else None
            rows = range(scanned)
            if wh is not None:
                rows = [i for i in rows if wh[i] is True]
            agg = m["agg"]
            value, note = None, None
            if agg == "count":
                value = len(rows)
            elif agg == "share":
                value = len(rows) / scanned if scanned else None
            else:
                nums = [ex[i] for i in rows if ex is not None and isinstance(ex[i], (int, float, Fraction)) and not isinstance(ex[i], bool)]
                undefined = len(rows) - len(nums)
                if nums:
                    if agg == "sum":
                        value = sum(nums)
                    elif agg == "mean":
                        value = sum(nums) / len(nums) if any(isinstance(v, float) for v in nums) else Fraction(sum(nums), len(nums))
                    elif agg == "min":
                        value = min(nums)
                    elif agg == "max":
                        value = max(nums)
                if undefined:
                    note = f"{undefined:,} undefined"
            results.append({"id": m["id"], "value": to_wire(value), "count": len(rows), "note": note})
        return {"length": n, "scanned": scanned, "sampled": sampled, "failed": failed, "results": results}

    # ------------------------------------------------------------------ statistics
    async def stats(self, spec: dict, props: list[str], scope: str, offset: int, limit: int, sample: int, owner):
        cls = spec["cls"]
        n = await self.col.length(spec, owner)
        if scope == "page":
            offset = max(0, min(offset, n))
            ranges = [(offset, min(limit, n - offset))]
            sampled = False
        elif n <= sample:
            size = _chunk_size(n)
            ranges = [(o, min(size, n - o)) for o in range(0, n, size)]
            sampled = False
        else:
            blocks = 20
            per = max(1, sample // blocks)
            ranges = [((n - per) * b // (blocks - 1), per) for b in range(blocks)]
            sampled = True
        # split ranges into job-sized pieces
        pieces = []
        for off, cnt in ranges:
            for o in range(off, off + cnt, 2000):
                pieces.append((o, min(2000, off + cnt - o)))
        out, failed = await self._run_chunks(spec, cls, pieces, owner, "statistics", props=props)

        idxs, xs = [], []
        cols: dict[str, list] = {p: [] for p in props}
        for off, vals, res in out:
            if res is None:
                continue
            idxs.extend(range(off, off + len(vals)))
            xs.extend(vals)
            for p in props:
                cols[p].extend(res["values"][p])

        result = {
            "length": n,
            "scanned": len(xs),
            "failed": failed,
            "sampled": sampled,
            "sample_note": f"{len(ranges)} evenly spaced blocks of {ranges[0][1]:,}" if sampled else None,
            "range": {"min": to_wire(min(xs)) if xs else None, "max": to_wire(max(xs)) if xs else None},
            "x": _numeric_summary(xs, idxs, xs),
            "props": {},
            "absent": [],
        }
        for p in props:
            meta = REGISTRY.parse_ref(cls, p).prop
            s = _summarize(meta.result_type, cols[p], idxs, xs)
            result["props"][p] = s
            if s["defined"] == 0:
                result["absent"].append({"prop": p, "reason": "undefined for every object"})
            elif meta.result_type == "bool" and s["true"] == 0:
                result["absent"].append({"prop": p, "reason": "never true"})
        return result


# ====================================================================== aggregation helpers
def _hashable(v):
    if isinstance(v, list):
        return tuple(_hashable(x) for x in v)
    if isinstance(v, bool):
        return ("bool", v)
    return v


def _log10(v) -> float | None:
    if v > 0:
        if isinstance(v, Fraction):
            return math.log10(v.numerator) - math.log10(v.denominator)
        return math.log10(v)  # exact enough even for huge ints
    return None


def _as_float(v) -> float | None:
    try:
        f = float(v)
    except OverflowError:
        return None
    return f if math.isfinite(f) else None


def _numeric_summary(nums: list, idxs: list[int], xs: list) -> dict:
    if not nums:
        return {"count": 0}
    s = sorted(nums)
    n = len(s)
    exact = all(isinstance(v, (int, Fraction)) for v in s)
    mean = Fraction(sum(s)) / n if exact else sum(s) / n
    floats = [_as_float(v) for v in s]
    fits = all(f is not None for f in floats)
    std = None
    if fits and n > 1:
        mf = sum(floats) / n
        std = math.sqrt(sum((f - mf) ** 2 for f in floats) / (n - 1))
    distinct = len(set(s))
    lo, hi = s[0], s[-1]
    use_log = lo > 0 and (not fits or (hi / lo > 1e4 and distinct > 30))
    hist = _histogram(s, use_log, distinct)
    # scatter/line series (evenly subsampled)
    step = max(1, len(nums) // 3000)
    series = []
    for i in range(0, len(nums), step):
        v = nums[i]
        y = _log10(v) if use_log else _as_float(v)
        if y is None:
            continue
        xv = xs[i]
        series.append([idxs[i], _log10(xv) if use_log and xv > 0 else _as_float(xv), y])
    return {
        "count": n,
        "min": to_wire(lo),
        "max": to_wire(hi),
        # exact means travel as $frac (the client shows the decimal, click for the fraction)
        "mean": to_wire(mean),
        "median": to_wire(s[(n - 1) // 2]),
        "std": std,
        "distinct": distinct,
        "top": [[to_wire(v), c] for v, c in Counter(s).most_common(8)],
        # full value set when small, so two collections can be compared value by value
        "values": [[to_wire(v), c] for v, c in sorted(Counter(s).items())] if distinct <= 60 else None,
        "hist": hist,
        "log": use_log,
        "series": series,
    }


def _histogram(s: list, use_log: bool, distinct: int) -> dict:
    if distinct <= 40 and all(isinstance(v, int) for v in s) and not use_log:
        c = Counter(s)
        keys = sorted(c)
        return {"kind": "values", "labels": [to_wire(k) for k in keys], "counts": [c[k] for k in keys]}
    vals = [(_log10(v) if use_log else _as_float(v)) for v in s]
    vals = [v for v in vals if v is not None]
    if not vals:
        return {"kind": "none"}
    lo, hi = vals[0], vals[-1]
    if hi == lo:
        return {"kind": "bins", "edges": [lo, lo + 1], "counts": [len(vals)], "log": use_log}
    # round bin width (1, 2 or 5 × 10^k), ~30 bins; integer data never gets sub-integer bins
    raw = (hi - lo) / 30
    mag = 10 ** math.floor(math.log10(raw))
    w = next(m * mag for m in (1, 2, 5, 10) if m * mag >= raw)
    if not use_log and all(isinstance(v, int) for v in s):
        w = max(1, round(w))
    start = math.floor(lo / w) * w
    bins = max(1, math.floor((hi - start) / w) + 1)
    counts = [0] * bins
    for v in vals:
        counts[min(bins - 1, int((v - start) // w))] += 1
    return {"kind": "bins", "edges": [start + i * w for i in range(bins + 1)], "counts": counts, "log": use_log}


def _summarize(result_type: str, col: list, idxs: list[int], xs: list) -> dict:
    errors = sum(1 for v in col if is_error(v) or v is None)
    defined = len(col) - errors
    out = {"type": result_type, "count": len(col), "defined": defined, "errors": errors}
    vals = [v for v in col if not (is_error(v) or v is None)]
    if result_type == "bool":
        t = sum(1 for v in vals if v is True)
        out.update({"true": t, "false": defined - t})
        series = []
        step = max(1, len(col) // 3000)
        for i in range(0, len(col), step):
            v = col[i]
            if v is True or v is False:
                series.append([idxs[i], _as_float(xs[i]) if _as_float(xs[i]) is not None else None, 1 if v else 0])
        out["series"] = series
    elif result_type in ("int", "float", "rational"):
        sel_idx = [idxs[i] for i, v in enumerate(col) if not (is_error(v) or v is None)]
        sel_x = [xs[i] for i, v in enumerate(col) if not (is_error(v) or v is None)]
        out["numeric"] = _numeric_summary(vals, sel_idx, sel_x)
    elif result_type in ("int_list", "factorization"):
        lens = [len(v) for v in vals]
        sel_idx = [idxs[i] for i, v in enumerate(col) if not (is_error(v) or v is None)]
        sel_x = [xs[i] for i, v in enumerate(col) if not (is_error(v) or v is None)]
        out["numeric"] = _numeric_summary(lens, sel_idx, sel_x)
        out["numeric_of"] = "length"
    else:  # enum / str
        c = Counter(str(v) for v in vals)
        out["categories"] = [[k, v] for k, v in (c.most_common() if len(c) <= 60 else c.most_common(20))]
    return out
