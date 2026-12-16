"""FastAPI application. Run: ``python -m numlab`` (see __main__.py)."""

from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

import gmpy2
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel

from numlab import __version__
from numlab.api.scans import Scanner
from numlab.api.formulas import payload as formula_payload
from numlab.api.services import (CollectionService, ComputeService, Hub, Objects, UserError, canonical_refs,
                                 job_listener, parse_refs)
from numlab.api import instances
from numlab.core.domains import DomainError, parse_domain
from numlab.core.expr import ExprError, SizeError
from numlab.core.formula import FormulaError
from numlab.core.numbers import to_wire
from numlab.core.registry import DOC_FIELDS, REGISTRY, default_doc
from numlab.engine.supervisor import JobError, Supervisor
from numlab.modules import load_all
from numlab.settings import DEFAULT_DATA_DIR, Settings
from numlab.store.primes import PrimeStore
from numlab.store.sqlite_store import Store


class State:
    settings: Settings
    store: Store
    primes: PrimeStore
    sup: Supervisor
    hub: Hub
    objects: Objects
    compute: ComputeService
    collections: CollectionService
    gpu: dict | None = None


S = State()


class ParseIn(BaseModel):
    text: str
    force: bool = False


class SpecIn(BaseModel):
    spec: dict
    owner: str | None = None

class WindowIn(SpecIn):
    offset: int = 0
    limit: int = 500


class StatsIn(SpecIn):
    props: list[str] | None = None
    scope: str = "page"  # page | all
    offset: int = 0
    limit: int = 500
    sample: int = 10_000


class OeisMatchIn(SpecIn):
    limit: int = 10_000


class ExpandIn(BaseModel):
    cls: str = "integer"
    items: list[dict]  # [{prop, domains: {param: text}}]


class DomainsIn(BaseModel):
    domains: dict[str, str]
    merge: bool = False


class FormulaIn(BaseModel):
    cls: str = "integer"
    display: str = ""
    source: str
    kind: str = "formula"
    scope: str = "global"
    label: str | None = None
    result_type: str | None = None
    ids: list[str] = []


class MetricsIn(SpecIn):
    metrics: list[dict]
    scope: str = "global"  # tab:<id> so tab formulas resolve
    sample: int = 10_000


class GroupIn(SpecIn):
    prop: str
    scope: str = "page"
    offset: int = 0
    limit: int = 500
    sample: int = 10_000


class CompareIn(BaseModel):
    a: dict
    b: dict
    props: list[str] | None = None
    sample: int = 10_000
    owner: str | None = None


class DomainIn(BaseModel):
    cls: str = "integer"
    prop: str
    param: str | None = None
    text: str


class ValuesIn(BaseModel):
    cls: str = "integer"
    ids: list[str]
    props: list[str] | None = None
    pool: str = "interactive"
    owner: str | None = None
    retry: bool = False




