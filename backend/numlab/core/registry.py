"""Registry of object classes, properties and sequence generators.

Modules register with decorators::

    @prop("integer", result_type="int", cost="moderate", deps=["factorization"], group="Divisors")
    def euler_phi(n, p):          # p resolves other properties of the same object: p.factorization
        ...

Every property gets a ``version_hash`` derived from its source code and its dependencies'
hashes. Cached values are keyed by that hash, so editing a property's code automatically
invalidates its old values, and promoting a tab formula to global (Phase 2) reuses them.

Parameterized properties declare ``params=[Param(...)]`` and take them as keyword arguments::

    @prop("integer", result_type="int", params=[Param("m", "int", default=4, min=1)], label="n mod {m}")
    def mod(n, r, *, m):
        return n % m

An *instance* is addressed by a canonical reference (ref) ``name(k=v,...)`` with parameters
sorted by name and every effective value present, e.g. ``mod(m=12)``. A bare name means the
default instance (a property without parameters keeps its bare name as its ref). Each instance
has its own version hash, so its values are cached separately. See ``Registry.parse_ref``.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import re
import textwrap
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Any, Callable

from numlab.core.settings import SettingRef, setting  # noqa: F401  (re-exported for modules)

COSTS = ("trivial", "cheap", "moderate", "expensive")
RESULT_TYPES = ("int", "bool", "float", "str", "int_list", "factorization", "enum", "rational")
PARAM_TYPES = ("int", "rational", "str", "enum")
FORMULA_VERSION = 2  # bump when the meaning of formulas changes (2: exact fractions)


class GuardError(Exception):
    """A property is undefined or deliberately not computed for this object (deterministic)."""


class LimitError(GuardError):
    """Not computed because of a configurable limit (Options). Never cached, so raising the
    limit recomputes it."""


class RefError(ValueError):
    """A property reference or parameter value is invalid (shown to the user; HTTP 422)."""


def error_value(msg: str, kind: str = "error") -> dict:
    return {"$error": msg, "kind": kind}


def is_error(v) -> bool:
    return isinstance(v, dict) and "$error" in v


@dataclass
class ObjectClass:
    name: str
    label: str
    description: str = ""


def _is_prime(v: int) -> bool:
    import gmpy2

    return v >= 2 and bool(gmpy2.is_prime(v))


@dataclass
class Param:
    """A property parameter. ``default`` may be ``setting("key")`` to follow an Options value."""

    name: str
    type: str = "int"  # int | rational | str | enum
    default: Any = None
    min: Any = None
    max: Any = None
    choices: tuple | list | None = None
    prime: bool = False
    label: str = ""
    description: str = ""

    def __post_init__(self):
        if self.type not in PARAM_TYPES:
            raise ValueError(f"unknown parameter type {self.type!r}")
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", self.name):
            raise ValueError(f"bad parameter name {self.name!r}")

    def effective_default(self):
        d = self.default
        if isinstance(d, SettingRef):
            d = d.value
        return self.coerce(d)

    def check_number(self, v: Fraction):
        """Range check of an exact number (raises RefError); returns the typed value."""
        who = f"{self.name} ({self.label})" if self.label and self.label != self.name else self.name
        if self.type == "int":
            if v.denominator != 1:
                raise RefError(f"{who} must be an integer, got {show_number(v)}")
            v = v.numerator
        if self.min is not None and v < self.min:
            raise RefError(f"{who} must be at least {show_number(self.min)}, got {show_number(v)}")
        if self.max is not None and v > self.max:
            raise RefError(f"{who} must be at most {show_number(self.max)}, got {show_number(v)}")
        return v

    def coerce(self, v, *, check_prime: bool = True):
        """Validate and convert a value (python value or text); raises RefError."""
        t = self.type
        if t in ("int", "rational"):
            if isinstance(v, bool):
                raise RefError(f"{self.name} must be a number")
            if isinstance(v, str):
                v = _parse_number(v, self.name)
            elif isinstance(v, float):
                if v != v or v in (float("inf"), float("-inf")):
                    raise RefError(f"{self.name} must be a finite number")
                v = Fraction(repr(v))
            elif not isinstance(v, (int, Fraction)):
                raise RefError(f"{self.name} must be a number")
            v = self.check_number(Fraction(v))
            if check_prime and self.prime and not _is_prime(int(v)):
                raise RefError(f"{self.name} must be prime, got {show_number(v)}")
            return v
        v = str(v)
        if t == "enum" and v not in (self.choices or ()):
            raise RefError(f"{self.name} must be one of {', '.join(self.choices or ())}, got {v!r}")
        return v

    def fmt(self, v) -> str:
        """Canonical text of a value inside a ref."""
        if self.type == "int":
            return str(v)
        if self.type == "rational":
            return _fmt_frac(v)
        if self.type == "enum":
            return v
        return json.dumps(v, ensure_ascii=False)

    def schema(self) -> dict:
        d = self.default
        return {
            "name": self.name,
            "type": self.type,
            "default": self.fmt(self.effective_default()),
            "setting": d.key if isinstance(d, SettingRef) else None,
            "min": _schema_num(self.min),
            "max": _schema_num(self.max),
            "choices": list(self.choices) if self.choices else None,
            "prime": self.prime,
            "label": self.label or self.name,
            "description": self.description,
        }


def _schema_num(v):
    if v is None:
        return None
    if isinstance(v, Fraction):
        return _fmt_frac(v)
    return v if abs(v) < 2**53 else str(v)


def show_number(v) -> str:
    """Short text of an exact number for messages (huge integers are abbreviated)."""
    v = Fraction(v)
    if max(abs(v.numerator).bit_length(), v.denominator.bit_length()) > 200:
        from numlab.core.numbers import frac_approx

        return f"about {frac_approx(v)}"
    return f"{v.numerator:,}" if v.denominator == 1 else _fmt_frac(v)


def _fmt_frac(v) -> str:
    v = Fraction(v)
    return str(v.numerator) if v.denominator == 1 else f"{v.numerator}/{v.denominator}"


def _parse_number(text: str, name: str) -> Fraction:
    from numlab.core.expr import ExprError, eval_exact

    try:
        return Fraction(eval_exact(text))
    except ExprError as e:
        raise RefError(f"{name}: {e}") from None


@dataclass
class PropDef:
    name: str
    cls: str
    func: Callable[[Any, "Resolver"], Any]
    label: str
    result_type: str
    cost: str = "cheap"
    deps: tuple[str, ...] = ()
    group: str = "General"
    description: str = ""
    version: int = 1
    scope: str = "global"  # "global" or "tab:<tab id>"
    kind: str = "builtin"  # builtin | formula | python
    hash: str = ""
    source: str | None = None  # formula / python source for user-defined properties
    # for measures of an iterated process: the sequence that lists the steps, e.g.
    # {"sequence": "collatz", "param": "start", "label": "Collatz trajectory"}
    trajectory: dict | None = None
    display: str | None = None  # user-facing name (internal name may carry an @tab suffix)
    params: tuple[Param, ...] = ()
    # properties this one computes dynamically via r.get(name, **params); part of the version hash
    uses: tuple[str, ...] = ()

    def default_params(self) -> dict:
        return {p.name: p.effective_default() for p in self.params}

    def ref(self, params: dict | None = None) -> str:
        """Canonical ref of an instance (params already coerced; missing ones take defaults)."""
        if not self.params:
            return self.name
        vals = {**self.default_params(), **(params or {})}
        body = ",".join(f"{p.name}={p.fmt(vals[p.name])}" for p in sorted(self.params, key=lambda p: p.name))
        return f"{self.name}({body})"

    def instance_label(self, params: dict | None = None) -> str:
        if not self.params:
            return self.label
        vals = {**self.default_params(), **(params or {})}
        try:
            return self.label.format(**{p.name: p.fmt(vals[p.name]).strip('"') for p in self.params})
        except (KeyError, IndexError, ValueError):
            return self.label

    def meta(self) -> dict:
        return {
            "name": self.name,
            "cls": self.cls,
            "label": self.instance_label(),
            "label_template": self.label,
            "ref": self.ref(),
            "params": [p.schema() for p in self.params],
            "result_type": self.result_type,
            "cost": self.cost,
            "deps": list(self.deps),
            "group": self.group,
            "description": self.description,
            "scope": self.scope,
            "kind": self.kind,
            "hash": self.hash,
            "display": self.display or self.name,
            "source": self.source,
            "trajectory": self.trajectory,
        }


@dataclass(frozen=True)
class Instance:
    """One property with concrete parameter values. Its ``hash`` keys cached values."""

    prop: PropDef
    params: tuple  # ((name, value), ...) sorted by name
    ref: str
    hash: str

    @property
    def name(self) -> str:
        return self.prop.name

    @property
    def kwargs(self) -> dict:
        return dict(self.params)

    @property
    def label(self) -> str:
        return self.prop.instance_label(self.kwargs)


@dataclass
class SequenceParam:
    name: str
    label: str
    type: str = "int"  # int | str
    default: Any = None  # or setting("key") to follow an Options value
    description: str = ""
    min: int | None = None  # a parameter with a range must be given
    max: int | None = None

    @property
    def follows_setting(self) -> bool:
        return isinstance(self.default, SettingRef)

    def effective_default(self):
        return self.default.value if self.follows_setting else self.default


@dataclass
class SequenceDef:
    name: str
    label: str
    cls: str
    description: str
    params: list[SequenceParam]
    # Either term(i, params) for index-addressable sequences, or generate(params, ctx) -> list.
    term: Callable | None = None
    generate: Callable | None = None
    length: Callable[[dict], int] | None = None
    # Dense blocks a generated sequence reads: params -> ("primes" | "aliquot", largest n needed)
    requires: Callable[[dict], tuple[str, int]] | None = None
    special: str | None = None  # e.g. "primes": handled by the dense prime store

    def meta(self) -> dict:
        return {
            "name": self.name,
            "label": self.label,
            "cls": self.cls,
            "description": self.description,
            "params": [{**p.__dict__, "default": p.effective_default()} for p in self.params],
        }


@dataclass
class Registry:
    classes: dict[str, ObjectClass] = field(default_factory=dict)
    props: dict[str, dict[str, PropDef]] = field(default_factory=dict)
    sequences: dict[str, SequenceDef] = field(default_factory=dict)
    docs: dict[str, dict[str, dict]] = field(default_factory=dict)  # cls -> prop -> default doc fields
    _finalized: bool = False

    def add_class(self, c: ObjectClass):
        self.classes[c.name] = c
        self.props.setdefault(c.name, {})

    def add_prop(self, p: PropDef):
        if p.cls not in self.classes:
            raise KeyError(f"unknown object class {p.cls!r}")
        self.props[p.cls][p.name] = p
        self._finalized = False

    def remove_prop(self, cls: str, name: str):
        self.props.get(cls, {}).pop(name, None)
        self._finalized = False

    def prop(self, cls: str, name: str) -> PropDef:
        try:
            return self.props[cls][name]
        except KeyError:
            raise KeyError(f"unknown property {cls}.{name}") from None

    def prop_names(self, cls: str) -> list[str]:
        """Stable ordering of a class's properties (used to report which one is computing)."""
        return list(self.props[cls])

    def default_refs(self, cls: str) -> list[str]:
        """Refs of every property's default instance (what "all properties" means)."""
        return [p.ref() for p in self.props[cls].values()]

    def instance(self, cls: str, name: str, params: dict | None = None) -> Instance:
        """Instance of ``name`` with the given (unvalidated) params; missing ones take defaults."""
        p = self.prop(cls, name)
        given = dict(params or {})
        known = {q.name for q in p.params}
        for k in given:
            if k not in known:
                if not p.params:
                    raise RefError(f"{name} takes no parameters")
                raise RefError(f"{name} has no parameter {k!r} (parameters: {', '.join(sorted(known))})")
        vals = {q.name: (q.coerce(given[q.name]) if q.name in given else q.effective_default()) for q in p.params}
        ref = p.ref(vals)
        # default instances of dependencies whose defaults follow Options are part of the identity
        dyn = "".join("|" + self.props[cls][d].ref() for d in self._dynamic_deps(cls, name))
        if not p.params and not dyn:
            return Instance(p, (), ref, p.hash)
        h = hashlib.sha256(f"{p.hash}|{ref}{dyn}".encode()).hexdigest()[:24]
        return Instance(p, tuple(sorted(vals.items())), ref, h)

    def _dynamic_deps(self, cls: str, name: str) -> tuple[str, ...]:
        """Transitive dependencies with a setting-backed parameter default."""
        props, seen, todo = self.props[cls], set(), list(self.props[cls][name].deps)
        while todo:
            d = todo.pop()
            if d not in seen and d in props:
                seen.add(d)
                todo.extend(props[d].deps)
        return tuple(sorted(d for d in seen if any(isinstance(q.default, SettingRef) for q in props[d].params)))

    def parse_ref(self, cls: str, ref: str) -> Instance:
        """Parse ``name`` or ``name(k=v, ...)`` (or ``name(v)`` for a one-parameter property).

        Values may be expressions (``mod(m=2^10)``). Raises RefError for an unknown property,
        an unknown parameter or an invalid value."""
        if not isinstance(ref, str):
            raise RefError("a property reference must be text")
        if cls not in self.props:
            raise RefError(f"unknown class {cls}")
        name, args = _split_ref(ref)
        if name not in self.props[cls]:
            raise RefError(f"unknown property {name}")
        p = self.props[cls][name]
        if args and not p.params:
            raise RefError(f"{name} takes no parameters")
        given: dict = {}
        for a in args:
            k, eq, v = a.partition("=")
            if eq and re.fullmatch(r"\s*[a-zA-Z_]\w*\s*", k):
                k, v = k.strip(), v.strip()
            elif len(p.params) == 1 and len(args) == 1:
                k, v = p.params[0].name, a.strip()
            else:
                raise RefError(f"{name}: give parameters as name=value")
            if k in given:
                raise RefError(f"{name}: parameter {k} given twice")
            q = next((q for q in p.params if q.name == k), None)
            if q is not None and q.type == "str" and v.startswith('"'):
                try:
                    v = json.loads(v)
                except ValueError:
                    raise RefError(f"{name}: bad text value for {k}") from None
            given[k] = v
        return self.instance(cls, name, given)

    def canonical(self, cls: str, ref: str) -> str:
        return self.parse_ref(cls, ref).ref

    def instance_index(self, cls: str, refs) -> list[str]:
        """Marker table shared by a compute job and the API: every built-in property name, then
        the job's other refs (parameterized instances and formulas) in sorted order. Formulas are
        not listed by default because workers only know the ones their jobs needed. A watchdog
        marker is an index into this table."""
        names = [n for n, p in self.props[cls].items() if p.kind == "builtin"]
        known = set(names)
        return names + sorted({r for r in refs if r not in known})

    def blamed_refs(self, cls: str, marker_ref: str | None, refs) -> set[str]:
        """Which of ``refs`` fail when a job died while computing ``marker_ref``.

        A parameterized instance takes down only itself and the refs of properties that depend
        on its property; a plain property takes down every ref of its dependents."""
        refs = list(refs)
        if marker_ref is None:
            return set(refs)
        base = marker_ref.split("(", 1)[0]
        deps = self.dependents(cls, base) if base in self.props.get(cls, {}) else {base}
        out = set()
        for r in refs:
            rname = r.split("(", 1)[0]
            if r == marker_ref or (rname in deps and (rname != base or "(" not in marker_ref)):
                out.add(r)
        return out

    def dependents(self, cls: str, name: str) -> set[str]:
        """``name`` plus every property that (transitively) depends on it."""
        out = {name}
        changed = True
        while changed:
            changed = False
            for p in self.props[cls].values():
                if p.name not in out and out.intersection(p.deps + p.uses):
                    out.add(p.name)
                    changed = True
        return out

    def finalize(self):
        """Compute version hashes (needs all deps registered)."""
        if self._finalized:
            return
        for cls, props in self.props.items():
            done: dict[str, str] = {}

            def h(name: str, stack=()) -> str:
                if name in done:
                    return done[name]
                if name in stack:
                    raise ValueError(f"dependency cycle: {' -> '.join(stack + (name,))}")
                p = props[name]
                dep_h = "".join(h(d, stack + (name,)) for d in sorted(p.deps + p.uses))
                if p.kind != "builtin":
                    # user-defined: identity is the source + what it reads, NOT its name or scope,
                    # so promoting a tab formula to global ("Apply all") reuses cached values
                    digest = hashlib.sha256(f"{cls}|{p.kind}|{FORMULA_VERSION}|{p.source}|{dep_h}".encode()).hexdigest()[:24]
                else:
                    try:
                        src = textwrap.dedent(inspect.getsource(p.func))
                    except (OSError, TypeError):
                        src = repr(p.func)
                    digest = hashlib.sha256(f"{cls}|{name}|{p.version}|{src}|{dep_h}".encode()).hexdigest()[:24]
                done[name] = digest
                p.hash = digest
                return digest

            for n in props:
                h(n)
        self._finalized = True


