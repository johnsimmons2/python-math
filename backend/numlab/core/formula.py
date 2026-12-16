"""Formula language for user-defined properties (and Python cells).

Math-style, compiled to closures (no eval of user text)::

    x mod 4                       x.digit_sum ^ 2               x.collatz_steps - x.digit_sum
    if isprime(x + 2) then 1 else 0                                 euler_phi(x + 1) / x
    x.is_prime and x mod 4 == 1   len(x.divisors)                sum(x.divisors) - x

* ``x`` is the object; ``x.name`` reads one of its properties (built-in or formula).
* Any integer property can also be called as a function on another number: ``is_prime(x + 2)``.
* Parameters go in parentheses: ``x.mod(m=6)``, ``x.mod(6)``, ``mod(x + 1, m=6)``. They must be constants.
* Functions of two numbers take any expressions: ``mod(x, x.omega)``, ``legendre(a, p)``, ``order(a, n)``,
  ``v(p, x)``. The graph's connection rules have the same ones (``frontend/src/formula/expr.ts``);
  ``tests/test_formula_functions.py`` checks that both agree.
* Arithmetic is exact: ``/`` and decimals such as ``0.5`` give exact fractions; ``//`` floors.
* Undefined inputs (e.g. a property that is undefined for x) make the result undefined.

Python cells (kind "python") are user code run inside worker processes only, under the watchdog:
either a single expression in ``x`` and ``p`` (``p.digit_sum`` / ``p.get("name")``), or a body
that ``return``s a value.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from fractions import Fraction

import gmpy2
from lark import Lark, Token
from lark.exceptions import LarkError

from numlab.core.registry import REGISTRY, GuardError, RefError, Resolver, is_error

GRAMMAR = r"""
?start: expr
?expr: "if" expr "then" expr "else" expr -> ifelse
     | orexpr
?orexpr: orexpr "or" andexpr -> or_
       | andexpr
?andexpr: andexpr "and" notexpr -> and_
        | notexpr
?notexpr: "not" notexpr -> not_
        | cmp
?cmp: arith (CMPOP arith)+ -> compare
    | arith
?arith: arith "+" term -> add
      | arith "-" term -> sub
      | term
?term: term "*" unary -> mul
     | term "/" unary -> div
     | term "//" unary -> floordiv
     | term "mod" unary -> mod
     | term "%" unary -> mod
     | unary
?unary: "-" unary -> neg
      | "+" unary
      | power
?power: postfix ("^" | "**") unary -> pow
      | postfix
?postfix: postfix "!" -> fact
        | postfix "." NAME "(" [expr ("," expr)*] ")" -> attrcall
        | postfix "." NAME -> attr
        | atom
?atom: NUMBER -> number
     | NAME "(" [expr ("," expr)*] ")" -> call
     | NAME -> name
     | "(" expr ")"
     | "[" [expr ("," expr)*] "]" -> listlit

CMPOP: "==" | "!=" | "<=" | ">=" | "<" | ">" | "=" | "≠" | "≤" | "≥"
NUMBER: /\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/
NAME: /[a-zA-Z_][a-zA-Z0-9_]*/
%ignore /\s+/
"""

_parser = Lark(GRAMMAR, parser="lalr")
NAME_RE = re.compile(r"^[a-z_][a-z0-9_]{0,40}$")


class FormulaError(ValueError):
    pass


class Undefined(Exception):
    """An input was undefined, so the formula's value is undefined (stored as a guard error)."""


# ---------------------------------------------------------------- helpers used by compiled code
def _num(v):
    if isinstance(v, bool):
        return int(v)
    if is_error(v) or v is None:
        raise Undefined("an input is undefined")
    return v


def _norm(v):
    """Whole fractions become plain integers."""
    return v.numerator if isinstance(v, Fraction) and v.denominator == 1 else v


def _div(a, b):
    a, b = _num(a), _num(b)
    if b == 0:
        raise Undefined("division by zero")
    if isinstance(a, int) and isinstance(b, int):
        return _norm(Fraction(a, b))
    return _norm(a / b)


