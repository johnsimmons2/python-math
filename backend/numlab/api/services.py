"""API-process services: collections, property computation orchestration, WebSocket hub."""

from __future__ import annotations

import asyncio
import hashlib
import json
import threading
from collections import OrderedDict
from typing import Callable

from numlab.api.formulas import payload as formula_payload
from numlab.core import settings as opts
from numlab.core.numbers import int_id, int_key, is_hash_id, to_wire
from numlab.core.registry import REGISTRY, RefError, error_value
from numlab.engine.supervisor import Job, JobError, Supervisor
from numlab.settings import Settings
from numlab.store.primes import PrimeStore
from numlab.store.sqlite_store import Store


class UserError(ValueError):
    """Bad request from the client (shown to the user verbatim)."""


def parse_refs(cls: str, refs) -> list:
    """Instances for client-supplied property refs (bare names mean default instances)."""
    if cls not in REGISTRY.props:
        raise UserError(f"unknown class {cls}")
    try:
        return [REGISTRY.parse_ref(cls, r) for r in refs]
    except RefError as e:
        raise UserError(str(e)) from None


def canonical_refs(cls: str, refs) -> list[str]:
    """Canonical refs, deduplicated in order; None means every property's default instance."""
    if refs is None:
        return REGISTRY.default_refs(cls)
    return list(dict.fromkeys(i.ref for i in parse_refs(cls, refs)))


def _cacheable(v) -> bool:
    """Limit errors depend on an Options value, so they are never persisted."""
    return not (isinstance(v, dict) and v.get("kind") == "limit")


# ============================================================================ WebSocket hub
class Hub:
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self.queues: set[asyncio.Queue] = set()

    def attach(self, loop):
        self.loop = loop

    def broadcast(self, msg: dict):
        """Thread-safe."""
        if self.loop is None or not self.queues:
            return
        self.loop.call_soon_threadsafe(self._put, msg)

    def _put(self, msg):
        for q in list(self.queues):
            if q.qsize() < 20_000 or msg.get("type") != "job":
                q.put_nowait(msg)


# ============================================================================ object ids
class Objects:
    def __init__(self, store: Store):
        self.store = store

    def wire_item(self, cls: str, n: int) -> dict:
        oid = int_id(n)
        if is_hash_id(oid):
            self.store.put_big(oid, cls, n)
        return {"id": oid, "v": to_wire(n)}

    def resolve(self, cls: str, oid: str) -> int:
        if is_hash_id(oid):
            n = self.store.get_big(oid)
            if n is None:
                raise UserError(f"unknown object id {oid}")
            return n
        try:
            return int(oid)
        except ValueError:
            raise UserError(f"invalid integer id {oid[:40]!r}") from None


