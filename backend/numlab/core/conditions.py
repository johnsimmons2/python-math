"""Conditions over property values, shared by filtered collections, rules and scans.

A condition is ``{"prop": name, "op": op, "value": python_value}``. The frontend evaluates the
same semantics in ``frontend/src/views/rules.ts`` for on-screen highlighting.
"""

from __future__ import annotations

from fractions import Fraction

from numlab.core.registry import REGISTRY, RefError, is_error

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
    if isinstance(v, Fraction) and v.denominator == 1:
        return v.numerator
    return v


def _exact(t, v):
    """Compare a target against an exact (Fraction) value exactly: decimals typed by the user mean
    their decimal value (0.1 == 1/10), and text like "3/2" is accepted."""
    if isinstance(v, Fraction) and not isinstance(t, bool):
        if isinstance(t, float) and t == t and t not in (float("inf"), float("-inf")):
            return Fraction(repr(t))
        if isinstance(t, str):
            try:
                return Fraction(t.strip())
            except (ValueError, ZeroDivisionError):
                return t
    return t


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
    t = _exact(cond.get("value"), v)
    if op in ("eq", "ne"):
        same = _norm(v) == _norm(t)
        return same if op == "eq" else not same
    if op in NUMERIC_OPS:
        num = (int, float, Fraction)
        if isinstance(v, bool) or not isinstance(v, num) or isinstance(t, bool) or not isinstance(t, num):
            return False
        return {"lt": v < t, "le": v <= t, "gt": v > t, "ge": v >= t}[op]
    raise ValueError(f"unknown operator {op!r}")


def validate(cls: str, conds: list[dict]) -> list[dict]:
    """Check operators and canonicalize each condition's property ref (raises ValueError)."""
    out = []
    for c in conds:
        if c.get("op") not in OPS:
            raise ValueError(f"unknown operator {c.get('op')!r}")
        ref = REGISTRY.parse_ref(cls, c.get("prop")).ref  # RefError (a ValueError) if invalid
        out.append({"prop": ref, "op": c["op"], "value": c.get("value")})
    return out


def describe(cls: str, c: dict) -> str:
    try:
        label = REGISTRY.parse_ref(cls, c["prop"]).label
    except RefError:
        label = c["prop"]
    if c["op"] in ("true", "false", "defined", "error"):
        return f"{label} {OPS[c['op']]}"
    v = c.get("value")
    if isinstance(v, list):
        v = "[…]"
    elif isinstance(v, dict) and "$int" in v:
        v = v["$int"]
    elif isinstance(v, dict) and "$frac" in v:
        n, d = (x["$int"] if isinstance(x, dict) and "$int" in x else x for x in (v["$frac"].get("n"), v["$frac"].get("d")))
        v = f"{n}/{d}"
    s = str(v)
    return f"{label} {OPS[c['op']]} {s if len(s) <= 16 else s[:14] + '…'}"