def _floordiv(a, b):
    a, b = _num(a), _num(b)
    if b == 0:
        raise Undefined("division by zero")
    return _norm(a // b)


def _mod(a, b):
    a, b = _num(a), _num(b)
    if b == 0:
        raise Undefined("mod by zero")
    return _norm(a % b)


def _pow(a, b):
    a, b = _num(a), _num(b)
    if isinstance(b, int) and isinstance(a, (int, Fraction)):
        if abs(b) > 100_000 and a not in (0, 1, -1):
            raise Undefined("exponent too large")
        if b < 0 and a == 0:
            raise Undefined("division by zero")
        return _norm(Fraction(a) ** b) if b < 0 or isinstance(a, Fraction) else a**b
    v = float(a) ** float(b) if isinstance(a, Fraction) or isinstance(b, Fraction) else a**b
    if isinstance(v, complex):
        raise Undefined("not a real number")
    return v


def _fact(n):
    n = _num(n)
    if not isinstance(n, int) or n < 0:
        raise Undefined("factorial needs a non-negative integer")
    if n > 100_000:
        raise Undefined("factorial argument too large")
    return int(gmpy2.fac(n))


def _cmp(op, a, b):
    if is_error(a) or is_error(b) or a is None or b is None:
        raise Undefined("an input is undefined")
    if op in ("==", "="):
        return a == b
    if op in ("!=", "≠"):
        return a != b
    a, b = _num(a), _num(b)
    return {"<": a < b, "<=": a <= b, "≤": a <= b, ">": a > b, ">=": a >= b, "≥": a >= b}[op]


def _int_arg(v, fn):
    v = _num(v)
    if not isinstance(v, int):
        raise Undefined(f"{fn}() needs an integer")
    return v


def _legendre(a, p):
    a, p = _int_arg(a, "legendre"), _int_arg(p, "legendre")
    if p < 3 or not gmpy2.is_prime(p):
        raise Undefined("legendre(a, p) needs an odd prime p")
    return int(gmpy2.legendre(a, p))


def _order(a, n):
    from numlab.modules.arith_modular import order_mod

    a, n = _int_arg(a, "order"), _int_arg(n, "order")
    if n < 1 or math.gcd(a, n) != 1:
        raise Undefined("order(a, n) needs n ≥ 1 and a coprime to n")
    f = Resolver(REGISTRY, "integer", n).get("factorization")
    if is_error(f):
        raise Undefined(f["$error"])
    return order_mod(a, f)


def _v(p, x):
    """Exponent of the prime p in x; for a fraction, numerator minus denominator."""
    p, x = _int_arg(p, "v"), _num(x)
    if p < 2 or not gmpy2.is_prime(p):
        raise Undefined("v(p, x) needs a prime p")
    if x == 0 or not isinstance(x, (int, Fraction)):
        raise Undefined("v(p, x) needs an exact nonzero x")
    return sum(sign * int(gmpy2.remove(abs(m), p)[1]) for m, sign in ((x.numerator, 1), (x.denominator, -1)))


def _digit_list(n, b=10):
    from numlab.modules.arith_modular import digits_of

    n, b = abs(_int_arg(n, "digit_list")), _int_arg(b, "digit_list")
    if b < 2:
        raise Undefined("the base must be at least 2")
    return digits_of(n, b)


def _digit_count(n, b=10):
    n, b = abs(_int_arg(n, "digits")), _int_arg(b, "digits")
    if b < 2:
        raise Undefined("the base must be at least 2")
    return len(gmpy2.digits(n, b)) if b <= 62 else len(_digit_list(n, b))


def _nth_prime(n):
    if n < 1:
        raise Undefined("prime(k) needs k ≥ 1")
    if n > 10**8:
        raise Undefined("prime(k) is computed for k up to 10^8")
    from sympy import prime

    return int(prime(n))


def _exact_part(v, part):
    v = _num(v)
    if not isinstance(v, (int, Fraction)):
        raise Undefined(f"{part}() needs an exact number")
    return getattr(v, part)


FUNCS = {
    "abs": lambda a: abs(_num(a)),
    "gcd": lambda *a: math.gcd(*(_int_arg(v, "gcd") for v in a)),
    "lcm": lambda *a: math.lcm(*(_int_arg(v, "lcm") for v in a)),
    "min": lambda *a: min(_num(v) for v in (a[0] if len(a) == 1 and isinstance(a[0], list) else a)),
    "max": lambda *a: max(_num(v) for v in (a[0] if len(a) == 1 and isinstance(a[0], list) else a)),
    "sum": lambda xs: sum(_num(v) for v in xs),
    "len": lambda xs: len(xs),
    "contains": lambda xs, v: v in xs,
    "isqrt": lambda a: math.isqrt(_int_arg(a, "isqrt")),
    "sqrt": lambda a: math.sqrt(_num(a)),
    "log": lambda a, b=None: math.log(_num(a)) if b is None else math.log(_num(a), _num(b)),
    "log10": lambda a: math.log10(_num(a)),
    "log2": lambda a: math.log2(_num(a)),
    "floor": lambda a: math.floor(_num(a)),
    "ceil": lambda a: math.ceil(_num(a)),
    "round": lambda a: round(_num(a)),
    "divides": lambda a, b: _int_arg(a, "divides") != 0 and _int_arg(b, "divides") % _int_arg(a, "divides") == 0,
    "binomial": lambda n, k: int(gmpy2.comb(_int_arg(n, "binomial"), _int_arg(k, "binomial"))),
    "fib": lambda n: int(gmpy2.fib(_int_arg(n, "fib"))),
    "isprime": lambda n: _int_arg(n, "isprime") > 1 and bool(gmpy2.is_prime(_int_arg(n, "isprime"))),
    "digits": _digit_count,
    "digit_list": _digit_list,
    "mod": _mod,
    "legendre": _legendre,
    "order": _order,
    "v": _v,
    "numerator": lambda a: _exact_part(a, "numerator"),
    "prime": lambda n: _nth_prime(_int_arg(n, "prime")),
    "denominator": lambda a: _exact_part(a, "denominator"),
    "reverse": lambda n: int(str(abs(_int_arg(n, "reverse")))[::-1]) * (1 if _int_arg(n, "reverse") >= 0 else -1),
}
# How many arguments (others are checked when evaluated). A property or formula with one of these
# names still works as a function: with another number of arguments or name=value parameters it is
# the property, and a user's own formula always wins.
ARITY = {"mod": (2, 2), "legendre": (2, 2), "order": (2, 2), "v": (2, 2), "digits": (1, 2), "digit_list": (1, 2),
         "numerator": (1, 1), "denominator": (1, 1), "isqrt": (1, 1), "prime": (1, 1)}
CONSTS = {"true": True, "false": False, "pi": math.pi, "e": math.e}


@dataclass
class Compiled:
    fn: object  # (x, resolver) -> value
    deps: list[str]  # user names of x's properties read directly (x.name)
    calls: list[str]  # property names used as functions on other numbers


def compile_formula(source: str, cls: str, registry, resolve_name, *, var: str = "x", sequence=None) -> Compiled:
    """Compile a formula. ``resolve_name(user_name) -> internal prop name`` (raises FormulaError).

    ``var`` names the object (``n`` for tab sources). ``sequence = (name, get)`` makes ``name(i)`` call
    ``get(i)``: a recurrence reading its own earlier terms."""
    try:
        tree = _parser.parse(source)
    except LarkError as e:
        raise FormulaError(f"could not parse formula: {str(e).splitlines()[0]}") from None
    deps: list[str] = []
    calls: list[str] = []

    def const_params(prop: str, internal: str, nodes) -> dict:
        """Constant parameters from call arguments: name=value, or one bare value."""
        pd = registry.props[cls][internal]
        out: dict = {}
        for nd in nodes:
            k, vn = None, nd
            # "m=6" parses as a comparison between the name m and 6
            if getattr(nd, "data", None) == "compare" and len(nd.children) == 3 and str(nd.children[1]) == "=":
                left = nd.children[0]
                if getattr(left, "data", None) == "name":
                    k, vn = str(left.children[0]), nd.children[2]
            if k is None:
                if len(pd.params) != 1 or len(nodes) != 1:
                    raise FormulaError(f"{prop}: give parameters as name=value")
                k = pd.params[0].name
            if k in out:
                raise FormulaError(f"{prop}: parameter {k} given twice")
            if getattr(vn, "data", None) == "name" and str(vn.children[0]) not in (var, *CONSTS):
                out[k] = str(vn.children[0])  # a word, for text / enum parameters
                continue
            try:
                out[k] = ev(vn)(None, None)
            except FormulaError:
                raise
            except Exception:
                raise FormulaError(f"{prop}: parameter {k} must be a constant") from None
            if out[k] is None:
                raise FormulaError(f"{prop}: parameter {k} must be a constant")
        try:
            registry.instance(cls, internal, out)  # validates; defaults are resolved when evaluated
        except RefError as e:
            raise FormulaError(str(e)) from None
        return out

    def prop_of(base, prop, nodes):
        internal = resolve_name(prop)
        kw = const_params(prop, internal, nodes) if nodes else {}
        if getattr(base, "data", None) == "name" and str(base.children[0]) == var:
            deps.append(prop)

            def get(x, p):
                v = p.get(internal, **kw)
                if is_error(v):
                    raise Undefined(f"{var}.{prop} is undefined")
                return v

            return get
        inner = ev(base)  # property of another number: (x+1).digit_sum
        calls.append(prop)
        return lambda x, p: _other(registry, cls, inner(x, p), internal, kw)

    def named(nd) -> bool:
        return (getattr(nd, "data", None) == "compare" and len(nd.children) == 3 and str(nd.children[1]) == "="
                and getattr(nd.children[0], "data", None) == "name" and str(nd.children[0].children[0]) != var)

    def is_prop_call(fname, nodes) -> bool:
        """Whether a name that is both a function and a property means the property here."""
        if fname not in ARITY:
            return False
        try:
            pd = registry.props[cls][resolve_name(fname)]
        except (FormulaError, KeyError):
            return False
        lo, hi = ARITY[fname]
        return pd.kind != "builtin" or any(named(nd) for nd in nodes) or not lo <= len(nodes) <= hi

    def ev(node):
        if isinstance(node, Token):
            raise FormulaError(f"unexpected {node!r}")
        t, ch = node.data, node.children
        if t == "number":
            s = str(ch[0]).replace("_", "")
            if re.fullmatch(r"\d+", s):
                v = int(s)
            else:
                v = _norm(Fraction(s))
            return lambda x, p: v
        if t == "name":
            n = str(ch[0])
            if n == var:
                return lambda x, p: x
            if n in CONSTS:
                c = CONSTS[n]
                return lambda x, p: c
            raise FormulaError(f"unknown name '{n}' (use {var} for the object, {var}.{n} for a property)")
        if t == "attr":
            return prop_of(ch[0], str(ch[1]), [])
        if t == "attrcall":
            return prop_of(ch[0], str(ch[1]), [a for a in ch[2:] if a is not None])
        if t == "call":
            fname = str(ch[0])
            nodes = [a for a in ch[1:] if a is not None]
            if sequence is not None and fname == sequence[0]:
                if len(nodes) != 1:
                    raise FormulaError(f"{fname}(…) takes one index, such as {fname}({var} - 1)")
                get, idx = sequence[1], ev(nodes[0])
                calls.append(fname)
                return lambda x, p: get(_num(idx(x, p)))
            if fname in FUNCS and not is_prop_call(fname, nodes):
                f = FUNCS[fname]
                lo, hi = ARITY.get(fname, (0, 99))
                if not lo <= len(nodes) <= hi:
                    raise FormulaError(f"{fname}() takes {lo if lo == hi else f'{lo} or {hi}'} argument{'' if hi == 1 else 's'}")
                args = [ev(a) for a in nodes]
                return lambda x, p, f=f, args=args: f(*(a(x, p) for a in args))
            try:
                internal = resolve_name(fname)
            except FormulaError:
                raise FormulaError(f"unknown function '{fname}' (functions: {', '.join(sorted(FUNCS))}, or any property name)") from None
            if not nodes or (len(nodes) > 1 and not registry.props[cls][internal].params):
                raise FormulaError(f"{fname}() takes one argument")
            kw = const_params(fname, internal, nodes[1:]) if len(nodes) > 1 else {}
            calls.append(fname)
            a0 = ev(nodes[0])
            return lambda x, p: _other(registry, cls, a0(x, p), internal, kw)
        if t == "listlit":
            items = [ev(a) for a in ch if a is not None]
            return lambda x, p: [i(x, p) for i in items]
        if t == "ifelse":
            c, a, b = (ev(k) for k in ch)
            return lambda x, p: a(x, p) if c(x, p) else b(x, p)
        if t in ("or_", "and_"):
            a, b = ev(ch[0]), ev(ch[1])
            return (lambda x, p: bool(a(x, p)) or bool(b(x, p))) if t == "or_" else (lambda x, p: bool(a(x, p)) and bool(b(x, p)))
        if t == "not_":
            a = ev(ch[0])
            return lambda x, p: not a(x, p)
        if t == "compare":
            first = ev(ch[0])
            pairs = [(str(ch[i]), ev(ch[i + 1])) for i in range(1, len(ch), 2)]

            def cmpf(x, p):
                left = first(x, p)
                for op, rn in pairs:
                    right = rn(x, p)
                    if not _cmp(op, left, right):
                        return False
                    left = right
                return True

            return cmpf
        if t == "neg":
            a = ev(ch[0])
            return lambda x, p: -_num(a(x, p))
        if t == "fact":
            a = ev(ch[0])
            return lambda x, p: _fact(a(x, p))
        binops = {
            "add": lambda a, b: _norm(_num(a) + _num(b)),
            "sub": lambda a, b: _norm(_num(a) - _num(b)),
            "mul": lambda a, b: _norm(_num(a) * _num(b)),
            "div": _div,
            "floordiv": _floordiv,
            "mod": _mod,
            "pow": _pow,
        }
        if t in binops:
            op = binops[t]
            a, b = ev(ch[0]), ev(ch[1])
            return lambda x, p, op=op, a=a, b=b: op(a(x, p), b(x, p))
        raise FormulaError(f"unsupported syntax: {t}")

    fn = ev(tree)

    def run(x, p):
        try:
            v = fn(x, p)
        except Undefined as e:
            raise GuardError(str(e)) from None
        except ZeroDivisionError:
            raise GuardError("division by zero") from None
        except (OverflowError, ValueError) as e:
            raise GuardError(str(e)) from None
        return v

    return Compiled(run, sorted(set(deps)), sorted(set(calls)))


def _other(registry, cls, value, internal, kw=None):
    """Evaluate property `internal` on another number (e.g. is_prime(x + 2))."""
    value = _num(value)
    if not isinstance(value, int):
        raise Undefined("property functions need an integer argument")
    v = Resolver(registry, cls, value).get(internal, **(kw or {}))
    if is_error(v):
        raise Undefined(v["$error"])
    return v


# ---------------------------------------------------------------- python cells (worker only)
PY_PROP_RE = re.compile(r"""p\.get\(\s*["']([a-z_][a-z0-9_]*)["']\s*\)|\bp\.([a-z_][a-z0-9_]*)\b""")


def python_deps(source: str) -> list[str]:
    """Best-effort list of properties a Python cell reads (p.name / p.get("name"))."""
    out = set()
    for a, b in PY_PROP_RE.findall(source):
        n = a or b
        if n != "get":
            out.add(n)
    return sorted(out)


def compile_python(source: str, resolve_name):
    """Compile a Python cell into fn(x, resolver). Runs user code: only call inside workers."""
    import fractions
    import itertools

    import sympy

    names = {d: resolve_name(d) for d in python_deps(source)}

    class P:
        def __init__(self, r):
            self._r = r

        def get(self, name):
            v = self._r.get(names.get(name, name))
            if is_error(v):
                raise GuardError(f"{name} is undefined")
            return v

        def __getattr__(self, name):
            if name.startswith("_"):
                raise AttributeError(name)
            return self.get(name)

    env = {"math": math, "gmpy2": gmpy2, "sympy": sympy, "fractions": fractions, "itertools": itertools}
    src = source.strip()
    if "return" in src or "\n" in src:
        body = "def __cell(x, p):\n" + "\n".join("    " + line for line in src.splitlines())
        code = compile(body, "<python cell>", "exec")
        exec(code, env)
        cell = env["__cell"]
    else:
        code = compile(src, "<python cell>", "eval")
        cell = lambda x, p: eval(code, env, {"x": x, "p": p})  # noqa: E731

    def run(x, r):
        return cell(x, P(r))

    return run, list(names)


def infer_type(values: list) -> str:
    vals = [v for v in values if not (is_error(v) or v is None)]
    if not vals:
        return "int"
    if all(isinstance(v, bool) for v in vals):
        return "bool"
    if all(isinstance(v, int) and not isinstance(v, bool) for v in vals):
        return "int"
    if all(isinstance(v, (int, Fraction)) and not isinstance(v, bool) for v in vals):
        return "rational"
    if all(isinstance(v, (int, float, Fraction)) and not isinstance(v, bool) for v in vals):
        return "float"
    if all(isinstance(v, list) for v in vals):
        return "int_list"
    return "enum"


def valid_name(name: str) -> bool:
    return bool(NAME_RE.match(name))


# ---------------------------------------------------------------- registration
def register(registry, d: dict, in_worker: bool):
    """Register a user-defined property from its definition dict:

    {name (internal), cls, display, label, kind: formula|python, source, scope, result_type,
     deps_map: {user name -> internal name}}
    Python cells are only compiled inside workers; the API process gets a placeholder.
    """
    from numlab.core.registry import PropDef

    cls, dm = d["cls"], d.get("deps_map") or {}
    cur = registry.props[cls].get(d["name"])
    if cur is not None and cur.kind == "builtin":
        raise FormulaError(f"'{d['name']}' is a built-in property")

    def resolve(u: str) -> str:
        if u in dm:
            return dm[u]
        if u in registry.props[cls]:
            return u
        raise FormulaError(f"unknown property '{u}'")

    if d["kind"] == "formula":
        c = compile_formula(d["source"], cls, registry, resolve)
        fn, deps = c.fn, [resolve(u) for u in c.deps + c.calls]
        cost = "cheap"
    elif d["kind"] == "python":
        deps = [resolve(u) for u in python_deps(d["source"])]
        if in_worker:
            fn, _ = compile_python(d["source"], resolve)
        else:
            def fn(x, p):  # never called: python cells only run in workers
                raise GuardError("python cells are evaluated in worker processes")
        cost = "moderate"
    else:
        raise FormulaError(f"unknown kind {d['kind']!r}")
    registry.add_prop(
        PropDef(
            name=d["name"],
            cls=cls,
            func=fn,
            label=d.get("label") or d["display"],
            result_type=d.get("result_type") or "int",
            cost=cost,
            deps=tuple(sorted(set(deps))),
            group="Tab formulas" if d["scope"].startswith("tab:") else "Formulas",
            description=d["source"],
            kind=d["kind"],
            scope=d["scope"],
            source=d["source"],
            display=d["display"],
        )
    )


def ensure_registered(registry, defs: list[dict]):
    """Worker side: (re)register user-defined properties a job needs, if they changed."""
    changed = False
    for d in defs:
        cur = registry.props.get(d["cls"], {}).get(d["name"])
        if cur is not None and cur.kind == d["kind"] and cur.source == d["source"] and cur.scope == d["scope"]:
            continue
        register(registry, d, in_worker=True)
        changed = True
    if changed:
        registry.finalize()
