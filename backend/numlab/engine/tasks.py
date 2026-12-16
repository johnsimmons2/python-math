"""Task functions executed inside worker processes. Signature: ``fn(ctx, **args)``."""

from __future__ import annotations

import time
from pathlib import Path

_data_dir: Path | None = None


def init_worker(data_dir: str):
    global _data_dir
    _data_dir = Path(data_dir)
    from numlab.modules import load_all

    load_all()


def _ensure(formulas):
    if formulas:
        from numlab.core.formula import ensure_registered
        from numlab.core.registry import REGISTRY

        ensure_registered(REGISTRY, formulas)


def formula_preview(ctx, defn: dict, formulas: list, items: list):
    """Evaluate a (possibly unsaved) formula on a few objects; returns values + inferred type."""
    from numlab.core.formula import infer_type, register
    from numlab.core.registry import REGISTRY, Resolver

    _ensure(formulas)
    register(REGISTRY, defn, in_worker=True)  # also compiles Python cells (worker only)
    REGISTRY.finalize()
    try:
        vals = []
        for i, (oid, x) in enumerate(items):
            ctx.tick(i, len(items))
            vals.append((oid, Resolver(REGISTRY, defn["cls"], x).get(defn["name"])))
        return {"values": vals, "result_type": infer_type([v for _, v in vals])}
    finally:
        REGISTRY.remove_prop(defn["cls"], defn["name"])
        REGISTRY.finalize()


def _marker(ctx, cls: str, refs):
    """mark(ref) for a Resolver: the job marker becomes the ref's index in the instance table
    (``Registry.instance_index``), which the API rebuilds from the same refs to blame a timeout
    on one instance. Dynamic instances not in the table fall back to their property's name."""
    from numlab.core.registry import REGISTRY

    index = {ref: i for i, ref in enumerate(REGISTRY.instance_index(cls, refs))}

    def mark(ref, token=None):
        if ref is None:
            ctx.mark(token)
            return None
        prev = ctx.marker
        i = index.get(ref)
        ctx.mark(i if i is not None else index.get(ref.split("(", 1)[0], -1))
        return prev

    return mark


def compute_props(ctx, cls: str, items: list, formulas: list | None = None):
    """items: [(obj_id, value, [refs])]. Emits (obj_id, {ref: value}) after every property
    instance (deps included), cheapest first, so fast values stream in before slow ones.
    Buffered values are flushed before any slow property starts, so a worker killed
    mid-computation loses nothing it had already finished.

    Progress 'done' = index of the object being computed and the job 'marker' = index of the
    innermost instance being computed; the API uses both to blame a timeout precisely.
    """
    from numlab.core.registry import COSTS, REGISTRY, Resolver

    _ensure(formulas)
    all_refs = {ref for _, _, refs in items for ref in refs}
    insts = {ref: REGISTRY.parse_ref(cls, ref) for ref in all_refs}
    cost = {ref: COSTS.index(inst.prop.cost) for ref, inst in insts.items()}
    slow = COSTS.index("moderate")
    mark = _marker(ctx, cls, all_refs | {f["name"] for f in formulas or []})

    n = len(items)
    for i, (obj_id, x, refs) in enumerate(items):
        ctx.tick(i, n)
        r = Resolver(REGISTRY, cls, x, mark=mark)
        for ref in sorted(refs, key=cost.__getitem__):
            if cost[ref] >= slow:
                ctx.flush()
            before = set(r.values)
            r.compute(insts[ref])
            new = {k: v for k, v in r.values.items() if k not in before}
            if new:
                ctx.emit((obj_id, new))
            ctx.tick()
        ctx.flush()
    ctx.tick(n, n)
    return n


def scan_chunk(ctx, cls: str, items: list, props: list[str] | None = None, where: list[dict] | None = None,
               mode: str = "all", negate: bool = False, formulas: list | None = None):
    """Evaluate conditions and/or collect property values over a chunk of objects.

    Returns {"match": [indices into items], "values": {ref: [value per item]}, "limited": n}
    (n = condition values stopped by an Options limit). Used by
    filtered collections (where=...) and statistics (props=...). Props and condition props
    are canonical refs.
    """
    from numlab.core.conditions import evaluate
    from numlab.core.registry import REGISTRY, Resolver

    _ensure(formulas)
    props = props or []
    refs = list(props) + [c["prop"] for c in where or []]
    mark = _marker(ctx, cls, refs)
    insts = {ref: REGISTRY.parse_ref(cls, ref) for ref in refs}  # parsed once, not per object
    limited = 0

    def test(c, r):
        nonlocal limited
        v = r.compute(insts[c["prop"]])
        limited += isinstance(v, dict) and v.get("kind") == "limit"
        return evaluate(c, v)

    match: list[int] = []
    cols: dict[str, list] = {p: [] for p in props}
    n = len(items)
    for i, x in enumerate(items):
        ctx.tick(i, n)
        r = Resolver(REGISTRY, cls, x, mark=mark)
        if where:
            hits = (test(c, r) for c in where)
            ok = all(hits) if mode == "all" else any(hits)
            if ok != negate:
                match.append(i)
        for p in props:
            cols[p].append(r.compute(insts[p]))
    ctx.tick(n, n)
    return {"match": match, "values": cols, "limited": limited}


