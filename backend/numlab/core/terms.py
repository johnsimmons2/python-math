"""Tab sources typed into the New tab page: lists of ranges, formulas a(n) and recurrences.

* ranges: ``1..100, 200..300 step 10, 2^64..2^64 + 50`` (a single value is a range of one);
* formula: ``a(n) = n^2 + 1`` for n from a start to an end. Any term can be computed on its own,
  so a tab can be as long as a range and only the terms on screen are computed;
* recurrence: ``a(n) = a(n-1) + a(n-2)`` with initial values. Any earlier term can be used,
  e.g. ``a(n - a(n-1))``, and the terms are computed in order once, then cached.

Formulas use the formula language of tab formulas, with ``n`` in place of ``x``: properties
(``n.digit_sum``, ``is_prime(n + 2)``), parameters, exact fractions. Terms must be integers.
The API process parses and checks; workers compute the terms.
"""

from __future__ import annotations

import re
from fractions import Fraction

from numlab.core.expr import ExprError, eval_exact

MAX_RANGES = 1000
MAX_RECURRENCE_TERMS = 1_000_000
MAX_TOTAL_BITS = 1 << 28  # all terms of a recurrence together: about 80 million digits
SEQ = "a"  # the name of the sequence inside its own formula


class TermError(ValueError):
    """A term could not be computed (raised in workers; shown to the user as it is)."""


# ---------------------------------------------------------------- ranges
def _split_top(text: str) -> list[str]:
    """Split on commas, semicolons and new lines that are not inside parentheses."""
    out, cur, depth = [], [], 0
    for ch in text:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch in ",;\n" and depth <= 0:
            out.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    out.append("".join(cur))
    return [s.strip() for s in out if s.strip()]


def exact_int(text: str, what: str) -> int:
    v = eval_exact(text, max_bits=200_000)
    if isinstance(v, Fraction) and v.denominator != 1:
        raise ExprError(f"{what} must be a whole number, got {text.strip()}")
    return int(v)


_RANGE = re.compile(r"^(.*?)\s*(?:\.\.|…)\s*(.*?)(?:\s+(?:step|by)\s+(.*))?$", re.S)


def parse_ranges(text: str) -> list[dict]:
    """'1..100, 5, 10..0 step -2' -> [{start, stop, step} as decimal strings], in the order given."""
    items = _split_top(text)
    if not items:
        raise ExprError("type at least one range, such as 1..100")
    if len(items) > MAX_RANGES:
        raise ExprError(f"at most {MAX_RANGES:,} ranges")
    out = []
    for item in items:
        m = _RANGE.match(item)
        if m is None or not m.group(1) or not m.group(2):
            if ".." in item or "step" in item:
                raise ExprError(f"could not read the range {item!r}: write it as a..b or a..b step s")
            v = exact_int(item, item)
            out.append({"start": str(v), "stop": str(v), "step": "1"})
            continue
        a, b = exact_int(m.group(1), "the start"), exact_int(m.group(2), "the end")
        s = exact_int(m.group(3), "the step") if m.group(3) else 1
        if s == 0:
            raise ExprError(f"{item}: the step cannot be 0")
        if (b - a) // s < 0:
            raise ExprError(f"{item} contains no numbers" + (" (count down with step -1)" if b < a and s > 0 else ""))
        out.append({"start": str(a), "stop": str(b), "step": str(s)})
    return out


def range_length(r: dict) -> int:
    return (int(r["stop"]) - int(r["start"])) // int(r["step"]) + 1


def ranges_title(source: str, ranges: list[dict]) -> str:
    def fmt(r):
        a, b, s = r["start"], r["stop"], r["step"]
        short = lambda v: v if len(v) <= 12 else f"{v[:4]}…({len(v.lstrip('-'))} digits)"  # noqa: E731
        return short(a) if a == b else f"{short(a)}..{short(b)}" + ("" if s == "1" else f" step {s}")

    t = ", ".join(fmt(r) for r in ranges[:3]) + (f", … ({len(ranges)} ranges)" if len(ranges) > 3 else "")
    return t if len(t) <= 48 else t[:46] + "…"


