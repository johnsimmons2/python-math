"""Registry of object classes, properties and sequence generators.

Modules register with decorators::

    @prop("integer", result_type="int", cost="moderate", deps=["factorization"], group="Divisors")
    def euler_phi(n, p):          # p resolves other properties of the same object: p.factorization
        ...

Every property gets a ``version_hash`` derived from its source code and its dependencies'
hashes. Cached values are keyed by that hash, so editing a property's code automatically
invalidates its old values, and promoting a tab formula to global (Phase 2) reuses them.
"""

from __future__ import annotations

import hashlib
import inspect
import textwrap
from dataclasses import dataclass, field
from typing import Any, Callable

COSTS = ("trivial", "cheap", "moderate", "expensive")
RESULT_TYPES = ("int", "bool", "float", "str", "int_list", "factorization", "enum")


class GuardError(Exception):
    """A property is undefined or deliberately not computed for this object (deterministic)."""


def error_value(msg: str, kind: str = "error") -> dict:
    return {"$error": msg, "kind": kind}


def is_error(v) -> bool:
    return isinstance(v, dict) and "$error" in v


@dataclass
class ObjectClass:
    name: str
    label: str
    description: str = ""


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

    def meta(self) -> dict:
        return {
            "name": self.name,
            "cls": self.cls,
            "label": self.label,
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


@dataclass
class SequenceParam:
    name: str
    label: str
    type: str = "int"  # int | str
    default: Any = None
    description: str = ""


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
    special: str | None = None  # e.g. "primes": handled by the dense prime store

    def meta(self) -> dict:
        return {
            "name": self.name,
            "label": self.label,
            "cls": self.cls,
            "description": self.description,
            "params": [p.__dict__ for p in self.params],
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

    def dependents(self, cls: str, name: str) -> set[str]:
        """``name`` plus every property that (transitively) depends on it."""
        out = {name}
        changed = True
        while changed:
            changed = False
            for p in self.props[cls].values():
                if p.name not in out and out.intersection(p.deps):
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
                dep_h = "".join(h(d, stack + (name,)) for d in sorted(p.deps))
                if p.kind != "builtin":
                    # user-defined: identity is the source + what it reads, NOT its name or scope,
                    # so promoting a tab formula to global ("Apply all") reuses cached values
                    digest = hashlib.sha256(f"{cls}|{p.kind}|{p.source}|{dep_h}".encode()).hexdigest()[:24]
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
                trajectory=trajectory,
            )
        )
        return fn

    return deco


def sequence(seq: SequenceDef):
    REGISTRY.sequences[seq.name] = seq
    return seq


class Resolver:
    """Lazily evaluates properties of one object, memoizing intermediate results (deps)."""

    def __init__(self, registry: Registry, cls: str, x, known: dict | None = None, mark: Callable | None = None):
        self._reg = registry
        self._cls = cls
        self.x = x
        self.values: dict[str, Any] = dict(known or {})
        # mark(name) -> token; mark(None, token) restores. Lets a worker report the innermost
        # property being computed, so a timeout can be blamed on exactly that property.
        self._mark = mark

    def get(self, name: str):
        if name in self.values:
            v = self.values[name]
        else:
            p = self._reg.prop(self._cls, name)
            token = self._mark(name) if self._mark else None
            try:
                v = p.func(self.x, self)
            except GuardError as e:
                v = error_value(str(e), "guard")
            except _DepError as e:
                v = error_value(f"needs {e.args[0]}: {e.args[1]}", "dependency")
            except (RecursionError, MemoryError):
                raise
            except Exception as e:  # deterministic failure of the property's code
                v = error_value(f"{type(e).__name__}: {e}")
            finally:
                if self._mark:
                    self._mark(None, token)
            self.values[name] = v
        return v

    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)
        v = self.get(name)
        if is_error(v):
            raise _DepError(name, v["$error"])
        return v


class _DepError(Exception):
    pass
