"""Encoding of (arbitrarily large) numbers for storage keys, persisted values and the JSON wire format."""

from __future__ import annotations

import hashlib
import math
from fractions import Fraction

import gmpy2
import msgpack

# Integers with at most this many decimal digits travel inline and use their decimal string as id.
INLINE_DIGITS = 2000
JS_SAFE = 2**53

# --------------------------------------------------------------------------- order-preserving keys
_NEG, _POS = b"\x01", b"\x02"
_LEN_MAX = 0xFFFFFFFF


def int_key(n: int) -> bytes:
    """Order-preserving byte encoding: bytewise comparison of keys == numeric comparison of ints."""
    if n >= 0:
        mag = n.to_bytes((n.bit_length() + 7) // 8, "big")
        return _POS + len(mag).to_bytes(4, "big") + mag
    m = -n
    length = (m.bit_length() + 7) // 8
    inv = (m ^ ((1 << (8 * length)) - 1)).to_bytes(length, "big")
    return _NEG + (_LEN_MAX - length).to_bytes(4, "big") + inv


def key_int(key: bytes) -> int:
    tag, length, body = key[:1], int.from_bytes(key[1:5], "big"), key[5:]
    if tag == _POS:
        return int.from_bytes(body, "big")
    length = _LEN_MAX - length
    return -(int.from_bytes(body, "big") ^ ((1 << (8 * length)) - 1))


# --------------------------------------------------------------------------- ids
def decimal_digits(n: int) -> int:
    """Exact count of decimal digits of |n| (0 has 1 digit)."""
    n = abs(n)
    if n < 10:
        return 1
    est = int(gmpy2.num_digits(n, 10))  # exact or one too large
    return est - 1 if n < gmpy2.mpz(10) ** (est - 1) else est


def int_id(n: int) -> str:
    """Stable client-facing id of an integer: its decimal string, or a hash for huge values."""
    if n.bit_length() <= INLINE_DIGITS * 3.3219:
        s = gmpy2.digits(n)
        if len(s.lstrip("-")) <= INLINE_DIGITS:
            return s
    return "h:" + hashlib.sha1(int_key(n)).hexdigest()


def is_hash_id(obj_id: str) -> bool:
    return obj_id.startswith("h:")


# --------------------------------------------------------------------------- wire (JSON) format
def big_summary(n: int) -> dict:
    s = gmpy2.digits(n)
    neg = s.startswith("-")
    d = s.lstrip("-")
    return {
        "id": int_id(n),
        "neg": neg,
        "digits": len(d),
        "head": d[:40],
        "tail": d[-20:],
        "bits": n.bit_length(),
    }


def frac_approx(q: Fraction):
    """Decimal approximation of a fraction: a float, or a scientific string when out of range."""
    try:
        f = q.numerator / q.denominator  # correctly rounded true division of ints
        if math.isfinite(f) and (f != 0 or q == 0):
            return f
    except OverflowError:
        pass
    # |q| beyond float range (or below it): mantissa and exponent from logs of the parts
    num, den = abs(q.numerator), q.denominator
    lg = _log10_int(num) - _log10_int(den)
    e = math.floor(lg)
    m = 10 ** (lg - e)
    if m >= 9.9999995:
        m, e = 1.0, e + 1
    return f"{'-' if q < 0 else ''}{m:.6f}e{e}"


def _log10_int(n: int) -> float:
    b = n.bit_length()
    if b <= 1000:
        return math.log10(n)
    shift = b - 60
    return math.log10(n >> shift) + shift * math.log10(2)


def to_wire(v):
    """Convert a Python value to JSON-safe data. Big ints are tagged so JS never loses precision.

    Fractions travel as ``{"$frac": {"n": …, "d": …, "approx": float | "d.dddddde±x"}}`` (an
    integer-valued fraction is a plain integer), so the client never divides big numbers."""
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, Fraction):
        if v.denominator == 1:
            return to_wire(v.numerator)
        return {"$frac": {"n": to_wire(v.numerator), "d": to_wire(v.denominator), "approx": frac_approx(v)}}
    if isinstance(v, int) or type(v).__name__ in ("mpz", "fmpz"):
        n = int(v)
        if -JS_SAFE < n < JS_SAFE:
            return n
        if n.bit_length() <= INLINE_DIGITS * 3.3219 and decimal_digits(n) <= INLINE_DIGITS:
            return {"$int": gmpy2.digits(n)}
        return {"$big": big_summary(n)}
    if isinstance(v, float):
        if math.isfinite(v):
            return v
        return {"$float": "nan" if math.isnan(v) else ("inf" if v > 0 else "-inf")}
    if isinstance(v, (list, tuple)):
        return [to_wire(x) for x in v]
    if isinstance(v, dict):
        return {str(k): to_wire(x) for k, x in v.items()}
    return str(v)


def from_wire(w):
    """Inverse of to_wire for client-supplied values (big summaries cannot be inverted)."""
    if isinstance(w, list):
        return [from_wire(x) for x in w]
    if isinstance(w, dict):
        if "$int" in w:
            return int(w["$int"])
        if "$float" in w:
            return float(w["$float"])
        if "$frac" in w:
            f = w["$frac"]
            try:
                return Fraction(from_wire(f["n"]), from_wire(f["d"]))
            except (TypeError, KeyError, ZeroDivisionError):
                raise ValueError("bad fraction value") from None
        if "$big" in w:
            raise ValueError("a summarized huge integer cannot be used as a value here")
        return {k: from_wire(v) for k, v in w.items()}
    return w


# --------------------------------------------------------------------------- persisted values (msgpack)
_EXT_BIGINT = 1
_EXT_FRACTION = 2
_I64_MIN, _U64_MAX = -(2**63), 2**64 - 1


def _prep(v):
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, int) or type(v).__name__ in ("mpz", "fmpz"):
        n = int(v)
        if _I64_MIN <= n <= _U64_MAX:
            return n
        return msgpack.ExtType(_EXT_BIGINT, n.to_bytes((n.bit_length() + 8) // 8, "big", signed=True))
    if isinstance(v, Fraction):
        # numerator and denominator as signed big-endian bytes, numerator length-prefixed
        n, d = v.numerator, v.denominator
        nb = n.to_bytes((n.bit_length() + 8) // 8, "big", signed=True)
        db = d.to_bytes((d.bit_length() + 8) // 8, "big", signed=True)
        return msgpack.ExtType(_EXT_FRACTION, len(nb).to_bytes(4, "big") + nb + db)
    if isinstance(v, (list, tuple)):
        return [_prep(x) for x in v]
    if isinstance(v, dict):
        return {k: _prep(x) for k, x in v.items()}
    return v


def _ext_hook(code, data):
    if code == _EXT_BIGINT:
        return int.from_bytes(data, "big", signed=True)
    if code == _EXT_FRACTION:
        ln = int.from_bytes(data[:4], "big")
        n = int.from_bytes(data[4 : 4 + ln], "big", signed=True)
        d = int.from_bytes(data[4 + ln :], "big", signed=True)
        return Fraction(n, d)
    return msgpack.ExtType(code, data)


def pack(v) -> bytes:
    return msgpack.packb(_prep(v), use_bin_type=True)


def unpack(b: bytes):
    return msgpack.unpackb(b, ext_hook=_ext_hook, raw=False, strict_map_key=False)
