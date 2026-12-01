"""Instances of parameterized properties, populated from domains.

A tab keeps its own domains (``{prop: {param: domain text}}``) in its saved state; global ones
("Apply all") live in the store and are listed in ``/api/meta``. A parameter without a domain
stays at its default; with several domains, every combination is an instance.
"""

from __future__ import annotations

import itertools
import math

from numlab.core.domains import MAX_VALUES, DomainError, parse_domain
from numlab.core.registry import REGISTRY, RefError


def clean(cls: str, prop: str, domains: dict) -> dict[str, str]:
    """Non-empty domain texts for known parameters (raises DomainError)."""
    try:
        p = REGISTRY.prop(cls, prop)
    except KeyError:
        raise DomainError(f"unknown property {prop}") from None
    if not p.params:
        raise DomainError(f"{prop} has no parameters")
    known = {q.name for q in p.params}
    out = {}
    for k, v in (domains or {}).items():
        if k not in known:
            raise DomainError(f"{prop} has no parameter {k!r}")
        if not isinstance(v, str):
            raise DomainError(f"{k}: a domain must be text")
        if v.strip():
            out[k] = v.strip()
    return out


def expand(cls: str, prop: str, domains: dict) -> dict:
    """{"instances": [{ref, label, params}], "notes": [...], "count": n}; raises DomainError."""
    domains = clean(cls, prop, domains)
    p = REGISTRY.prop(cls, prop)
    if not domains:
        return {"instances": [], "notes": [], "count": 0}
    axes, notes = [], []
    for q in p.params:
        if q.name in domains:
            d = parse_domain(domains[q.name], q)
            axes.append(d.values)
            notes += d.notes
        else:
            axes.append([q.effective_default()])
    n = math.prod(len(a) for a in axes)
    if n > MAX_VALUES.value:
        raise DomainError(f"these domains combine to {n:,} instances; the limit is {MAX_VALUES.value:,} (change it in Options)")
    out = []
    for combo in itertools.product(*axes):
        vals = {q.name: v for q, v in zip(p.params, combo)}
        out.append({"ref": p.ref(vals), "label": p.instance_label(vals), "params": {q.name: q.fmt(vals[q.name]) for q in p.params}})
    return {"instances": out, "notes": notes, "count": n}


def safe_expand(cls: str, prop: str, domains: dict) -> dict:
    try:
        return expand(cls, prop, domains)
    except (DomainError, RefError) as e:
        return {"instances": [], "notes": [], "count": 0, "error": str(e)}


def merge(old: dict, new: dict) -> dict[str, str]:
    """Union per parameter, keeping the texts editable and skipping parts already there."""
    out = dict(old)
    for k, v in new.items():
        parts = [x.strip() for x in out.get(k, "").split("∪") if x.strip()]
        out[k] = " ∪ ".join(parts + [x.strip() for x in v.split("∪") if x.strip() and x.strip() not in parts])
    return out
