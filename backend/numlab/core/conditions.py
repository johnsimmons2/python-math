"""Conditions over property values, shared by filtered collections, rules and scans.

A condition is ``{"prop": name, "op": op, "value": python_value}``. The frontend evaluates the
same semantics in ``frontend/src/views/rules.ts`` for on-screen highlighting.
"""

from __future__ import annotations

from numlab.core.registry import REGISTRY, is_error

OPS = {
    "true": "is true",
    "false": "is false",
    "eq": "=",
    "ne": "≠",
    "lt": "<",
    "le": "≤",
    "gt": ">",
    "ge": "≥",
    "defined": "is defined",
    "error": "is undefined / failed",
}
NUMERIC_OPS = {"lt", "le", "gt", "ge"}


def _norm(v):
    if isinstance(v, bool):
        return ("bool", v)
    if isinstance(v, (list, tuple)):
        return tuple(_norm(x) for x in v)
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


def evaluate(cond: dict, v) -> bool:
    op = cond["op"]
    if op == "error":
        return is_error(v) or v is None
    if is_error(v) or v is None:
        return False
    if op == "defined":
        return True
    if op == "true":
        return v is True
    if op == "false":
        return v is False
    t = cond.get("value")
    if op in ("eq", "ne"):
        same = _norm(v) == _norm(t)
        return same if op == "eq" else not same
    if op in NUMERIC_OPS:
        if isinstance(v, bool) or not isinstance(v, (int, float)) or isinstance(t, bool) or not isinstance(t, (int, float)):
            return False
        return {"lt": v < t, "le": v <= t, "gt": v > t, "ge": v >= t}[op]
    raise ValueError(f"unknown operator {op!r}")


def validate(cls: str, conds: list[dict]) -> list[dict]:
    out = []
    for c in conds:
        if c.get("op") not in OPS:
            raise ValueError(f"unknown operator {c.get('op')!r}")
        REGISTRY.prop(cls, c["prop"])  # raises KeyError for unknown properties
        out.append({"prop": c["prop"], "op": c["op"], "value": c.get("value")})
    return out


def describe(cls: str, c: dict) -> str:
    label = REGISTRY.prop(cls, c["prop"]).label
    if c["op"] in ("true", "false", "defined", "error"):
        return f"{label} {OPS[c['op']]}"
    v = c.get("value")
    if isinstance(v, list):
        v = "[…]"
    s = str(v)
    return f"{label} {OPS[c['op']]} {s if len(s) <= 16 else s[:14] + '…'}"
