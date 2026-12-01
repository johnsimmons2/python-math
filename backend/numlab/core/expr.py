"""Safe parser/evaluator for numeric input such as ``2, 3, 1e100, 2^127-1, 100!, fib(300)``.

Scientific notation is exact: ``1e100`` is the integer 10**100, never a float. Expensive
operations are size-checked *before* they run, so ``10^10^10`` is refused instead of hanging.
Phase 2 extends this grammar into the formula language.
"""

from __future__ import annotations

import math
from fractions import Fraction

import gmpy2
from lark import Lark, Token, Transformer, v_args
from lark.exceptions import LarkError, VisitError

GRAMMAR = r"""
?start: list
list: [expr (_sep expr)*] _sep?
_sep: "," | ";"

?expr: expr "+" term   -> add
     | expr "-" term   -> sub
     | term
?term: term "*" unary   -> mul
     | term "/" unary   -> div
     | term "mod" unary -> mod
     | term "%" unary   -> mod
     | unary
?unary: "-" unary -> neg
      | "+" unary
      | power
?power: postfix ("^" | "**") unary -> pow
      | postfix
?postfix: postfix "!" -> fact
        | atom
?atom: NUMBER
     | NAME "(" [expr ("," expr)*] ")" -> call
     | "(" expr ")"

NUMBER: /\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/ | /\.\d+([eE][+-]?\d+)?/
NAME: /[a-zA-Z_][a-zA-Z0-9_]*/
%ignore /\s+/
"""

_parser = Lark(GRAMMAR, parser="lalr")


class ExprError(ValueError):
    pass


class SizeError(ExprError):
    """The value would be unreasonably large; caller may retry with force=True."""


def _int(v: Fraction | int, what: str = "value") -> int:
    if isinstance(v, Fraction):
        if v.denominator != 1:
            raise ExprError(f"{what} must be an integer (got {v})")
        return v.numerator
    return v


def _bits_to_digits(bits: float) -> str:
    d = bits * math.log10(2)
    return f"{d:,.0f}" if d < 1e15 else f"{d:.3g}"


class _Eval(Transformer):
    def __init__(self, max_bits: int, force: bool):
        super().__init__()
        self.max_bits = max_bits
        self.force = force

    def _guard(self, bits: float, desc: str):
        if not self.force and bits > self.max_bits:
            raise SizeError(f"{desc} would have about {_bits_to_digits(bits)} digits; confirm to compute it anyway")

    def NUMBER(self, tok: Token):
        return Fraction(str(tok).replace("_", ""))

    def list(self, items):
        return [x for x in items if x is not None]

    def add(self, a):
        return a[0] + a[1]

    def sub(self, a):
        return a[0] - a[1]

    def mul(self, a):
        return a[0] * a[1]

    def div(self, a):
        if a[1] == 0:
            raise ExprError("division by zero")
        return Fraction(a[0]) / a[1]

    def mod(self, a):
        x, m = _int(a[0]), _int(a[1], "modulus")
        if m == 0:
            raise ExprError("mod by zero")
        return x % m

    def neg(self, a):
        return -a[0]

    def pow(self, a):
        base, exp = a
        e = _int(exp, "exponent")
        if isinstance(base, Fraction) and base.denominator == 1:
            base = base.numerator
        if abs(base) not in (0, 1):
            f = Fraction(base)
            lb = math.log2(abs(f.numerator)) + math.log2(f.denominator)
            self._guard(abs(e) * lb, f"{base}^{e}")
        if e < 0:
            return Fraction(1) / (Fraction(base) ** -e)
        return Fraction(base) ** e if isinstance(base, Fraction) else base**e

    def fact(self, a):
        n = _int(a[0], "factorial argument")
        if n < 0:
            raise ExprError("factorial of a negative number")
        if n > 20:
            self._guard(math.lgamma(n + 1) / math.log(2), f"{n}!")
        return int(gmpy2.fac(n))

    def call(self, a):
        name = str(a[0])
        args = [x for x in a[1:] if x is not None]
        fn = FUNCTIONS.get(name)
        if fn is None:
            raise ExprError(f"unknown function '{name}' (known: {', '.join(sorted(FUNCTIONS))})")
        arity, impl = fn
        if arity is not None and len(args) != arity:
            raise ExprError(f"{name}() takes {arity} argument(s)")
        return impl(self, *[_int(x, f"argument of {name}") for x in args])


def _fib(ev: _Eval, n):
    ev._guard(abs(n) * 0.6943, f"fib({n})")
    return int(gmpy2.fib(n)) if n >= 0 else (-1) ** (n + 1) * int(gmpy2.fib(-n))


