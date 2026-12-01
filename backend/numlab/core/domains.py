"""Parameter domains: the values a parameterized property is evaluated at.

Syntax (whitespace ignored)::

    domain   := part ( ("∪" | "|" | "U") part )*
    part     := interval [ ";" step ] | "{" value ("," value)* "}" | value
    interval := ("[" | "(") lower "," upper ("]" | ")")     [ ] closed (inclusive), ( ) open
    step     := value                                        default 1, must be > 0
    value    := a numeric expression (7, -3, 1/2, 0.5, 1e3, 2^10, 3!)

Intervals step exactly (rational arithmetic) from the lower bound; an open end drops a bound
only when it is hit exactly. Values are deduplicated and sorted, checked against the
parameter's type and range, and filtered by constraints such as ``prime=True`` (the number of
skipped values is reported). The Options limit ``params.max_domain_values`` caps the size.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from fractions import Fraction

from numlab.core import settings as opts
from numlab.core.expr import ExprError, eval_exact
from numlab.core.registry import Param, RefError, _is_prime, show_number

MAX_VALUES = opts.setting(
    "params.max_domain_values", "int", 200, min=1, max=100_000, label="Max values per domain",
    description="Largest number of parameter values one domain such as [1,500];1 may produce.",
)
_UNION = re.compile(r"∪|\||(?<![A-Za-z_])U(?![A-Za-z_])")


class DomainError(ValueError):
    pass


@dataclass
class Domain:
    values: list
    skipped: int = 0  # values removed by a constraint filter (e.g. not prime)
    notes: list[str] = field(default_factory=list)

    def __len__(self):
        return len(self.values)


def _split_top(text: str, sep: str) -> list[str]:
    """Split on ``sep`` outside of (), [], {}."""
    out, cur, depth = [], [], 0
    for ch in text:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == sep and depth == 0:
            out.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    out.append("".join(cur))
    return out


def _split_union(text: str) -> list[str]:
    """Split on union symbols outside brackets; '|' inside an expression is never valid anyway."""
    out, cur, depth, i = [], [], 0, 0
    while i < len(text):
        ch = text[i]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if depth == 0:
            m = _UNION.match(text, i)
            if m:
                out.append("".join(cur))
                cur = []
                i = m.end()
                continue
        cur.append(ch)
        i += 1
    out.append("".join(cur))
    return out


def _num(text: str, what: str) -> Fraction:
    t = text.strip()
    if not t:
        raise DomainError(f"missing {what}")
    try:
        return Fraction(eval_exact(t))
    except ExprError as e:
        raise DomainError(f"{what}: {e}") from None


def _fmt(v: Fraction) -> str:
    return show_number(v)


def _interval(part: str, limit: int) -> list[Fraction]:
    pieces = _split_top(part, ";")
    if len(pieces) > 2:
        raise DomainError(f"only one step allowed: {part.strip()!r}")
    body, step_txt = pieces[0].strip(), (pieces[1] if len(pieces) == 2 else "")
    lo_open, hi_open = body[0] == "(", body[-1] == ")"
    inner = body[1:-1]
    bounds = _split_top(inner, ",")
    if len(bounds) != 2:
        raise DomainError(f"an interval needs a lower and an upper bound: {part.strip()!r}")
    lo, hi = _num(bounds[0], "lower bound"), _num(bounds[1], "upper bound")
    step = _num(step_txt, "step") if step_txt.strip() else Fraction(1)
    if step <= 0:
        raise DomainError("step must be > 0")
    if lo > hi:
        raise DomainError(f"lower bound must not exceed upper ({_fmt(lo)} > {_fmt(hi)})")
    count = math.floor((hi - lo) / step) + 1  # values lo + k·step ≤ hi
    n = count - lo_open - (hi_open and (hi - lo) % step == 0)
    if n > limit:
        raise _TooMany(n)
    out = [lo + k * step for k in range(count)]
    if lo_open and out and out[0] == lo:
        out = out[1:]
    if hi_open and out and out[-1] == hi:
        out = out[:-1]
    return out


def _top_semis(part: str) -> str:
    """The part's text with bracketed content removed (to see a top-level ';')."""
    out, depth = [], 0
    for ch in part:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif depth == 0:
            out.append(ch)
    return "".join(out)