REGISTRY = Registry()

DOC_FIELDS = ("summary", "meaning", "calculation", "notes", "oeis")


def register_docs(cls: str, docs: dict[str, dict]):
    """Default documentation for properties (editable copies live in the store)."""
    for name, d in docs.items():
        unknown = set(d) - set(DOC_FIELDS)
        if unknown:
            raise ValueError(f"unknown doc fields for {cls}.{name}: {unknown}")
        REGISTRY.docs.setdefault(cls, {})[name] = d


def default_doc(cls: str, name: str) -> dict:
    p = REGISTRY.prop(cls, name)
    d = {f: "" for f in DOC_FIELDS}
    d.update(REGISTRY.docs.get(cls, {}).get(name, {}))
    if not d["summary"]:
        d["summary"] = (p.description or p.label).split("\n")[0]
    return d


def object_class(name: str, label: str, description: str = ""):
    REGISTRY.add_class(ObjectClass(name, label, description))


def prop(
    cls: str,
    *,
    result_type: str,
    label: str | None = None,
    cost: str = "cheap",
    deps: tuple[str, ...] | list[str] = (),
    group: str = "General",
    description: str = "",
    version: int = 1,
    params: list[Param] | tuple[Param, ...] = (),
    uses: list | tuple = (),
    trajectory: dict | None = None,
):
    assert cost in COSTS, cost
    assert result_type in RESULT_TYPES, result_type

    def deco(fn):
        REGISTRY.add_prop(
            PropDef(
                name=fn.__name__,
                cls=cls,
                func=fn,
                label=label or fn.__name__.replace("_", " "),
                result_type=result_type,
                cost=cost,
                deps=tuple(deps),
                group=group,
                description=description or (inspect.getdoc(fn) or ""),
                version=version,
                params=tuple(params),
                uses=tuple(u if isinstance(u, str) else u[0] for u in uses),
                trajectory=trajectory,
            )
        )
        return fn

    return deco