# ============================================================================ compute
class ComputeService:
    def __init__(self, sup: Supervisor, store: Store, settings: Settings, hub: Hub):
        self.sup = sup
        self.store = store
        self.settings = settings
        self.hub = hub
        self.lock = threading.Lock()
        self.inflight: dict[tuple[str, str], str] = {}  # (prop_hash, obj_id) -> job id
        self.transient: dict[tuple[str, str], dict] = {}  # timeouts/crashes, not persisted

    def request(
        self,
        cls: str,
        objs: list[tuple[str, int]],
        names: list[str] | None,
        *,
        pool: str = "interactive",
        owner: str | None = None,
        retry: bool = False,
        priority: int = 10,
    ) -> tuple[dict, int]:
        defs = parse_refs(cls, names if names else REGISTRY.default_refs(cls))
        defs = list({d.ref: d for d in defs}.values())
        hashes = [d.hash for d in defs]
        keys = {oid: int_key(x) for oid, x in objs}
        found = self.store.get_values(hashes, list(keys.values()))

        values: dict[str, dict] = {}
        todo: list[tuple[str, int, list[str]]] = []
        pending = 0
        with self.lock:
            for oid, x in objs:
                k = keys[oid]
                row: dict = {}
                missing: list[str] = []
                for d in defs:
                    v = found.get((d.hash, k), _MISSING)
                    if v is not _MISSING:
                        row[d.ref] = to_wire(v)
                        continue
                    tk = (d.hash, oid)
                    if retry:
                        self.transient.pop(tk, None)
                    if tk in self.transient:
                        row[d.ref] = self.transient[tk]
                    elif tk in self.inflight:
                        pending += 1
                    else:
                        missing.append(d.ref)
                values[oid] = row
                if missing:
                    todo.append((oid, x, missing))
                    pending += len(missing)
            chunk = self.settings.interactive_chunk if pool == "interactive" else self.settings.batch_chunk
            for i in range(0, len(todo), chunk):
                self._submit(cls, todo[i : i + chunk], pool, owner, priority, attempt=0)
        return values, pending

    def _submit(self, cls, part, pool, owner, priority, attempt: int):
        names = sorted({n for _, _, ms in part for n in ms})
        items = [(oid, x) for oid, x, _ in part]
        requested = {oid: ms for oid, _, ms in part}
        emitted: set[tuple[str, str]] = set()  # (obj_id, ref) pairs already delivered
        insts: dict = {}

        def inst(ref):
            """Instance for a ref emitted by the job (None if it no longer parses)."""
            if ref not in insts:
                try:
                    insts[ref] = REGISTRY.parse_ref(cls, ref)
                except (RefError, KeyError):
                    insts[ref] = None
            return insts[ref]

        label = f"{cls}: {len(names)} propert{'y' if len(names) == 1 else 'ies'} × {len(items)} object{'s' * (len(items) != 1)}"
        if len(items) == 1:
            label = f"{cls} {_short(items[0][0])}: {', '.join(names[:3])}{'…' if len(names) > 3 else ''}"

        def on_emit(job: Job, batch):
            rows, out = [], []
            for oid, vals in batch:
                emitted.update((oid, n) for n in vals)
                k = keymap[oid]
                props_wire = {}
                for name, v in vals.items():
                    d = inst(name)
                    if d is None:
                        continue
                    if _cacheable(v):
                        rows.append((d.hash, k, v))
                    else:  # in memory only; cleared when settings change
                        with self.lock:
                            self.transient[(d.hash, oid)] = to_wire(v)
                    props_wire[name] = to_wire(v)
                out.append({"id": oid, "props": props_wire})
            self.store.put_values(rows)
            with self.lock:
                for oid, vals in batch:
                    for name in vals:
                        d = inst(name)
                        if d:
                            self.inflight.pop((d.hash, oid), None)
            self.hub.broadcast({"type": "values", "cls": cls, "items": out})

        keymap = {oid: int_key(x) for oid, x in items}
        formulas = formula_payload(cls, names)
        job = self.sup.submit(
            "compute_props",
            {"cls": cls, "items": [(oid, x, requested[oid]) for oid, x in items], "formulas": formulas},
            pool=pool,
            priority=priority,
            owner=owner,
            label=label,
            on_emit=on_emit,
        )
        for oid, ms in requested.items():
            for n in ms:
                self.inflight[(inst(n).hash, oid)] = job.id

        def on_done(fut):
            exc = fut.exception()
            if exc is None:
                return
            err = exc if isinstance(exc, JobError) else JobError(str(exc))
            remaining = []
            for oid, x in items:
                ms = [n for n in requested[oid] if (oid, n) not in emitted]
                if ms:
                    remaining.append((oid, x, ms))
            with self.lock:
                for oid, _, ms in remaining:
                    for n in ms:
                        self.inflight.pop((inst(n).hash, oid), None)
                if err.kind == "cancelled" or not remaining:
                    return
                # Blame: the object being computed (progress) and the innermost instance being
                # computed (marker). Everything that depends on that instance fails with it;
                # everything else is retried in a new job.
                idx = int(err.progress)
                rem_ids = {r[0] for r in remaining}
                culprit = items[idx][0] if 0 <= idx < len(items) and items[idx][0] in rem_ids else remaining[0][0]
                table = REGISTRY.instance_index(cls, {n for ms in requested.values() for n in ms} | {f["name"] for f in formulas})
                m = int(err.marker)
                marker_ref = table[m] if 0 <= m < len(table) else None
                cul_refs = next(ms for oid, _, ms in remaining if oid == culprit)
                # dependents nobody asked for yet fail too, so a later request does not hang again
                bad = REGISTRY.blamed_refs(cls, marker_ref, {*cul_refs, *REGISTRY.default_refs(cls)})
                if not bad.intersection(cul_refs):
                    bad = set(cul_refs)  # undeclared dependency: nothing finer to blame
                ev = error_value(_job_error_text(err) + (f" (while computing {marker_ref})" if marker_ref else ""), err.kind)
                cul_row = {}
                for n in bad:
                    self.transient[(inst(n).hash, culprit)] = ev
                    cul_row[n] = ev
                rest = []
                for oid, x, ms in remaining:
                    if oid == culprit:
                        ms = [n for n in ms if n not in bad]
                    if ms:
                        rest.append((oid, x, ms))
                if rest and attempt < MAX_RETRIES:
                    self._submit(cls, rest, pool, owner, priority, attempt + 1)
                elif rest:
                    # give up: report the failure on everything still missing
                    lost = error_value(f"gave up after {MAX_RETRIES} retries: {_job_error_text(err)}", err.kind)
                    extra = []
                    for oid, _, ms in rest:
                        row = {}
                        for n in ms:
                            self.transient[(inst(n).hash, oid)] = lost
                            row[n] = lost
                        extra.append({"id": oid, "props": row})
                    self.hub.broadcast({"type": "values", "cls": cls, "items": extra})
            self.hub.broadcast({"type": "values", "cls": cls, "items": [{"id": culprit, "props": cul_row}]})

        job.future.add_done_callback(on_done)


