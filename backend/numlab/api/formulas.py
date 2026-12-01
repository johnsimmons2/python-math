"""User-defined properties: math formulas and Python cells, scoped to a tab or global.

Naming: a formula has a user name (``mod4``). Global formulas use it as their internal property
name; tab formulas use ``mod4@<tab id>`` so several tabs can each have their own ``mod4``.
Inside a tab, formulas see that tab's formulas first, then global properties. "Apply all"
(promote) turns a tab formula into a global one; its version hash does not depend on the name or
scope, so every value already computed is reused.
"""

from __future__ import annotations

import re
import threading

from numlab.core.formula import FormulaError, compile_formula, python_deps, register, valid_name
from numlab.core.registry import REGISTRY

KINDS = ("formula", "python")


def internal_name(display: str, scope: str) -> str:
    return display if scope == "global" else f"{display}@{scope[4:]}"


class Formulas:
    def __init__(self, store):
        self.store = store
        self.defs: dict[str, dict] = {}
        self.lock = threading.Lock()
        # start from this store only: drop formulas a previous app in this process registered
        for cls, props in REGISTRY.props.items():
            for n in [n for n, p in props.items() if p.kind != "builtin"]:
                REGISTRY.remove_prop(cls, n)
        pending = store.get_formulas()
        # register in dependency order (a formula may read another formula)
        for _ in range(len(pending) + 1):
            left = []
            for d in pending:
                try:
                    register(REGISTRY, d, in_worker=False)
                    self.defs[d["name"]] = d
                except FormulaError:
                    left.append(d)
            if not left or len(left) == len(pending):
                for d in left:
                    print(f"[numlab] could not load formula {d['name']}: dependencies missing, or a built-in now has that name")
                break
            pending = left
        REGISTRY.finalize()

    # ------------------------------------------------------------------ resolution
    def resolve_map(self, cls: str, scope: str, names: list[str], exclude: str | None = None) -> dict[str, str]:
        out = {}
        for u in names:
            if scope.startswith("tab:") and f"{u}@{scope[4:]}" in REGISTRY.props[cls] and f"{u}@{scope[4:]}" != exclude:
                out[u] = f"{u}@{scope[4:]}"
            elif u in REGISTRY.props[cls] and u != exclude:
                out[u] = u
            else:
                raise FormulaError(f"unknown property '{u}'")
        return out

    def _user_deps(self, cls: str, kind: str, source: str, scope: str, exclude: str | None) -> dict[str, str]:
        if kind == "python":
            return self.resolve_map(cls, scope, python_deps(source), exclude)
        seen: dict[str, str] = {}

        def resolve(u):
            seen[u] = self.resolve_map(cls, scope, [u], exclude)[u]
            return seen[u]

        compile_formula(source, cls, REGISTRY, resolve)  # raises FormulaError with a clear message
        return seen

    def build(self, cls, display, source, kind, scope, label=None, result_type=None, exclude=None) -> dict:
        if cls not in REGISTRY.props:
            raise FormulaError(f"unknown class {cls}")
        if kind not in KINDS:
            raise FormulaError("kind must be 'formula' or 'python'")
        if not valid_name(display):
            raise FormulaError("name must start with a letter or _, and use only a–z, 0–9 and _ (e.g. mod4)")
        if not (scope == "global" or re.fullmatch(r"tab:[A-Za-z0-9_\-]+", scope)):
            raise FormulaError("scope must be 'global' or 'tab:<id>'")
        if not source.strip():
            raise FormulaError("the formula is empty")
        name = internal_name(display, scope)
        deps_map = self._user_deps(cls, kind, source, scope, exclude=name)
        return {
            "name": name, "cls": cls, "display": display, "label": label or display, "kind": kind,
            "source": source, "scope": scope, "result_type": result_type or "int", "deps_map": deps_map,
        }

    # ------------------------------------------------------------------ CRUD
    def define(self, d: dict, replace: bool = False) -> dict:
        with self.lock:
            cur = REGISTRY.props[d["cls"]].get(d["name"])
            if cur is not None and not replace:
                raise FormulaError(f"a property named '{d['display']}' already exists here")
            if cur is not None and cur.kind == "builtin":
                raise FormulaError(f"'{d['display']}' is a built-in property")
            old = self.defs.get(d["name"])
            register(REGISTRY, d, in_worker=False)
            try:
                REGISTRY.finalize()  # raises on dependency cycles
            except ValueError as e:
                if old:
                    register(REGISTRY, old, in_worker=False)
                else:
                    REGISTRY.remove_prop(d["cls"], d["name"])
                REGISTRY.finalize()
                raise FormulaError(str(e)) from None
            self.defs[d["name"]] = d
            self.store.put_formula(d)
            self.store.register_props([REGISTRY.prop(d["cls"], d["name"]).meta()])
            return REGISTRY.prop(d["cls"], d["name"]).meta()

    def dependents(self, name: str) -> list[str]:
        return sorted(n for n, d in self.defs.items() if name in d["deps_map"].values())

    def delete(self, name: str):
        with self.lock:
            d = self.defs.get(name)
            if not d:
                raise KeyError(name)
            users = self.dependents(name)
            if users:
                raise FormulaError(f"used by {', '.join(users)}; delete or change those first")
            REGISTRY.remove_prop(d["cls"], name)
            REGISTRY.finalize()
            del self.defs[name]
            self.store.delete_formula(name)

    def promote(self, name: str, new_display: str | None = None) -> dict:
        """'Apply all': make a tab formula global (same values; nothing is recomputed)."""
        d = self.defs.get(name)
        if not d:
            raise KeyError(name)
        if d["scope"] == "global":
            raise FormulaError("already global")
        display = new_display or d["display"]
        if display in REGISTRY.props[d["cls"]]:
            raise FormulaError(f"a global property named '{display}' already exists; choose another name")
        new = {**d, "name": display, "display": display, "scope": "global"}
        # a global formula can only read global properties
        for u, internal in d["deps_map"].items():
            if "@" in internal:
                raise FormulaError(f"it reads the tab formula '{u}'; apply that one to all first")
        meta = self.define(new)
        # retarget other formulas of the same tab that read the old name
        for other in list(self.defs.values()):
            if name in other["deps_map"].values():
                other = {**other, "deps_map": {u: (display if i == name else i) for u, i in other["deps_map"].items()}}
                self.define(other, replace=True)
        with self.lock:
            REGISTRY.remove_prop(d["cls"], name)
            REGISTRY.finalize()
            self.defs.pop(name, None)
            self.store.delete_formula(name)
        return meta

    def delete_tab(self, tab: str):
        """Remove all formulas of a closed tab (in dependency-safe order)."""
        names = [n for n, d in self.defs.items() if d["scope"] == f"tab:{tab}"]
        for _ in range(len(names) + 1):
            for n in list(names):
                try:
                    self.delete(n)
                    names.remove(n)
                except FormulaError:
                    pass

    # ------------------------------------------------------------------ worker payloads
    def payload(self, cls: str, names) -> list[dict]:
        """Definitions of every user-defined property reachable from `names`, dependencies first."""
        out, seen = [], set()

        def visit(n):
            if n in seen:
                return
            seen.add(n)
            p = REGISTRY.props.get(cls, {}).get(n)
            if p is None:
                return
            for dep in p.deps:
                visit(dep)
            if n in self.defs:
                out.append(self.defs[n])

        for n in names:
            visit(n)
        return out


MANAGER: Formulas | None = None


def payload(cls: str, names) -> list[dict]:
    return MANAGER.payload(cls, names) if MANAGER else []