def oeis_install(ctx, download: bool = True):
    """Download the OEIS bulk files (only when the user asked) and build the local index."""
    from numlab import oeis

    tick = lambda done=None, total=None, msg=None: ctx.tick(done, total, msg)  # noqa: E731
    if download:
        oeis.download(_data_dir, tick)
    ctx.tick(0, None, "building index")
    return oeis.build_index(_data_dir, tick)


def oeis_match(ctx, terms: list, total: int):
    from numlab import oeis

    return oeis.match(_data_dir, terms, total_items=total, tick=lambda: ctx.tick())


def sequence_window(ctx, name: str, params: dict, offset: int, limit: int):
    from numlab.core.registry import REGISTRY

    seq = REGISTRY.sequences[name]
    out = []
    for i in range(offset, offset + limit):
        ctx.tick(i - offset, limit)
        out.append(seq.term(i, params))
    return out


def sequence_generate(ctx, name: str, params: dict):
    from numlab.core.registry import REGISTRY

    return REGISTRY.sequences[name].generate(params, ctx)


def sieve_block(ctx, k: int):
    from numlab.store.primes import write_block

    return write_block(_data_dir, k, tick=lambda done, total: ctx.tick(done, total))


def formula_terms(ctx, source: str, first: int, count: int):
    from numlab.core import terms

    return terms.formula_terms(source, first, count, tick=lambda: ctx.tick())


def recurrence_terms(ctx, source: str, initial: list, start: int, count: int, max_bits: int):
    from numlab.core import terms

    done = [0]

    def tick():
        done[0] += 1
        ctx.tick(done[0], count)

    return terms.recurrence_terms(source, [int(v) for v in initial], start, count, max_bits, tick=tick)


def aliquot_block(ctx, k: int):
    from numlab.store.aliquot import write_block

    return write_block(_data_dir, k, tick=lambda done, total: ctx.tick(done, total))


def parse_values(ctx, text: str, max_bits: int, force: bool = False):
    from numlab.core.expr import parse_values as pv

    ctx.tick()
    return pv(text, max_bits=max_bits, force=force)


def gpu_info(ctx):
    try:
        import warnings

        warnings.filterwarnings("ignore")
        import cupy as cp

        props = cp.cuda.runtime.getDeviceProperties(0)
        free, total = cp.cuda.runtime.memGetInfo()
        # smoke test: compile and run a kernel
        s = int((cp.arange(1_000_000, dtype=cp.int64) % 7).sum())
        name = props["name"]
        return {
            "available": True,
            "name": name.decode() if isinstance(name, bytes) else name,
            "memory_gb": round(total / 2**30, 1),
            "compute_capability": f"{props['major']}.{props['minor']}",
            "smoke_test": s == 2999997,
        }
    except Exception as e:
        return {"available": False, "error": f"{type(e).__name__}: {e}"[:300]}


def debug_hang(ctx, seconds: float = 3600):
    """Busy loop that never reports progress: the watchdog should kill it."""
    end = time.monotonic() + seconds
    x = 0
    while time.monotonic() < end:
        x += 1
    return x


def debug_busy(ctx, seconds: float = 10):
    """Long job that keeps reporting progress: must NOT be killed."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        time.sleep(0.05)
        ctx.tick(seconds - (end - time.monotonic()), seconds)
    return "ok"


def debug_recursion(ctx, depth: int = 10**6):
    def f(n):
        return 0 if n == 0 else 1 + f(n - 1)

    return f(depth)


TASKS = {
    f.__name__: f
    for f in (
        compute_props,
        formula_preview,
        scan_chunk,
        oeis_install,
        oeis_match,
        sequence_window,
        sequence_generate,
        sieve_block,
        aliquot_block,
        formula_terms,
        recurrence_terms,
        parse_values,
        gpu_info,
        debug_hang,
        debug_busy,
        debug_recursion,
    )
}
