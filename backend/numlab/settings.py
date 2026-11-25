"""Runtime settings. Defaults live here; overrides are persisted in the store's settings table."""

from __future__ import annotations

import os
from dataclasses import asdict, dataclass, fields
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATA_DIR = Path(os.environ.get("NUMLAB_DATA", ROOT / "data"))


@dataclass
class Settings:
    # Kill a job whose worker has not reported progress for this many seconds.
    inactivity_timeout: float = 30.0
    # Optional hard wall-clock cap per job (0 = none).
    max_runtime: float = 0.0
    # Kill a worker whose resident memory exceeds this (MB, 0 = none).
    max_worker_memory_mb: int = 4096
    interactive_workers: int = 3
    batch_workers: int = max(2, min(8, (os.cpu_count() or 4) - 2))
    # Refuse to build integers larger than this many bits from user input without force.
    max_input_bits: int = 100_000_000
    # Objects per compute job chunk.
    interactive_chunk: int = 32
    batch_chunk: int = 256

    # Settings that need a restart to take effect.
    RESTART_REQUIRED = ("interactive_workers", "batch_workers")

    def to_dict(self) -> dict:
        return asdict(self)

    def update(self, data: dict) -> None:
        names = {f.name: f.type for f in fields(self)}
        for k, v in data.items():
            if k in names:
                cur = getattr(self, k)
                setattr(self, k, type(cur)(v))