def _lucas(ev: _Eval, n):
    ev._guard(abs(n) * 0.6943, f"lucas({n})")
    return int(gmpy2.lucas(n))


def _binom(ev: _Eval, n, k):
    if 0 <= k <= n and n > 64:
        k2 = min(k, n - k)
        bits = (math.lgamma(n + 1) - math.lgamma(k2 + 1) - math.lgamma(n - k2 + 1)) / math.log(2)
        ev._guard(bits, f"binomial({n}, {k})")
    return int(gmpy2.comb(n, k))


def _catalan(ev: _Eval, n):
    ev._guard(2 * n, f"catalan({n})")
    return int(gmpy2.comb(2 * n, n)) // (n + 1)


def _prime(ev: _Eval, n):
    if n < 1:
        raise ExprError("prime(n) needs n >= 1")
    if n > 10**8:
        raise ExprError("prime(n) is limited to n <= 10^8 for now")
    import sympy

    return int(sympy.prime(n))


def _mersenne(ev: _Eval, p):
    ev._guard(p, f"2^{p}-1")
    return (1 << p) - 1


FUNCTIONS = {
    "fib": (1, _fib),
    "lucas": (1, _lucas),
    "fac": (1, lambda ev, n: ev.fact([n])),
    "binomial": (2, _binom),
    "comb": (2, _binom),
    "catalan": (1, _catalan),
    "prime": (1, _prime),
    "mersenne": (1, _mersenne),
    "nextprime": (1, lambda ev, n: int(gmpy2.next_prime(n))),
    "gcd": (None, lambda ev, *a: math.gcd(*a)),
    "lcm": (None, lambda ev, *a: math.lcm(*a)),
    "isqrt": (1, lambda ev, n: math.isqrt(n)),
    "abs": (1, lambda ev, n: abs(n)),
}


def parse_values(text: str, *, max_bits: int = 100_000_000, force: bool = False) -> list[int]:
    """Parse a comma/semicolon/newline separated list of integer expressions."""
    text = text.replace("\n", ",").replace("×", "*").replace("·", "*")
    try:
        tree = _parser.parse(text)
        vals = _Eval(max_bits, force).transform(tree)
    except VisitError as e:  # unwrap errors raised inside the transformer
        raise e.orig_exc if isinstance(e.orig_exc, ExprError) else ExprError(str(e.orig_exc)) from None
    except LarkError as e:
        raise ExprError(f"could not parse input: {str(e).splitlines()[0]}") from None
    if not isinstance(vals, list):
        vals = [vals]
    return [_int(v, "each value") for v in vals]


def parse_int(text: str, **kw) -> int:
    vals = parse_values(text, **kw)
    if len(vals) != 1:
        raise ExprError("expected a single value")
    return vals[0]


class _EvalSmall(_Eval):
    """For short parameter values, which are evaluated in the API process: everything stays fast."""

    def NUMBER(self, tok: Token):
        exp = str(tok).replace("_", "").lower().partition("e")[2]
        if exp and abs(int(exp[:12])) * 3.33 > self.max_bits:
            raise ExprError(f"{tok} is too large here")
        return super().NUMBER(tok)

    def call(self, a):
        name, args = str(a[0]), [x for x in a[1:] if x is not None]
        cap = {"prime": 10**5, "nextprime": 10**60}.get(name)
        if cap and args and abs(args[0]) > cap:
            raise ExprError(f"the argument of {name}() is too large here")
        return super().call(a)


def eval_exact(text: str, *, max_bits: int = 50_000) -> Fraction | int:
    """Evaluate one numeric expression exactly, keeping fractions (``1/3``, ``0.5`` -> 1/2)."""
    if len(text) > 2_000:
        raise ExprError("this expression is too long")
    text = text.replace("×", "*").replace("·", "*").replace("−", "-")
    if not text.strip():
        raise ExprError("expected a number")
    try:
        tree = _parser.parse(text)
        vals = _EvalSmall(max_bits, False).transform(tree)
    except SizeError:
        raise ExprError("this value is too large here") from None
    except VisitError as e:
        if isinstance(e.orig_exc, SizeError):
            raise ExprError("this value is too large here") from None
        raise e.orig_exc if isinstance(e.orig_exc, ExprError) else ExprError(str(e.orig_exc)) from None
    except LarkError as e:
        raise ExprError(f"could not parse {text.strip()[:40]!r}: {str(e).splitlines()[0]}") from None
    if isinstance(vals, list):
        if len(vals) != 1:
            raise ExprError(f"expected a single number, got {text.strip()[:40]!r}")
        vals = vals[0]
    v = Fraction(vals)
    return v.numerator if v.denominator == 1 else v