def _short(oid: str) -> str:
    return oid if len(oid) <= 16 else oid[:8] + "…" + oid[-4:]


def _job_error_text(err: JobError) -> str:
    if err.kind == "timeout":
        return f"timed out: {err}"
    return str(err)


_MISSING = object()
SETOPS = ("and", "or", "a_minus_b", "b_minus_a", "xor")
MAX_SET_SIDE = 5_000_000


def _short_title(t: str) -> str:
    return t if len(t) <= 40 else t[:38] + "…"
MAX_RETRIES = 5


# ============================================================================ collections
class CollectionService:
    def __init__(self, sup: Supervisor, store: Store, primes: PrimeStore, objects: Objects, settings: Settings):
        self.sup = sup
        self.store = store
        self.primes = primes
        self.objects = objects
        self.settings = settings
        self._window_cache: OrderedDict = OrderedDict()
        self._block_jobs: dict = {}  # prime block number, or ("aliquot", number)
        self._gen_jobs: dict[str, Job] = {}

    @staticmethod
    def spec_hash(spec: dict) -> str:
        return hashlib.sha1(json.dumps(spec, sort_keys=True).encode()).hexdigest()[:20]

    # -------------------------------------------------------------- normalization
    def normalize(self, spec: dict) -> dict:
        kind = spec.get("kind")
        if kind == "explicit":
            ids = spec.get("ids") or []
            if not ids:
                raise UserError("the list is empty")
            return {"kind": "explicit", "cls": "integer", "ids": [str(i) for i in ids], "source": spec.get("source", "")}
        if kind == "range":
            try:
                start, stop = int(spec["start"]), int(spec["stop"])
                step = int(spec.get("step") or 1)
            except (KeyError, ValueError, TypeError):
                raise UserError("range needs integer start, stop and step") from None
            if step == 0:
                raise UserError("step cannot be 0")
            return {"kind": "range", "cls": "integer", "start": str(start), "stop": str(stop), "step": str(step)}
        if kind in ("ranges", "formula", "recurrence"):
            return self._normalize_typed(kind, spec)
        if kind == "sequence":
            name = spec.get("name")
            seq = REGISTRY.sequences.get(name)
            if seq is None:
                raise UserError(f"unknown sequence {name!r}")
            params = {}
            for p in seq.params:
                v = (spec.get("params") or {}).get(p.name, p.effective_default())
                if v in ("", None):
                    v = p.effective_default() if p.follows_setting else None
                elif p.type == "int":
                    try:
                        v = int(v)
                    except (TypeError, ValueError):
                        raise UserError(f"{p.label} must be an integer") from None
                    if p.follows_setting and not (p.default.definition.min <= v <= p.default.definition.max):
                        d = p.default.definition
                        raise UserError(f"{p.label} must be from {d.min:,} to {d.max:,}")
                if p.min is not None or p.max is not None:
                    if v is None:
                        raise UserError(f"{p.label} is required")
                    if not ((p.min is None or v >= p.min) and (p.max is None or v <= p.max)):
                        raise UserError(f"{p.label} must be from {p.min:,} to {p.max:,}")
                params[p.name] = v
            if seq.special == "primes":
                if params.get("count"):
                    params["upto"] = None
                elif not params.get("upto"):
                    raise UserError("give an upper bound or a count")
                if (params.get("upto") or 0) > 10**12 or (params.get("count") or 0) > 4 * 10**10:
                    raise UserError("prime store is limited to 10^12 for now")
            elif seq.length is not None:
                c = params.get("count") or 0
                if c < 1:
                    raise UserError("count must be at least 1")
            return {"kind": "sequence", "cls": seq.cls, "name": name, "params": params}
        if kind == "oeis":
            from numlab import oeis

            try:
                anum = oeis.parse_anum(str(spec.get("anum", "")))
                seq = oeis.sequence(self.data_dir, anum)
            except FileNotFoundError:
                raise UserError("the local OEIS copy is not installed yet (open an OEIS panel to install it)") from None
            except (KeyError, ValueError) as e:
                raise UserError(str(e).strip("'\"")) from None
            return {"kind": "oeis", "cls": "integer", "anum": seq["anum"]}
        if kind == "setop":
            op = spec.get("op")
            if op not in SETOPS:
                raise UserError(f"set operation must be one of {', '.join(SETOPS)}")
            a = self.normalize(spec.get("a") or {})
            b = self.normalize(spec.get("b") or {})
            if a["cls"] != b["cls"]:
                raise UserError("can only combine collections of the same kind of object")
            return {"kind": "setop", "cls": a["cls"], "op": op, "a": a, "b": b,
                    "names": spec.get("names") or [self.title(a), self.title(b)]}
        if kind == "filter":
            from numlab.core.conditions import validate

            base = self.normalize(spec.get("base") or {})
            where = spec.get("where") or []
            if not where:
                raise UserError("a filter needs at least one condition")
            try:
                where = validate(base["cls"], where)
            except (KeyError, ValueError) as e:
                raise UserError(str(e)) from None
            mode = spec.get("mode", "all")
            if mode not in ("all", "any"):
                raise UserError("mode must be all or any")
            return {"kind": "filter", "cls": base["cls"], "base": base, "where": where, "mode": mode,
                    "negate": bool(spec.get("negate"))}
        raise UserError(f"unknown collection kind {kind!r}")

    def _normalize_typed(self, kind: str, spec: dict) -> dict:
        """Tabs typed on the New tab page: a list of ranges, a formula a(n), or a recurrence."""
        from numlab.core import terms
        from numlab.core.expr import ExprError
        from numlab.core.formula import FormulaError

        try:
            if kind == "ranges":
                source = str(spec.get("source") or "")
                ranges = spec.get("ranges")
                if ranges is None:
                    ranges = terms.parse_ranges(source)
                else:
                    ranges = terms.parse_ranges(", ".join(f"{r['start']}..{r['stop']} step {r.get('step', 1)}" for r in ranges))
                return {"kind": "ranges", "cls": "integer", "ranges": ranges, "source": source}
            expr = terms.clean_formula(str(spec.get("expr") or ""))
            terms.compile_term(expr, recurrence=kind == "recurrence")  # report mistakes now, not per term
            if kind == "formula":
                start = terms.exact_int(str(spec.get("start", "")), "the first n")
                stop = terms.exact_int(str(spec.get("stop", "")), "the last n")
                if stop < start:
                    raise UserError("the last n must be at least the first")
                return {"kind": "formula", "cls": "integer", "expr": expr, "start": str(start), "stop": str(stop)}
            start = terms.exact_int(str(spec.get("start") or "0"), "the first index")
            count = terms.exact_int(str(spec.get("count") or ""), "the number of terms")
            if not 1 <= count <= terms.MAX_RECURRENCE_TERMS:
                raise UserError(f"the number of terms must be from 1 to {terms.MAX_RECURRENCE_TERMS:,}")
            init = spec.get("initial", "")
            init = [str(v) for v in init] if isinstance(init, list) else terms._split_top(str(init))
            initial = [terms.exact_int(v, "each initial value") for v in init]
            return {"kind": "recurrence", "cls": "integer", "expr": expr, "initial": [str(v) for v in initial],
                    "start": str(start), "count": count}
        except (ExprError, FormulaError, KeyError, TypeError) as e:
            raise UserError(str(e).strip("'\"")) from None

    async def _terms(self, job) -> list[int]:
        try:
            return await asyncio.wrap_future(job.future)
        except JobError as e:
            if e.kind == "error" and str(e).startswith(("TermError: ", "FormulaError: ")):
                raise UserError(str(e).split(": ", 1)[1]) from None
            raise

    async def _recurrence(self, spec: dict, owner) -> list[int]:
        h = self.spec_hash(spec)
        data = await asyncio.to_thread(self.store.get_seq, h)
        if data is not None:
            return data
        j = self._gen_jobs.get(h)
        if j is None or j.state in ("failed", "cancelled"):
            j = self._gen_jobs[h] = self.sup.submit(
                "recurrence_terms",
                {"source": spec["expr"], "initial": spec["initial"], "start": int(spec["start"]), "count": spec["count"],
                 "max_bits": int(opts.get("guards.max_input_bits"))},
                pool="batch", owner=owner, label=f"compute {self.title(spec)}")
        data = await self._terms(j)
        await asyncio.to_thread(self.store.put_seq, h, data)
        return data

    def title(self, spec: dict) -> str:
        k = spec["kind"]
        if k == "ranges":
            from numlab.core.terms import ranges_title

            return ranges_title(spec.get("source", ""), spec["ranges"])
        if k == "formula":
            from numlab.core.terms import formula_title

            return formula_title(spec["expr"], f"n = {_short(spec['start'])}..{_short(spec['stop'])}")
        if k == "recurrence":
            from numlab.core.terms import formula_title

            init = ", ".join(spec["initial"][:3]) + (", …" if len(spec["initial"]) > 3 else "")
            return formula_title(spec["expr"], f"from {init}" if init else f"{spec['count']:,} terms")
        if k == "explicit":
            src = spec.get("source") or ", ".join(spec["ids"][:4])
            return src if len(src) <= 32 else src[:30] + "…"
        if k == "range":
            step = "" if spec["step"] == "1" else f" step {spec['step']}"
            return f"{_short(spec['start'])}..{_short(spec['stop'])}{step}"
        if k == "filter":
            return self.scanner.title(spec)
        if k == "oeis":
            seq = self._oeis(spec)
            return f"{seq['anum']} · {_short_title(seq['name'] or 'OEIS sequence')}"
        if k == "setop":
            na, nb = (_short_title(t) for t in spec["names"])
            return {"and": f"{na} ∩ {nb}", "or": f"{na} ∪ {nb}", "a_minus_b": f"{na} − {nb}",
                    "b_minus_a": f"{nb} − {na}", "xor": f"{na} △ {nb}"}[spec["op"]]
        seq = REGISTRY.sequences[spec["name"]]
        p = spec["params"]
        if seq.special == "primes":
            return f"Primes ≤ {p['upto']:,}" if p.get("upto") else f"First {p['count']:,} primes"
        if seq.generate:
            follows = {q.name: q.effective_default() for q in seq.params if q.follows_setting}
            shown = [f"{v}" for k, v in p.items() if v is not None and follows.get(k) != v]
            return f"{seq.label} ({', '.join(shown)})"
        return f"{seq.label} ×{p['count']:,}"

    # -------------------------------------------------------------- jobs
    async def _ensure_prime_blocks(self, blocks: list[int], owner):
        jobs = []
        for k in blocks:
            j = self._block_jobs.get(k)
            if j is None or j.state in ("failed", "cancelled"):
                j = self.sup.submit(
                    "sieve_block",
                    {"k": k},
                    pool="batch",
                    priority=5,
                    owner=owner,
                    label=f"sieve primes in [{k}·10⁸, {k + 1}·10⁸)",
                )
                j.future.add_done_callback(lambda f, k=k: f.exception() is None and self.primes.add_block(k, f.result()))
                self._block_jobs[k] = j
            jobs.append(j)
        for j in jobs:
            await asyncio.wrap_future(j.future)
        # done callbacks run in the slot thread; make sure meta is updated before reading
        for k, j in zip(blocks, jobs):
            if k not in self.primes.counts:
                self.primes.add_block(k, j.future.result())

    async def _ensure_aliquot_blocks(self, upto: int, owner):
        from numlab.store.aliquot import SPAN, missing_blocks

        jobs = []
        for k in await asyncio.to_thread(missing_blocks, self.data_dir, upto):
            j = self._block_jobs.get(("aliquot", k))
            if j is None or j.state in ("failed", "cancelled", "done"):  # done but missing: deleted since
                j = self._block_jobs[("aliquot", k)] = self.sup.submit(
                    "aliquot_block", {"k": k}, pool="batch", priority=5, owner=owner,
                    label=f"divisor sums in [{k * SPAN:,}, {(k + 1) * SPAN:,})")
            jobs.append(j)
        for j in jobs:
            await asyncio.wrap_future(j.future)

    async def _ensure_required(self, kind: str, upto: int, owner):
        if kind == "primes":
            await self._ensure_prime_blocks(self.primes.missing_blocks_for_value(upto), owner)
        else:
            await self._ensure_aliquot_blocks(upto, owner)

    async def _generated(self, spec: dict, owner) -> list[int]:
        h = self.spec_hash(spec)
        data = await asyncio.to_thread(self.store.get_seq, h)
        if data is not None:
            return data
        seq = REGISTRY.sequences[spec["name"]]
        if seq.requires:
            await self._ensure_required(*seq.requires(spec["params"]), owner)
        j = self._gen_jobs.get(h)
        if j is None or j.state in ("failed", "cancelled"):
            j = self.sup.submit(
                "sequence_generate",
                {"name": spec["name"], "params": spec["params"]},
                pool="batch",
                owner=owner,
                label=f"generate {self.title(spec)}",
            )
            self._gen_jobs[h] = j
        data = await asyncio.wrap_future(j.future)
        await asyncio.to_thread(self.store.put_seq, h, data)
        return data

    async def _filtered(self, spec, owner) -> dict:
        from numlab.core.numbers import from_wire

        try:
            py = dict(spec, where=[dict(c, value=from_wire(c.get("value"))) for c in spec["where"]])
            return await self.scanner.filtered(py, owner)
        except ValueError as e:
            raise UserError(str(e)) from None

    def _oeis(self, spec) -> dict:
        from numlab import oeis

        hit = self._window_cache.get(("oeis", spec["anum"]))
        if hit is None:
            hit = oeis.sequence(self.data_dir, oeis.parse_anum(spec["anum"]))
            self._window_cache[("oeis", spec["anum"])] = hit
        return hit

    async def all_items(self, spec, owner) -> list[int]:
        n = await self.length(spec, owner)
        if n > MAX_SET_SIDE:
            raise UserError(f"{self.title(spec)} has {n:,} items; set comparisons are limited to {MAX_SET_SIDE:,} per side for now")
        return await self.window(spec, 0, n, owner)

    async def _setop(self, spec, owner) -> list[int]:
        """Materialize a set operation (sorted by value, cached like other derived collections)."""
        h = self.spec_hash(spec)
        data = await asyncio.to_thread(self.store.get_seq, h)
        if data is not None:
            return data
        a, b = await asyncio.gather(self.all_items(spec["a"], owner), self.all_items(spec["b"], owner))

        def combine():
            sa, sb = set(a), set(b)
            ops = {"and": sa & sb, "or": sa | sb, "a_minus_b": sa - sb, "b_minus_a": sb - sa, "xor": sa ^ sb}
            return sorted(ops[spec["op"]])

        data = await asyncio.to_thread(combine)
        await asyncio.to_thread(self.store.put_seq, h, data)
        return data

    async def compare(self, a: dict, b: dict, owner) -> dict:
        """Exact membership of two collections: counts and value-ordered previews."""
        ia, ib = await asyncio.gather(self.all_items(a, owner), self.all_items(b, owner))

        def work():
            sa, sb = set(ia), set(ib)
            parts = {"both": sa & sb, "a_only": sa - sb, "b_only": sb - sa}
            return {k: (len(v), sorted(v)[:300]) for k, v in parts.items()}

        parts = await asyncio.to_thread(work)
        return {
            "counts": {k: n for k, (n, _) in parts.items()},
            "preview": {k: [self.objects.wire_item(a["cls"], x) for x in xs] for k, (_, xs) in parts.items()},
            "distinct": {"a": len(set(ia)), "b": len(set(ib))},
        }

    async def failed_count(self, spec, owner) -> int:
        return (await self._filtered(spec, owner))["failed"] if spec["kind"] == "filter" else 0

    # -------------------------------------------------------------- public
    async def length(self, spec: dict, owner=None) -> int:
        k = spec["kind"]
        if k == "ranges":
            from numlab.core.terms import range_length

            return sum(range_length(r) for r in spec["ranges"])
        if k == "formula":
            return int(spec["stop"]) - int(spec["start"]) + 1
        if k == "recurrence":
            return len(await self._recurrence(spec, owner))
        if k == "explicit":
            return len(spec["ids"])
        if k == "range":
            a, b, s = int(spec["start"]), int(spec["stop"]), int(spec["step"])
            return max(0, (b - a) // s + 1)
        if k == "filter":
            return len((await self._filtered(spec, owner))["items"])
        if k == "setop":
            return len(await self._setop(spec, owner))
        if k == "oeis":
            return len(self._oeis(spec)["terms"])
        seq = REGISTRY.sequences[spec["name"]]
        p = spec["params"]
        if seq.special == "primes":
            if p.get("count"):
                return p["count"]
            await self._ensure_prime_blocks(self.primes.missing_blocks_for_value(p["upto"]), owner)
            return await asyncio.to_thread(self.primes.pi, p["upto"])
        if seq.generate:
            return len(await self._generated(spec, owner))
        return seq.length(p)

    async def window(self, spec: dict, offset: int, limit: int, owner=None) -> list[int]:
        k = spec["kind"]
        if k == "ranges":
            from numlab.core.terms import range_length

            out = []
            for r in spec["ranges"]:
                n = range_length(r)
                if offset < n and len(out) < limit:
                    a, s = int(r["start"]), int(r["step"])
                    take = range(offset, min(n, offset + limit - len(out)))
                    out.extend(a + s * i for i in take)
                offset = max(0, offset - n)
            return out
        if k == "recurrence":
            return (await self._recurrence(spec, owner))[offset : offset + limit]
        if k == "formula":
            ck = (self.spec_hash(spec), offset, limit)
            if ck in self._window_cache:
                self._window_cache.move_to_end(ck)
                return self._window_cache[ck]
            first = int(spec["start"]) + offset
            j = self.sup.submit("formula_terms", {"source": spec["expr"], "first": first, "count": limit},
                                pool="interactive", owner=owner, label=f"a(n) = {spec['expr'][:40]}, n = {first:,}…")
            vals = await self._terms(j)
            self._window_cache[ck] = vals
            while len(self._window_cache) > 256:
                self._window_cache.popitem(last=False)
            return vals
        if k == "explicit":
            ids = spec["ids"][offset : offset + limit]
            return [self.objects.resolve("integer", i) for i in ids]
        if k == "range":
            a, s = int(spec["start"]), int(spec["step"])
            return [a + s * i for i in range(offset, offset + limit)]
        if k == "filter":
            return (await self._filtered(spec, owner))["items"][offset : offset + limit]
        if k == "setop":
            return (await self._setop(spec, owner))[offset : offset + limit]
        if k == "oeis":
            return self._oeis(spec)["terms"][offset : offset + limit]
        seq = REGISTRY.sequences[spec["name"]]
        p = spec["params"]
        if seq.special == "primes":
            if p.get("count"):
                await self._ensure_prime_blocks(self.primes.missing_blocks_for_count(offset + limit), owner)
            else:
                await self._ensure_prime_blocks(self.primes.missing_blocks_for_value(p["upto"]), owner)
            return await asyncio.to_thread(self.primes.window, offset, limit)
        if seq.generate:
            data = await self._generated(spec, owner)
            return data[offset : offset + limit]
        ck = (self.spec_hash(spec), offset, limit)
        if ck in self._window_cache:
            self._window_cache.move_to_end(ck)
            return self._window_cache[ck]
        j = self.sup.submit(
            "sequence_window",
            {"name": spec["name"], "params": p, "offset": offset, "limit": limit},
            pool="interactive",
            owner=owner,
            label=f"{seq.label} terms {offset:,}–{offset + limit - 1:,}",
        )
        vals = await asyncio.wrap_future(j.future)
        self._window_cache[ck] = vals
        while len(self._window_cache) > 256:
            self._window_cache.popitem(last=False)
        return vals


def job_listener(hub: Hub) -> Callable[[Job], None]:
    def fn(job: Job):
        hub.broadcast({"type": "job", "job": job.info()})

    return fn