def create_app(data_dir=None, settings_override: dict | None = None) -> FastAPI:
    data_dir = data_dir or DEFAULT_DATA_DIR

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        load_all()
        from numlab.core import settings as opts

        opts.reset()
        S.settings = Settings()
        S.store = Store(data_dir / "numlab.db")
        stored = S.store.get_settings()
        S.settings.update({k: v for k, v in stored.items() if "." not in k})  # pre-Options names first
        S.settings.update({k: v for k, v in stored.items() if "." in k})
        if settings_override:
            S.settings.update(settings_override)
        S.primes = PrimeStore(data_dir)
        S.hub = Hub()
        S.hub.attach(asyncio.get_running_loop())
        S.sup = Supervisor(S.settings, data_dir)
        S.sup.listeners.append(job_listener(S.hub))
        S.sup.start()
        S.objects = Objects(S.store)
        S.compute = ComputeService(S.sup, S.store, S.settings, S.hub)
        S.collections = CollectionService(S.sup, S.store, S.primes, S.objects, S.settings)
        S.collections.scanner = Scanner(S.collections, S.sup, S.store, S.settings)
        S.collections.data_dir = data_dir
        S.oeis_job = None
        from numlab.api import formulas as formulas_mod

        formulas_mod.MANAGER = formulas_mod.Formulas(S.store)
        S.formulas = formulas_mod.MANAGER
        S.store.register_props([p.meta() for ps in REGISTRY.props.values() for p in ps.values()])

        async def probe_gpu():
            try:
                job = S.sup.submit("gpu_info", pool="batch", label="detect GPU", inactivity_timeout=120)
                S.gpu = await asyncio.wrap_future(job.future)
            except Exception as e:
                S.gpu = {"available": False, "error": str(e)}

        gpu_task = asyncio.create_task(probe_gpu())
        yield
        gpu_task.cancel()
        S.sup.stop()
        S.store.close()

    app = FastAPI(title="numlab", version=__version__, lifespan=lifespan)

    @app.exception_handler(UserError)
    @app.exception_handler(ExprError)
    @app.exception_handler(FormulaError)
    async def _user_error(request: Request, exc: Exception):
        return JSONResponse({"error": str(exc), "size": isinstance(exc, SizeError)}, status_code=422)

    @app.exception_handler(JobError)
    async def _job_error(request: Request, exc: JobError):
        return JSONResponse({"error": str(exc), "kind": exc.kind}, status_code=504 if exc.kind == "timeout" else 500)

    # ------------------------------------------------------------------ meta
    @app.get("/api/health")
    def health():
        return {
            "version": __version__,
            "cpu_count": os.cpu_count(),
            "pools": S.sup.status(),
            "gpu": S.gpu,
            "cached_values": S.store.count_values(),
            "primes_sieved_upto": S.primes.sieved_upto(),
        }

    @app.get("/api/meta")
    def meta():
        return {
            "classes": {k: c.__dict__ for k, c in REGISTRY.classes.items()},
            "props": {cls: [p.meta() for p in ps.values()] for cls, ps in REGISTRY.props.items()},
            "sequences": [s.meta() for s in REGISTRY.sequences.values()],
            "instances": {cls: {prop: {"domains": dom, **instances.safe_expand(cls, prop, dom)} for prop, dom in ps.items()}
                          for cls, ps in S.store.get_instances().items()},
        }

    # ------------------------------------------------------------------ input parsing
    @app.post("/api/parse")
    async def parse(body: ParseIn):
        job = S.sup.submit(
            "parse_values",
            {"text": body.text, "max_bits": S.settings.max_input_bits, "force": body.force},
            label="parse input",
        )
        try:
            vals = await asyncio.wrap_future(job.future)
        except JobError as e:
            if e.kind == "error" and ("SizeError" in str(e) or "ExprError" in str(e)):
                msg = str(e).split(": ", 1)[1]
                return JSONResponse({"error": msg, "size": "SizeError" in str(e)}, status_code=422)
            raise
        items = await asyncio.to_thread(lambda: [S.objects.wire_item("integer", n) for n in vals])
        return {"items": items}

    # ------------------------------------------------------------------ collections
    @app.post("/api/collections/describe")
    async def describe(body: SpecIn):
        spec = S.collections.normalize(body.spec)
        length = await S.collections.length(spec, body.owner)
        return {
            "spec": spec,
            "title": S.collections.title(spec),
            "length": length,
            "failed": await S.collections.failed_count(spec, body.owner),
            "hash": S.collections.spec_hash(spec),
        }

    @app.post("/api/collections/compare")
    async def compare(body: CompareIn):
        a = S.collections.normalize(body.a)
        b = S.collections.normalize(body.b)
        if a["cls"] != b["cls"]:
            raise UserError("can only compare collections of the same kind of object")
        props = canonical_refs(a["cls"], body.props)
        sample = max(100, min(body.sample, 200_000))
        membership, sa, sb = await asyncio.gather(
            S.collections.compare(a, b, body.owner),
            S.collections.scanner.stats(a, props, "all", 0, 0, sample, body.owner),
            S.collections.scanner.stats(b, props, "all", 0, 0, sample, body.owner),
        )
        return {
            "a": {"spec": a, "title": S.collections.title(a), "stats": sa},
            "b": {"spec": b, "title": S.collections.title(b), "stats": sb},
            **membership,
        }

    @app.post("/api/collections/groupby")
    async def groupby(body: GroupIn):
        spec = S.collections.normalize(body.spec)
        prop = canonical_refs(spec["cls"], [body.prop])[0]
        if body.scope not in ("page", "all"):
            raise UserError("scope must be page or all")
        return await S.collections.scanner.groupby(
            spec, prop, body.scope, body.offset, min(body.limit, 20_000), max(100, min(body.sample, 200_000)), body.owner
        )

    # ------------------------------------------------------------------ OEIS (offline)
    @app.get("/api/oeis/status")
    def oeis_status():
        from numlab import oeis

        job = S.oeis_job
        return {**oeis.status(data_dir), "job": job.info() if job and job.state in ("queued", "running") else None,
                "last_error": job.error if job and job.state == "failed" else None, "sources": oeis.SOURCES}

    @app.post("/api/oeis/install")
    def oeis_install(body: dict | None = None):
        if S.oeis_job and S.oeis_job.state in ("queued", "running"):
            return {"job": S.oeis_job.info()}
        download = not (body or {}).get("rebuild_only", False)
        S.oeis_job = S.sup.submit(
            "oeis_install", {"download": download}, pool="batch", priority=30,
            label="OEIS: download + build local index" if download else "OEIS: rebuild local index",
            inactivity_timeout=max(120.0, S.settings.inactivity_timeout),
        )
        return {"job": S.oeis_job.info()}

    @app.post("/api/oeis/match")
    async def oeis_match(body: OeisMatchIn):
        import hashlib
        import json as _json

        from numlab import oeis

        st = oeis.status(data_dir)
        if not st["installed"]:
            raise UserError("the local OEIS copy is not installed yet")
        spec = S.collections.normalize(body.spec)
        n = await S.collections.length(spec, body.owner)
        terms = await S.collections.window(spec, 0, min(n, max(10, min(body.limit, 20_000))), body.owner)
        key = "oeis:" + hashlib.sha1(
            _json.dumps([str(t) for t in terms] + [n, st["index"]["version"], oeis.MATCHER_VERSION]).encode()
        ).hexdigest()
        cached = await asyncio.to_thread(S.store.get_seq, key)
        if cached is not None:
            return {**cached, "cached": True}
        job = S.sup.submit("oeis_match", {"terms": terms, "total": n}, pool="interactive", owner=body.owner,
                           label=f"OEIS lookup ({len(terms):,} terms)")
        res = to_wire(await asyncio.wrap_future(job.future))
        res = {**res, "query_terms": len(terms), "total_items": n}
        await asyncio.to_thread(S.store.put_seq, key, res)
        return {**res, "cached": False}

    @app.get("/api/oeis/seq/{anum}")
    def oeis_seq(anum: str):
        from numlab import oeis

        try:
            s = oeis.sequence(data_dir, oeis.parse_anum(anum))
        except FileNotFoundError:
            raise UserError("the local OEIS copy is not installed yet") from None
        except (KeyError, ValueError) as e:
            raise HTTPException(404, str(e)) from None
        return to_wire(s)

    # ------------------------------------------------------------------ user-defined properties
    def _meta_changed():
        S.hub.broadcast({"type": "meta"})

    @app.get("/api/formulas")
    def list_formulas():
        return {"formulas": list(S.formulas.defs.values())}

    @app.post("/api/formulas/preview")
    async def preview_formula(body: FormulaIn):
        d = _build_formula(body, preview=True)
        objs = [(i, S.objects.resolve(body.cls, i)) for i in body.ids[:20]]
        job = S.sup.submit("formula_preview", {"defn": d, "formulas": formula_payload(body.cls, d["deps_map"].values()), "items": objs},
                           label="formula preview")
        res = await asyncio.wrap_future(job.future)
        return {"values": {oid: to_wire(v) for oid, v in res["values"]}, "result_type": res["result_type"], "deps": d["deps_map"]}

    @app.post("/api/formulas")
    def create_formula(body: FormulaIn):
        meta = S.formulas.define(_build_formula(body), replace=False)
        _meta_changed()
        return meta

    @app.put("/api/formulas/{name}")
    def update_formula(name: str, body: FormulaIn):
        cur = S.formulas.defs.get(name)
        if not cur:
            raise HTTPException(404, f"no formula {name}")
        d = _build_formula(body)
        if d["name"] != name:
            raise UserError("renaming isn't supported here; create a new formula instead")
        meta = S.formulas.define(d, replace=True)
        _meta_changed()
        return meta

    @app.delete("/api/formulas/{name}")
    def delete_formula(name: str):
        try:
            S.formulas.delete(name)
        except KeyError:
            raise HTTPException(404, f"no formula {name}") from None
        _meta_changed()
        return {"ok": True}

    @app.post("/api/formulas/{name}/promote")
    def promote_formula(name: str, body: dict | None = None):
        try:
            meta = S.formulas.promote(name, (body or {}).get("display"))
        except KeyError:
            raise HTTPException(404, f"no formula {name}") from None
        _meta_changed()
        return meta

    def _build_formula(body, preview=False) -> dict:
        try:
            d = S.formulas.build(body.cls, body.display if not preview else (body.display or "preview"), body.source, body.kind,
                                 body.scope, body.label, body.result_type)
        except FormulaError as e:
            raise UserError(str(e)) from None
        if preview:
            d = {**d, "name": f"__preview_{abs(hash((body.source, body.scope))) % 10**9}"}
        return d

    @app.post("/api/collections/metrics")
    async def tab_metrics(body: MetricsIn):
        import hashlib

        spec = S.collections.normalize(body.spec)
        cls = spec["cls"]
        temp, metrics = [], []
        for m in body.metrics:
            if m.get("agg") not in ("count", "share", "sum", "mean", "min", "max"):
                raise UserError("aggregate must be count, share, sum, mean, min or max")
            item = {"id": m.get("id"), "agg": m["agg"]}
            for part in ("expr", "where"):
                src = (m.get(part) or "").strip()
                if not src:
                    continue
                if part == "expr" and m["agg"] in ("count", "share"):
                    continue
                name = "__m_" + hashlib.sha1(f"{body.scope}|{src}".encode()).hexdigest()[:12]
                try:
                    deps = S.formulas._user_deps(cls, "formula", src, body.scope, exclude=None)
                except FormulaError as e:
                    raise UserError(f"{part} of '{m.get('label') or m.get('id')}': {e}") from None
                temp.append({"name": name, "cls": cls, "display": name, "label": name, "kind": "formula", "source": src,
                             "scope": body.scope, "result_type": "int", "deps_map": deps})
                item[f"{part}_prop"] = name
            if m["agg"] in ("sum", "mean", "min", "max") and "expr_prop" not in item:
                raise UserError(f"'{m.get('label') or m['agg']}' needs an expression")
            metrics.append(item)
        uniq = list({d["name"]: d for d in temp}.values())
        deps_payload = formula_payload(cls, [v for d in uniq for v in d["deps_map"].values()])
        return await S.collections.scanner.metrics(spec, metrics, deps_payload + uniq, max(100, min(body.sample, 200_000)), body.owner)

    @app.post("/api/collections/stats")
    async def stats(body: StatsIn):
        spec = S.collections.normalize(body.spec)
        props = canonical_refs(spec["cls"], body.props)
        if body.scope not in ("page", "all"):
            raise UserError("scope must be page or all")
        return await S.collections.scanner.stats(
            spec, props, body.scope, body.offset, min(body.limit, 20_000), max(100, min(body.sample, 200_000)), body.owner
        )

    @app.post("/api/collections/window")
    async def window(body: WindowIn):
        spec = S.collections.normalize(body.spec)
        length = await S.collections.length(spec, body.owner)
        offset = max(0, min(body.offset, length))
        limit = max(0, min(body.limit, 20_000, length - offset))
        vals = await S.collections.window(spec, offset, limit, body.owner)
        items = await asyncio.to_thread(lambda: [S.objects.wire_item(spec["cls"], n) for n in vals])
        return {"length": length, "offset": offset, "items": items}

    # ------------------------------------------------------------------ property documentation
    def _prop_doc(cls: str, name: str) -> dict:
        import inspect
        import textwrap

        try:
            p = REGISTRY.prop(cls, name)
        except KeyError as e:
            raise HTTPException(404, str(e)) from None
        defaults = default_doc(cls, name)
        stored = S.store.get_prop_doc(cls, name)
        override, updated = stored if stored else ({}, None)
        if p.kind != "builtin":
            code = p.source
        else:
            try:
                code = textwrap.dedent(inspect.getsource(p.func))
            except (OSError, TypeError):
                code = None
        defaults = {**defaults, "extra": []}
        return {
            "meta": p.meta(),
            "defaults": defaults,
            "doc": {**defaults, **override},
            "edited": sorted(override),
            "updated_at": updated,
            "code": code,
            "module": getattr(p.func, "__module__", None),
            "used_by": sorted(REGISTRY.dependents(cls, name) - {name}),
        }

    @app.get("/api/props/{cls}")
    def all_prop_docs(cls: str):
        if cls not in REGISTRY.props:
            raise HTTPException(404, f"unknown class {cls}")
        return {"docs": [_prop_doc(cls, n) for n in REGISTRY.prop_names(cls)]}

    @app.get("/api/props/{cls}/{name}")
    def get_prop_doc(cls: str, name: str):
        return _prop_doc(cls, name)

    @app.put("/api/props/{cls}/{name}")
    def put_prop_doc(cls: str, name: str, body: dict):
        defaults = _prop_doc(cls, name)["defaults"]
        stored = S.store.get_prop_doc(cls, name)
        override = dict(stored[0]) if stored else {}  # fields not in the request keep their edits
        for f in DOC_FIELDS:
            if f in body:
                v = body[f]
                if not isinstance(v, str):
                    raise UserError(f"{f} must be text")
                if v != defaults[f]:
                    override[f] = v
                else:
                    override.pop(f, None)
        if "extra" in body:
            extra = body["extra"]
            if not isinstance(extra, list) or not all(
                isinstance(x, dict) and isinstance(x.get("title"), str) and isinstance(x.get("body"), str) for x in extra
            ):
                raise UserError("extra must be a list of {title, body} sections")
            extra = [{"title": x["title"], "body": x["body"]} for x in extra if x["title"].strip() or x["body"].strip()]
            if extra:
                override["extra"] = extra
            else:
                override.pop("extra", None)
        S.store.put_prop_doc(cls, name, override)
        return _prop_doc(cls, name)

    @app.delete("/api/props/{cls}/{name}")
    def reset_prop_doc(cls: str, name: str):
        S.store.put_prop_doc(cls, name, {})
        return _prop_doc(cls, name)

    # ------------------------------------------------------------------ matrix-lab operator documentation
    # Same wiki as the properties: defaults in numlab/modules/matrix_ops_docs.py, edits in the
    # store under the pseudo-class "matrix_op".
    def _op_doc(key: str) -> dict:
        from numlab.modules import matrix_ops_docs as M

        base = M.OP_DOCS.get(key)
        if base is None:
            raise HTTPException(404, f"unknown operator {key}")
        defaults = {f: (M.links_text(base["links"]) if f == "links" else base[f]) for f in M.OP_DOC_FIELDS}
        stored = S.store.get_prop_doc("matrix_op", key)
        override, updated = stored if stored else ({}, None)
        doc = {**defaults, **override}
        return {
            "key": key,
            "label": base["label"],
            "symbol": base["symbol"],
            "group": base["group"],
            "related": base["related"],
            "defaults": defaults,
            "doc": doc,
            "links": M.parse_links(doc["links"]),
            "edited": sorted(override),
            "updated_at": updated,
        }

    @app.get("/api/opdocs")
    def all_op_docs():
        from numlab.modules.matrix_ops_docs import OP_DOCS

        return {"docs": [_op_doc(k) for k in OP_DOCS]}

    @app.get("/api/opdocs/{key}")
    def get_op_doc(key: str):
        return _op_doc(key)

    @app.put("/api/opdocs/{key}")
    def put_op_doc(key: str, body: dict):
        from numlab.modules.matrix_ops_docs import OP_DOC_FIELDS, parse_links

        cur = _op_doc(key)
        override = {k: v for k, v in cur["doc"].items() if k in cur["edited"]}
        for f in OP_DOC_FIELDS:
            if f not in body:
                continue
            v = body[f]
            if not isinstance(v, str):
                raise UserError(f"{f} must be text")
            if f == "links":
                try:
                    parse_links(v)
                except ValueError as e:
                    raise UserError(str(e)) from None
            if v != cur["defaults"][f]:
                override[f] = v
            else:
                override.pop(f, None)
        S.store.put_prop_doc("matrix_op", key, override)
        return _op_doc(key)

    @app.delete("/api/opdocs/{key}")
    def reset_op_doc(key: str):
        _op_doc(key)
        S.store.put_prop_doc("matrix_op", key, {})
        return _op_doc(key)

    # ------------------------------------------------------------------ objects & values
    @app.post("/api/values")
    def values(body: ValuesIn):
        if body.pool not in ("interactive", "batch"):
            raise UserError("pool must be interactive or batch")
        objs = [(i, S.objects.resolve(body.cls, i)) for i in body.ids[:20_000]]
        vals, pending = S.compute.request(
            body.cls, objs, body.props, pool=body.pool, owner=body.owner, retry=body.retry,
            priority=10 if body.pool == "interactive" else 20,
        )
        return {"values": vals, "pending": pending}

    @app.get("/api/object/{cls}/{oid}")
    def get_object(cls: str, oid: str):
        n = S.objects.resolve(cls, oid)
        return {"id": oid, "v": to_wire(n)}

    @app.get("/api/object/{cls}/{oid}/digits", response_class=PlainTextResponse)
    def get_digits(cls: str, oid: str):
        return gmpy2.digits(S.objects.resolve(cls, oid))

    # ------------------------------------------------------------------ jobs
    @app.get("/api/jobs")
    def jobs(active: bool = False):
        return {"jobs": S.sup.list_jobs(active), "pools": S.sup.status()}

    @app.post("/api/jobs/{job_id}/cancel")
    def cancel(job_id: str):
        return {"cancelled": S.sup.cancel(job_id)}

    @app.post("/api/jobs/cancel-owner/{owner}")
    def cancel_owner(owner: str):
        return {"cancelled": S.sup.cancel_owner(owner)}

    @app.post("/api/debug/{kind}")
    def debug(kind: str, seconds: float = 3600):
        tasks = {"hang": ("debug_hang", {"seconds": seconds}), "busy": ("debug_busy", {"seconds": seconds}),
                 "recursion": ("debug_recursion", {})}
        if kind not in tasks:
            raise HTTPException(404)
        task, args = tasks[kind]
        job = S.sup.submit(task, args, pool="batch", label=f"debug: {kind}")
        return {"job": job.info()}

    # ------------------------------------------------------------------ parameter domains
    @app.post("/api/domain/preview")
    def domain_preview(body: DomainIn):
        """Values of a parameter domain such as [1,5];1 or (1,3];0.5 for one property's parameter."""
        p = parse_refs(body.cls, [body.prop])[0].prop
        if not p.params:
            raise UserError(f"{p.name} has no parameters")
        param = next((q for q in p.params if q.name == (body.param or p.params[0].name)), None)
        if param is None:
            raise UserError(f"{p.name} has no parameter {body.param!r}")
        try:
            d = parse_domain(body.text, param)
        except DomainError as e:
            raise UserError(str(e)) from None
        refs = [p.ref({param.name: v}) for v in d.values[:200]]
        return {"param": param.name, "count": len(d), "values": to_wire(d.values[:200]),
                "refs": refs, "skipped": d.skipped, "notes": d.notes}

    @app.post("/api/instances/expand")
    def expand_instances(body: ExpandIn):
        """Instances for each {prop, domains}; a bad domain is reported in its own entry."""
        return {"results": [instances.safe_expand(body.cls, str(i.get("prop")), i.get("domains") or {}) for i in body.items[:200]]}

    @app.put("/api/instances/{cls}/{prop}")
    def put_instances(cls: str, prop: str, body: DomainsIn):
        """Set (or extend, merge=true) the instances every tab lists; {} removes them."""
        if cls not in REGISTRY.props:
            raise HTTPException(404, f"unknown class {cls}")
        try:
            dom = instances.clean(cls, prop, body.domains)
            if body.merge:
                dom = instances.merge(S.store.get_instances().get(cls, {}).get(prop, {}), dom)
            res = instances.expand(cls, prop, dom)
        except DomainError as e:
            raise UserError(str(e)) from None
        S.store.put_instances(cls, prop, dom)
        _meta_changed()
        return {"domains": dom, **res}

    # ------------------------------------------------------------------ settings & workspaces
    @app.get("/api/settings")
    def get_settings():
        from numlab.core import settings as opts

        return {"sections": opts.schema(), "values": opts.values()}

    @app.put("/api/settings")
    def put_settings(data: dict):
        """Validate and apply {key: value}; null resets a setting to its default."""
        from numlab.core import settings as opts

        resets = [k for k, v in data.items() if v is None]
        try:
            for k in resets:
                if k not in opts.DEFS:
                    raise opts.SettingError(f"unknown setting {k!r}")
            clean = S.settings.normalize({k: v for k, v in data.items() if v is not None})
            clean = opts.validate(clean)
        except opts.SettingError as e:
            raise UserError(str(e)) from None
        opts.reset(resets)
        opts.apply(clean)
        with S.compute.lock:  # limit errors were computed under the old values
            S.compute.transient = {k: v for k, v in S.compute.transient.items() if v.get("kind") != "limit"}
        S.collections.scanner.forget_limited()
        S.store.put_settings(clean)
        if resets:
            S.store.delete_settings(resets + [a for k in resets for a in Settings.aliases(k)])
        return get_settings()

    @app.get("/api/workspace/{ws_id}")
    def get_workspace(ws_id: str):
        return S.store.get_workspace(ws_id) or {"id": ws_id, "name": ws_id, "state": None}

    @app.get("/api/workspace/{ws_id}/history")
    def workspace_history(ws_id: str):
        return {"history": S.store.workspace_history(ws_id)}

    @app.post("/api/workspace/{ws_id}/restore/{hid}")
    def restore_workspace(ws_id: str, hid: int):
        if not S.store.restore_workspace(ws_id, hid):
            raise HTTPException(404)
        return {"ok": True}

    @app.put("/api/workspace/{ws_id}")
    def put_workspace(ws_id: str, data: dict):
        S.store.put_workspace(ws_id, data.get("name", ws_id), data.get("state") or {})
        return {"ok": True}

    # ------------------------------------------------------------------ websocket
    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        await sock.accept()
        q: asyncio.Queue = asyncio.Queue()
        S.hub.queues.add(q)
        try:
            await sock.send_json({"type": "hello", "jobs": S.sup.list_jobs(active_only=True)})

            async def reader():
                while True:
                    await sock.receive_text()  # keepalive / ignore

            rt = asyncio.create_task(reader())
            try:
                while True:
                    msg = await q.get()
                    batch = [msg]
                    while not q.empty() and len(batch) < 200:
                        batch.append(q.get_nowait())
                    await sock.send_json({"type": "batch", "messages": _coalesce(batch)})
            finally:
                rt.cancel()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            S.hub.queues.discard(q)

    return app


def _coalesce(batch: list[dict]) -> list[dict]:
    """Keep only the latest update per job; keep all value messages."""
    latest: dict[str, int] = {}
    for i, m in enumerate(batch):
        if m.get("type") == "job":
            latest[m["job"]["id"]] = i
    return [m for i, m in enumerate(batch) if m.get("type") != "job" or latest[m["job"]["id"]] == i]