class _TooMany(Exception):
    def __init__(self, n):
        self.n = n


def _part(part: str, limit: int) -> list[Fraction]:
    p = part.strip()
    if not p:
        raise DomainError("empty part in domain")
    if p[0] == "{":
        if p[-1] != "}":
            raise DomainError(f"missing '}}' in {p!r}")
        items = [x for x in _split_top(p[1:-1], ",")]
        if not any(x.strip() for x in items):
            return []
        return [_num(x, "list value") for x in items]
    if p[0] in "[(" and _looks_interval(p):
        return _interval(p, limit)
    if ";" in _top_semis(p):
        raise DomainError(f"a step only applies to an interval: {p!r}")
    return [_num(p, "value")]


def _looks_interval(p: str) -> bool:
    """'[a,b]…' or '(a,b)…' with a top-level comma inside the first bracket group."""
    depth, close = 0, -1
    for i, ch in enumerate(p):
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
            if depth == 0:
                close = i
                break
    if close < 0:
        raise DomainError(f"unbalanced brackets in {p!r}")
    rest = p[close + 1 :].strip()
    if rest and not rest.startswith(";"):
        return False  # e.g. "(1+2)*3" is a value
    return len(_split_top(p[1:close], ",")) == 2 or p[0] == "["


def _text_domain(text: str, param: Param, limit: int) -> Domain:
    """Text and enum parameters take one value or a {a, b} list (kept in the order given)."""
    items = text[1:-1].split(",") if text[0] == "{" and text[-1] == "}" else [text]
    try:
        vals = list(dict.fromkeys(param.coerce(x.strip().strip('"')) for x in items if x.strip()))
    except RefError as e:
        raise DomainError(str(e)) from None
    if not vals:
        raise DomainError("this domain contains no values")
    if len(vals) > limit:
        raise DomainError(f"this domain has {len(vals):,} values; the limit is {limit:,} (change it in Options)")
    return Domain(vals)


def parse_domain(text: str, param: Param | None = None, *, max_values: int | None = None) -> Domain:
    """Parse a domain into exact values checked against ``param``. Raises DomainError."""
    limit = max_values if max_values is not None else MAX_VALUES.value
    text = (text or "").replace("−", "-")
    if not text.strip():
        raise DomainError("this domain contains no values")
    if param is not None and param.type in ("str", "enum"):
        return _text_domain(text.strip(), param, limit)
    vals: set[Fraction] = set()
    try:
        for part in _split_union(text):
            vals.update(_part(part, limit))
            if len(vals) > limit:
                raise _TooMany(len(vals))
    except _TooMany as e:
        raise DomainError(f"this domain has {show_number(e.n)} values; the limit is {limit:,} (change it in Options)") from None
    ordered = sorted(vals)
    if not ordered:
        raise DomainError("this domain contains no values")
    if param is None:
        return Domain([v.numerator if v.denominator == 1 else v for v in ordered])

    out, skipped, notes = [], 0, []
    for v in ordered:
        try:
            typed = param.check_number(v) if param.type in ("int", "rational") else param.coerce(v)
        except RefError as e:
            if param.type == "int" and v.denominator != 1:
                raise DomainError(f"{param.name} must be an integer; {text.strip()} produces {_fmt(v)}") from None
            raise DomainError(str(e)) from None
        if param.prime and not _is_prime(int(typed)):
            skipped += 1
            continue
        out.append(typed)
    if skipped:
        notes.append(f"{skipped:,} non-prime value{'s' if skipped != 1 else ''} skipped")
    if not out:
        raise DomainError("this domain contains no values" + (f" ({notes[0]})" if notes else ""))
    return Domain(out, skipped, notes)