def sequence(seq: SequenceDef):
    REGISTRY.sequences[seq.name] = seq
    return seq


class Resolver:
    """Lazily evaluates properties of one object, memoizing intermediate results (deps).

    Memoized by canonical ref, so ``r.get("mod", m=6)`` and ``r.get_ref("mod(m=6)")`` share one
    value. ``r.factorization`` is the default instance of a property."""

    def __init__(self, registry: Registry, cls: str, x, known: dict | None = None, mark: Callable | None = None):
        self._reg = registry
        self._cls = cls
        self.x = x
        self.values: dict[str, Any] = dict(known or {})
        # mark(ref) -> token; mark(None, token) restores. Lets a worker report the innermost
        # instance being computed, so a timeout can be blamed on exactly that instance.
        self._mark = mark
        self._inst: dict[str, Instance] = {}

    def get(self, name: str, **params):
        if not params and name in self.values:
            return self.values[name]
        p = self._reg.props[self._cls].get(name)
        if p is None or (not params and not p.params):
            return self._eval(name, None)
        return self.compute(self._reg.instance(self._cls, name, params))

    def get_ref(self, ref: str):
        if ref in self.values:
            return self.values[ref]
        inst = self._inst.get(ref)
        if inst is None:
            inst = self._inst[ref] = self._reg.parse_ref(self._cls, ref)
        return self.compute(inst)

    def compute(self, inst: Instance):
        if inst.ref in self.values:
            return self.values[inst.ref]
        return self._eval(inst.ref, inst)

    def _eval(self, ref: str, inst: Instance | None):
        if ref in self.values:
            return self.values[ref]
        p = inst.prop if inst is not None else self._reg.prop(self._cls, ref)
        token = self._mark(ref) if self._mark else None
        try:
            v = p.func(self.x, self, **(inst.kwargs if inst is not None else {}))
            if isinstance(v, Fraction) and v.denominator == 1:
                v = v.numerator
        except LimitError as e:
            v = error_value(str(e), "limit")
        except GuardError as e:
            v = error_value(str(e), "guard")
        except _DepError as e:  # a dependency stopped by an Options limit stays a limit (not cached)
            v = error_value(f"needs {e.args[0]}: {e.args[1]}", "limit" if e.args[2] == "limit" else "dependency")
        except (RecursionError, MemoryError):
            raise
        except RefError as e:
            v = error_value(str(e))
        except Exception as e:  # deterministic failure of the property's code
            v = error_value(f"{type(e).__name__}: {e}")
        finally:
            if self._mark:
                self._mark(None, token)
        self.values[ref] = v
        return v

    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)
        v = self.get(name)
        if is_error(v):
            raise _DepError(name, v["$error"], v.get("kind"))
        return v