# ---------------------------------------------------------------- formulas and recurrences
def clean_formula(text: str) -> str:
    """Drop a leading 'a(n) =' if it was typed."""
    return re.sub(r"^\s*a\s*\(\s*n\s*\)\s*=(?!=)", "", text or "").strip()


def _resolve(name: str) -> str:
    from numlab.core.formula import FormulaError
    from numlab.core.registry import REGISTRY

    p = REGISTRY.props["integer"].get(name)
    if p is None or p.kind != "builtin":  # tab formulas live in their tab, not on the New tab page
        raise FormulaError(f"unknown property '{name}'")
    return name


def compile_term(source: str, recurrence: bool, lookup=None):
    """Compile a(n) = source. For a recurrence, a(i) calls lookup(i)."""
    from numlab.core.formula import FormulaError, compile_formula
    from numlab.core.registry import REGISTRY

    source = clean_formula(source)
    if not source:
        raise FormulaError("type a formula for a(n), such as n^2 + 1")
    seq = (SEQ, lookup or (lambda i: 0))
    c = compile_formula(source, "integer", REGISTRY, _resolve, var="n", sequence=seq)
    if not recurrence and SEQ in c.calls:
        raise FormulaError("a(…) refers to other terms: use Recurrence for that")
    return c


def _term(fn, n: int):
    from numlab.core.registry import REGISTRY, GuardError, Resolver

    try:
        v = fn(n, Resolver(REGISTRY, "integer", n))
    except GuardError as e:
        raise TermError(f"a({n}) is undefined: {e}") from None
    if isinstance(v, Fraction) and v.denominator == 1:
        v = v.numerator
    if isinstance(v, bool):
        raise TermError(f"a({n}) is {str(v).lower()}, a yes/no answer: a tab needs numbers (use if … then … else …, or a filter tab)")
    if isinstance(v, float):
        raise TermError(f"a({n}) = {v:.6g} is a decimal approximation, not an exact whole number (use isqrt, floor or // instead)")
    if not isinstance(v, int):
        raise TermError(f"a({n}) = {str(v)[:60]} is not a whole number (use // or floor for whole-number division)")
    return v


def formula_terms(source: str, first: int, count: int, tick=lambda: None) -> list[int]:
    """a(first), a(first + 1), … for a formula in n."""
    fn = compile_term(source, recurrence=False).fn
    out = []
    for n in range(first, first + count):
        out.append(_term(fn, n))
        tick()
    return out


def recurrence_terms(source: str, initial: list[int], start: int, count: int, max_bits: int, tick=lambda: None) -> list[int]:
    """a(start), …, a(start + count − 1): the initial values, then the formula for the rest."""
    from numlab.core.formula import Undefined

    terms = [int(v) for v in initial[:count]]
    cur = start + len(terms)

    def lookup(i):
        if not isinstance(i, int) or isinstance(i, bool):
            raise Undefined("the index in a(…) must be a whole number")
        if i < start:
            raise Undefined(f"a({i}) comes before the first term a({start})")
        if i >= cur:
            raise Undefined(f"a({i}) is not known yet when computing a({cur}): only earlier terms can be used")
        return terms[i - start]

    fn = compile_term(source, recurrence=True, lookup=lookup).fn
    total = sum(v.bit_length() for v in terms)
    while len(terms) < count:
        v = _term(fn, cur)
        bits = v.bit_length()
        if bits > max_bits:
            raise TermError(f"a({cur}) has about {int(bits * 0.30103):,} digits, more than the maximum input size (Options → Size guards)")
        total += bits
        if total > MAX_TOTAL_BITS:
            raise TermError(f"the terms up to a({cur}) are too large together (over {int(MAX_TOTAL_BITS * 0.30103):,} digits): ask for fewer terms")
        terms.append(v)
        cur += 1
        tick()
    return terms


def formula_title(source: str, extra: str) -> str:
    s = source if len(source) <= 32 else source[:30] + "…"
    return f"a(n) = {s}, {extra}"
