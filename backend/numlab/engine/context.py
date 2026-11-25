"""Job context available to code running inside a worker process.

Compute code reports liveness with ``tick()``. The supervisor kills a worker whose job has not
ticked for ``inactivity_timeout`` seconds. ``tick`` is cheap (a shared-memory write), and
pipe messages are throttled, so calling it inside tight loops is fine.
"""

from __future__ import annotations

import time

_current: "JobContext | None" = None
_PROGRESS_INTERVAL = 0.2
_EMIT_INTERVAL = 0.1


class Cancelled(Exception):
    pass


class JobContext:
    def __init__(self, conn, job_id: str, shared):
        self._conn = conn
        self.job_id = job_id
        # shared: multiprocessing Array('d', 4) = [last_tick_monotonic, done, total, marker]
        self._shared = shared
        self._last_progress = 0.0
        self._last_emit = time.monotonic()
        self._buf: list = []

    def tick(self, done: float | None = None, total: float | None = None, message: str | None = None):
        now = time.monotonic()
        s = self._shared
        s[0] = now
        if done is not None:
            s[1] = done
        if total is not None:
            s[2] = total
        if message is not None or now - self._last_progress >= _PROGRESS_INTERVAL:
            self._last_progress = now
            self._conn.send(("progress", self.job_id, s[1], s[2], message))

    @property
    def marker(self) -> float:
        return self._shared[3]

    def mark(self, value: float):
        """Record what is being computed (e.g. a property index); reported if the job is killed."""
        self._shared[3] = value

    def emit(self, item):
        """Stream a partial result to the API process (buffered, flushed every ~100 ms)."""
        self._buf.append(item)
        if time.monotonic() - self._last_emit >= _EMIT_INTERVAL:
            self.flush()

    def flush(self):
        if self._buf:
            self._conn.send(("emit", self.job_id, self._buf))
            self._buf = []
        self._last_emit = time.monotonic()


def current() -> JobContext | None:
    return _current


def set_current(ctx: JobContext | None):
    global _current
    _current = ctx


def tick(done=None, total=None, message=None):
    """Report progress from anywhere; no-op outside a worker."""
    if _current is not None:
        _current.tick(done, total, message)


class Ticker:
    """Rate-limited ticking for very hot loops: ``t = Ticker(); for ...: t()``."""

    __slots__ = ("n", "every")

    def __init__(self, every: int = 4096):
        self.n = 0
        self.every = every

    def __call__(self):
        self.n += 1
        if self.n % self.every == 0 and _current is not None:
            _current.tick()