class _DepError(Exception):
    pass


def _split_ref(ref: str) -> tuple[str, list[str]]:
    """'mod(m=4)' -> ('mod', ['m=4']); arguments split on top-level commas."""
    ref = ref.strip()
    m = re.match(r"([a-zA-Z_]\w*(?:@[\w\-]+)?)\s*(\(.*\))?\s*$", ref, re.S)  # name@tab = tab formula
    if not m:
        raise RefError(f"bad property reference {ref[:60]!r}")
    name, body = m.group(1), m.group(2)
    if body is None:
        return name, []
    args, cur, depth, quote, esc = [], [], 0, False, False
    for ch in body[1:-1]:
        if quote:
            cur.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                quote = False
            continue
        if ch == '"':
            quote = True
        elif ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
            if depth < 0:
                raise RefError(f"unbalanced parentheses in {ref[:60]!r}")
        elif ch == "," and depth == 0:
            args.append("".join(cur))
            cur = []
            continue
        cur.append(ch)
    if depth or quote:
        raise RefError(f"unbalanced parentheses or quotes in {ref[:60]!r}")
    last = "".join(cur)
    if last.strip() or args:
        args.append(last)
    if any(not a.strip() for a in args):
        raise RefError(f"empty parameter in {ref[:60]!r}")
    return name, args
