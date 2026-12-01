"""App-wide settings registry (the Options tab).

Modules declare tunable limits next to the code that uses them::

    DIVISOR_CAP = setting("guards.divisor_list_cap", "int", 100_000, min=1, max=10**9,
                          label="Divisor list cap", description="…")
    ...
    if count > DIVISOR_CAP.value: raise LimitError(...)

``setting(key)`` with only a key returns a reference to an already declared (or later
declared) setting, which is how a ``Param`` default reads an option: ``default=setting("…")``.

The section comes from the key's prefix (``engine.``, ``limits.``, ``guards.``, ``params.``,
``display.``). Current values live in this module: the API process loads them from the store
and updates them on ``PUT /api/settings``; worker processes receive a snapshot with every job,
so guards inside property code always see the values the API had when the job was submitted.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

SECTIONS = {
    "engine": "Engine",
    "limits": "Iteration limits",
    "guards": "Size guards",
    "params": "Parameters",
    "display": "Display",
}
TYPES = ("int", "float", "bool", "enum", "str")


class SettingError(ValueError):
    pass


@dataclass
class SettingDef:
    key: str
    type: str
    default: Any
    min: Any = None
    max: Any = None
    choices: tuple | None = None
    label: str = ""
    description: str = ""
    restart: bool = False
    unit: str = ""

    @property
    def section(self) -> str:
        return self.key.split(".", 1)[0]

    def schema(self) -> dict:
        return {
            "key": self.key,
            "type": self.type,
            "default": self.default,
            "min": self.min,
            "max": self.max,
            "choices": list(self.choices) if self.choices else None,
            "label": self.label or self.key,
            "description": self.description,
            "restart": self.restart,
            "unit": self.unit,
        }

    def coerce(self, v):
        """Validate and convert a client-supplied value; raises SettingError with a readable message."""
        name = self.label or self.key
        t = self.type
        try:
            if t == "int":
                if isinstance(v, bool) or (isinstance(v, float) and not v.is_integer()):
                    raise ValueError
                v = int(str(v).replace("_", "").replace(",", "")) if isinstance(v, str) else int(v)
            elif t == "float":
                if isinstance(v, bool):
                    raise ValueError
                v = float(v)
                if v != v or v in (float("inf"), float("-inf")):
                    raise ValueError
            elif t == "bool":
                if not isinstance(v, bool):
                    raise ValueError
            elif t in ("enum", "str"):
                v = str(v)
        except (TypeError, ValueError):
            raise SettingError(f"{name} must be {'an integer' if t == 'int' else 'a number' if t == 'float' else 'true or false' if t == 'bool' else 'text'}") from None
        if t == "enum" and v not in (self.choices or ()):
            raise SettingError(f"{name} must be one of {', '.join(map(str, self.choices or ()))}")
        if self.min is not None and v < self.min:
            raise SettingError(f"{name} must be at least {self.min:,}")
        if self.max is not None and v > self.max:
            raise SettingError(f"{name} must be at most {self.max:,}")
        return v


class SettingRef:
    """A handle on a setting; ``.value`` is its current value (in this process)."""

    __slots__ = ("key",)

    def __init__(self, key: str):
        self.key = key

    @property
    def value(self):
        return get(self.key)

    @property
    def definition(self) -> SettingDef:
        return DEFS[self.key]

    def __repr__(self):
        return f"setting({self.key!r})"

    def __eq__(self, other):
        return isinstance(other, SettingRef) and other.key == self.key

    def __hash__(self):
        return hash(("setting", self.key))


DEFS: dict[str, SettingDef] = {}
_values: dict[str, Any] = {}


def setting(
    key: str,
    type: str | None = None,
    default: Any = None,
    *,
    min: Any = None,
    max: Any = None,
    choices: tuple | list | None = None,
    label: str = "",
    description: str = "",
    restart: bool = False,
    unit: str = "",
) -> SettingRef:
    """Declare a setting (when ``type`` is given) and/or return a reference to it."""
    if type is not None:
        if type not in TYPES:
            raise ValueError(f"unknown setting type {type!r}")
        if key.split(".", 1)[0] not in SECTIONS:
            raise ValueError(f"setting key {key!r} must start with one of {', '.join(SECTIONS)}")
        d = SettingDef(key, type, default, min, max, tuple(choices) if choices else None, label, description, restart, unit)
        d.coerce(default)  # a bad default is a programming error
        DEFS[key] = d
    return SettingRef(key)


def get(key: str):
    if key in _values:
        return _values[key]
    try:
        return DEFS[key].default
    except KeyError:
        raise KeyError(f"unknown setting {key!r}") from None


def values() -> dict:
    """Current value of every declared setting."""
    return {k: _values.get(k, d.default) for k, d in DEFS.items()}


def validate(data: dict) -> dict:
    """Validate a {key: value} update without applying it. Unknown keys are an error."""
    out = {}
    for k, v in data.items():
        d = DEFS.get(k)
        if d is None:
            raise SettingError(f"unknown setting {k!r}")
        out[k] = d.coerce(v)
    return out


def apply(data: dict, *, strict: bool = True) -> dict:
    """Set values. With strict=False (loading persisted values), unknown or invalid ones are skipped."""
    if strict:
        clean = validate(data)
    else:
        clean = {}
        for k, v in data.items():
            try:
                clean.update(validate({k: v}))
            except SettingError:
                pass
    _values.update(clean)
    return clean


def reset(keys: list[str] | None = None):
    for k in list(_values) if keys is None else keys:
        _values.pop(k, None)


def load_snapshot(snapshot: dict | None):
    """Worker side: replace the current values with the API process's snapshot."""
    if snapshot is None:
        return
    _values.clear()
    _values.update(snapshot)


def schema() -> list[dict]:
    """Settings grouped by section, in declaration order, with their current values."""
    cur = values()
    out = []
    for sec, label in SECTIONS.items():
        items = [dict(d.schema(), value=cur[d.key]) for d in DEFS.values() if d.section == sec]
        if items:
            out.append({"name": sec, "label": label, "settings": items})
    return out
