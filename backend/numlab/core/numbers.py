"""Encoding of (arbitrarily large) numbers for storage keys, persisted values and the JSON wire format."""

from __future__ import annotations

import hashlib
import math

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


def to_wire(v):
    """Convert a Python value to JSON-safe data. Big ints are tagged so JS never loses precision."""
    if v is None or isinstance(v, (bool, str)):
        return v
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
        if "$big" in w:
            raise ValueError("a summarized huge integer cannot be used as a value here")
        return {k: from_wire(v) for k, v in w.items()}
    return w


# --------------------------------------------------------------------------- persisted values (msgpack)
_EXT_BIGINT = 1
_I64_MIN, _U64_MAX = -(2**63), 2**64 - 1


def _prep(v):
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, int) or type(v).__name__ in ("mpz", "fmpz"):
        n = int(v)
        if _I64_MIN <= n <= _U64_MAX:
            return n
        return msgpack.ExtType(_EXT_BIGINT, n.to_bytes((n.bit_length() + 8) // 8, "big", signed=True))
    if isinstance(v, (list, tuple)):
        return [_prep(x) for x in v]
    if isinstance(v, dict):
        return {k: _prep(x) for k, x in v.items()}
    return v


def _ext_hook(code, data):
    if code == _EXT_BIGINT:
        return int.from_bytes(data, "big", signed=True)
    return msgpack.ExtType(code, data)


def pack(v) -> bytes:
    return msgpack.packb(_prep(v), use_bin_type=True)


def unpack(b: bytes):
    return msgpack.unpackb(b, ext_hook=_ext_hook, raw=False, strict_map_key=False)
