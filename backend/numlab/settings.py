"""Engine settings, declared in the app-wide settings registry (``numlab.core.settings``).

``Settings`` is a thin attribute view over that registry (``settings.inactivity_timeout``),
kept so the supervisor and services read live values without knowing about the registry.
Overrides are persisted in the store's settings table.
"""

from __future__ import annotations

import os
from pathlib import Path

from numlab.core import settings as reg
from numlab.core.settings import setting

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATA_DIR = Path(os.environ.get("NUMLAB_DATA", ROOT / "data"))

# ------------------------------------------------------------------ engine
setting("engine.inactivity_timeout", "float", 30.0, min=1.0, max=86_400.0, unit="s", label="Inactivity timeout",
        description="Stop a job whose worker has not reported progress for this many seconds. The worker is "
                    "restarted and only the object and property that hung are marked as timed out.")
setting("engine.max_runtime", "float", 0.0, min=0.0, max=10**7, unit="s", label="Max runtime per job",
        description="Hard wall-clock cap per job, even if it keeps reporting progress (0 = none).")
setting("engine.max_worker_memory_mb", "int", 4096, min=0, max=10**7, unit="MB", label="Worker memory cap",
        description="Restart a worker whose resident memory exceeds this (0 = no cap).")
setting("engine.interactive_workers", "int", 3, min=1, max=64, restart=True, label="Interactive workers",
        description="Worker processes for on-screen values (inspector, tiles).")
setting("engine.batch_workers", "int", max(2, min(8, (os.cpu_count() or 4) - 2)), min=1, max=256, restart=True,
        label="Batch workers", description="Worker processes for scans, statistics, sieving and other long jobs.")
setting("engine.interactive_chunk", "int", 32, min=1, max=100_000, label="Interactive chunk size",
        description="Objects per interactive compute job.")
setting("engine.batch_chunk", "int", 256, min=1, max=1_000_000, label="Batch chunk size",
        description="Objects per batch compute job.")

# ------------------------------------------------------------------ size guards / parameters / display
setting("guards.max_input_bits", "int", 100_000_000, min=64, max=10**10, unit="bits", label="Max input size",
        description="Typed or pasted values larger than this many bits ask for confirmation before they are built.")
setting("display.fraction_default", "enum", "decimal", choices=("decimal", "fraction"), label="Default fraction form",
        description="How exact rational values are first shown. Click a value to switch; the choice is remembered per property.")
setting("display.hover_delay", "float", 1.5, min=0.0, max=30.0, unit="s", label="Hover card delay",
        description="How long to hover over a property name before its documentation card opens.")
setting("display.graph_node_limit", "int", 150, min=10, max=20_000, label="Graph node limit (default)",
        description="Default number of nodes a new graph view shows.")

# attribute name -> registry key
_ATTRS = {
    "inactivity_timeout": "engine.inactivity_timeout",
    "max_runtime": "engine.max_runtime",
    "max_worker_memory_mb": "engine.max_worker_memory_mb",
    "interactive_workers": "engine.interactive_workers",
    "batch_workers": "engine.batch_workers",
    "interactive_chunk": "engine.interactive_chunk",
    "batch_chunk": "engine.batch_chunk",
    "max_input_bits": "guards.max_input_bits",
}


def _key(k: str) -> str | None:
    """Registry key for a registry key or a legacy (pre-Options) attribute name."""
    if k in reg.DEFS:
        return k
    return _ATTRS.get(k)


class Settings:
    """Attribute view of the registry. ``update`` accepts registry keys or legacy names."""

    RESTART_REQUIRED = tuple(k for k, v in _ATTRS.items() if reg.DEFS[v].restart)

    def __init__(self, **overrides):
        """Overrides apply to this view only (e.g. a supervisor in a test), not to the registry."""
        self._overrides = {k: reg.DEFS[k].coerce(v) for k, v in self.normalize(overrides).items()}

    def __getattr__(self, name: str):
        key = _ATTRS.get(name)
        if key is None or name.startswith("_"):
            raise AttributeError(name)
        if key in self._overrides:
            return self._overrides[key]
        return reg.get(key)

    def to_dict(self) -> dict:
        return reg.values()

    @staticmethod
    def aliases(key: str) -> list[str]:
        """Pre-Options names stored for a registry key."""
        return [a for a, k in _ATTRS.items() if k == key]

    def normalize(self, data: dict, *, strict: bool = True) -> dict:
        out = {}
        for k, v in data.items():
            key = _key(k)
            if key is None:
                if strict:
                    raise reg.SettingError(f"unknown setting {k!r}")
                continue
            out[key] = v
        return out

    def update(self, data: dict, *, strict: bool = False) -> dict:
        """Apply values; returns what was applied (keyed by registry key)."""
        return reg.apply(self.normalize(data, strict=strict), strict=strict)
