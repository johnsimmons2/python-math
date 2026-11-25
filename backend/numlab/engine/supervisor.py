"""Job supervisor: pools of worker *processes* with a heartbeat watchdog.

Why processes and a custom supervisor:
  * Python threads cannot be killed, and C calls (gmpy2/flint) ignore interrupts, so the only
    reliable way to stop runaway work is to terminate the process running it.
  * ``concurrent.futures.ProcessPoolExecutor`` cannot kill one task without breaking the pool.

Each worker has a slot thread in the API process that feeds it jobs from its pool's priority
queue, relays progress/partial results, and kills + respawns the worker if the job:
  * stops ticking for ``inactivity_timeout`` seconds,
  * exceeds ``max_runtime`` (if set),
  * exceeds the worker memory cap,
  * or is cancelled while running.
"""

from __future__ import annotations

import itertools
import multiprocessing as mp
import queue
import threading
import time
import uuid
from concurrent.futures import Future
from dataclasses import dataclass, field
from typing import Any, Callable

import psutil

from numlab.engine.worker import worker_main

_mp = mp.get_context("spawn")


class JobError(Exception):
    def __init__(self, message: str, kind: str = "error", detail: str = "", progress: float = 0, marker: float = -1):
        super().__init__(message)
        self.marker = marker  # job-defined marker (e.g. index of the property being computed)
        self.kind = kind  # error | timeout | killed | cancelled | crashed | memory
        self.detail = detail
        self.progress = progress  # last reported 'done' count when the job died


@dataclass
class Job:
    task: str
    args: dict
    pool: str = "interactive"
    priority: int = 10  # lower runs first
    label: str = ""
    owner: str | None = None  # e.g. tab id, for cancellation and UI grouping
    inactivity_timeout: float = 30.0
    max_runtime: float = 0.0
    on_emit: Callable[["Job", list], None] | None = None
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    state: str = "queued"
    done: float = 0
    total: float = 0
    message: str | None = None
    error: str | None = None
    error_kind: str | None = None
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    worker: str | None = None
    future: Future = field(default_factory=Future)
    cancel_requested: bool = False

    def info(self) -> dict:
        return {
            "id": self.id,
            "label": self.label or self.task,
            "task": self.task,
            "pool": self.pool,
            "owner": self.owner,
            "state": self.state,
            "done": self.done,
            "total": self.total,
            "message": self.message,
            "error": self.error,
            "error_kind": self.error_kind,
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
            "worker": self.worker,
        }


class _Slot(threading.Thread):
    def __init__(self, sup: "Supervisor", pool: str, index: int):
        super().__init__(name=f"slot-{pool}-{index}", daemon=True)
        self.sup = sup
        self.pool = pool
        self.wname = f"{pool}-{index}"
        self.proc: Any = None
        self.conn: Any = None
        self.shared: Any = None
        self.ready = threading.Event()
        self.busy_job: Job | None = None
        self.restarts = 0

    # ---------------------------------------------------------------- process management
    def spawn(self):
        self.ready.clear()
        parent, child = _mp.Pipe(duplex=True)
        self.shared = _mp.Array("d", 4, lock=False)
        self.proc = _mp.Process(
            target=worker_main,
            args=(child, self.shared, self.wname, str(self.sup.data_dir)),
            name=f"numlab-{self.wname}",
            daemon=True,
        )
        self.proc.start()
        child.close()
        self.conn = parent
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline and not self.sup.stopping:
            if self.conn.poll(0.25):
                try:
                    msg = self.conn.recv()
                except EOFError:
                    break
                if msg[0] == "ready":
                    self.ready.set()
                    return True
            elif not self.proc.is_alive():
                break
        return False

    def kill(self):
        try:
            if self.proc is not None and self.proc.is_alive():
                self.proc.kill()
                self.proc.join(5)
        finally:
            try:
                self.conn.close()
            except Exception:
                pass
            self.proc = None

    def respawn(self):
        self.kill()
        self.restarts += 1
        if not self.sup.stopping:
            self.spawn()

    # ---------------------------------------------------------------- main loop
    def run(self):
        if not self.spawn():
            # retry once; a failure here is usually an import error worth surfacing loudly
            if not self.spawn():
                print(f"[numlab] worker {self.wname} failed to start")
                return
        q = self.sup.queues[self.pool]
        while not self.sup.stopping:
            try:
                _, _, job = q.get(timeout=0.5)
            except queue.Empty:
                continue
            if job.cancel_requested or job.state != "queued":
                continue
            if self.proc is None or not self.proc.is_alive():
                self.respawn()
            self._run_job(job)

    def _run_job(self, job: Job):
        job.state = "running"
        job.started = time.time()
        job.worker = self.wname
        self.busy_job = job
        self.sup._notify(job)
        start = time.monotonic()
        self.shared[0] = start
        self.shared[1] = 0
        self.shared[2] = 0
        self.shared[3] = -1
        try:
            from numlab.core import settings as opts

            # the settings snapshot lets limits in property code follow the Options tab
            self.conn.send(("run", job.id, job.task, job.args, opts.values()))
        except Exception as e:
            self.sup._finish(job, error=JobError(f"could not send job to worker: {e}", "crashed"))
            self.busy_job = None
            self.respawn()
            return
        try:
            ps = psutil.Process(self.proc.pid)
        except Exception:
            ps = None
        last_mem_check = 0.0
        while True:
            if job.cancel_requested:
                self.sup._finish(job, error=JobError("cancelled", "cancelled", progress=job.done))
                self.respawn()
                break
            if self.conn.poll(0.1):
                try:
                    msg = self.conn.recv()
                except (EOFError, OSError):
                    self.sup._finish(job, error=self._crash(job))
                    self.respawn()
                    break
                kind = msg[0]
                if kind == "progress":
                    _, _, job.done, job.total, m = msg
                    if m is not None:
                        job.message = m
                    self.sup._notify(job, throttle=True)
                elif kind == "emit":
                    if job.on_emit:
                        try:
                            job.on_emit(job, msg[2])
                        except Exception as e:  # never let a consumer bug kill the slot
                            print(f"[numlab] on_emit error for {job.id}: {e!r}")
                elif kind == "result":
                    self.sup._finish(job, result=msg[2])
                    break
                elif kind == "error":
                    _, _, ename, emsg, tb = msg
                    self.sup._finish(job, error=JobError(f"{ename}: {emsg}", "error", tb, progress=self.shared[1], marker=self.shared[3]))
                    break
                continue
            # no message: check health
            now = time.monotonic()
            if self.proc is None or not self.proc.is_alive():
                self.sup._finish(job, error=self._crash(job))
                self.respawn()
                break
            idle = now - self.shared[0]
            if job.inactivity_timeout and idle > job.inactivity_timeout:
                self.sup._finish(
                    job,
                    error=JobError(
                        f"no progress for {job.inactivity_timeout:g}s; worker terminated",
                        "timeout",
                        progress=self.shared[1], marker=self.shared[3],
                    ),
                )
                self.respawn()
                break
            if job.max_runtime and now - start > job.max_runtime:
                self.sup._finish(
                    job,
                    error=JobError(f"exceeded max runtime of {job.max_runtime:g}s", "timeout", progress=self.shared[1], marker=self.shared[3]),
                )
                self.respawn()
                break
            limit = self.sup.settings.max_worker_memory_mb
            if ps is not None and limit and now - last_mem_check > 1.0:
                last_mem_check = now
                try:
                    rss = ps.memory_info().rss / 2**20
                except Exception:
                    rss = 0
                if rss > limit:
                    self.sup._finish(
                        job,
                        error=JobError(f"worker memory {rss:,.0f} MB exceeded limit {limit:,} MB", "memory", progress=self.shared[1], marker=self.shared[3]),
                    )
                    self.respawn()
                    break
        self.busy_job = None

    @staticmethod
    def _crash_error(code, job: Job) -> JobError:
        hint = ""
        if code is not None and code not in (0, 1):
            hint = " (likely a stack overflow or out-of-memory in native code)"
        return JobError(f"worker process died (exit code {code}){hint}", "crashed", progress=job.done)

    def _crash(self, job: Job) -> JobError:
        err = self._crash_error(self.proc.exitcode if self.proc else None, job)
        err.progress, err.marker = self.shared[1], self.shared[3]
        return err


class Supervisor:
    def __init__(self, settings, data_dir):
        self.settings = settings
        self.data_dir = data_dir
        self.queues: dict[str, queue.PriorityQueue] = {}
        self.slots: list[_Slot] = []
        self.jobs: dict[str, Job] = {}
        self.listeners: list[Callable[[Job], None]] = []
        self.stopping = False
        self._seq = itertools.count()
        self._lock = threading.Lock()
        self._last_note: dict[str, float] = {}

    def start(self):
        pools = {"interactive": self.settings.interactive_workers, "batch": self.settings.batch_workers}
        for pool, n in pools.items():
            self.queues[pool] = queue.PriorityQueue()
            for i in range(n):
                s = _Slot(self, pool, i)
                self.slots.append(s)
                s.start()

    def wait_ready(self, timeout: float = 120) -> bool:
        deadline = time.monotonic() + timeout
        for s in self.slots:
            if not s.ready.wait(max(0.0, deadline - time.monotonic())):
                return False
        return True

    def stop(self):
        self.stopping = True
        for s in self.slots:
            try:
                s.conn.send(("stop",))
            except Exception:
                pass
        for s in self.slots:
            s.kill()

    # ---------------------------------------------------------------- jobs
    def submit(self, task: str, args: dict | None = None, **kw) -> Job:
        kw.setdefault("inactivity_timeout", self.settings.inactivity_timeout)
        kw.setdefault("max_runtime", self.settings.max_runtime)
        job = Job(task=task, args=args or {}, **kw)
        if job.pool not in self.queues:
            raise ValueError(f"unknown pool {job.pool!r}")
        with self._lock:
            self.jobs[job.id] = job
            self._prune()
        self.queues[job.pool].put((job.priority, next(self._seq), job))
        self._notify(job)
        return job

    def cancel(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if job is None or job.state not in ("queued", "running"):
            return False
        job.cancel_requested = True
        if job.state == "queued":
            self._finish(job, error=JobError("cancelled", "cancelled"))
        return True

    def cancel_owner(self, owner: str) -> int:
        n = 0
        for j in list(self.jobs.values()):
            if j.owner == owner and self.cancel(j.id):
                n += 1
        return n

    def status(self) -> dict:
        pools = {}
        for s in self.slots:
            p = pools.setdefault(s.pool, {"workers": 0, "busy": 0, "ready": 0, "restarts": 0, "queued": 0})
            p["workers"] += 1
            p["busy"] += s.busy_job is not None
            p["ready"] += s.ready.is_set()
            p["restarts"] += s.restarts
        for name, q in self.queues.items():
            pools.setdefault(name, {})["queued"] = q.qsize()
        return pools

    def list_jobs(self, active_only: bool = False) -> list[dict]:
        jobs = sorted(self.jobs.values(), key=lambda j: j.created, reverse=True)
        if active_only:
            jobs = [j for j in jobs if j.state in ("queued", "running")]
        return [j.info() for j in jobs[:200]]

    # ---------------------------------------------------------------- internals
    def _finish(self, job: Job, result=None, error: JobError | None = None):
        if job.state in ("done", "failed", "cancelled"):
            return
        job.finished = time.time()
        if error is None:
            job.state = "done"
            if job.total:
                job.done = job.total
            job.future.set_result(result)
        else:
            job.state = "cancelled" if error.kind == "cancelled" else "failed"
            job.error = str(error)
            job.error_kind = error.kind
            job.future.set_exception(error)
        self._notify(job)

    def _notify(self, job: Job, throttle: bool = False):
        if throttle:
            now = time.monotonic()
            if now - self._last_note.get(job.id, 0) < 0.25:
                return
            self._last_note[job.id] = now
        for fn in self.listeners:
            try:
                fn(job)
            except Exception as e:
                print(f"[numlab] job listener error: {e!r}")

    def _prune(self):
        if len(self.jobs) < 2000:
            return
        finished = sorted(
            (j for j in self.jobs.values() if j.state not in ("queued", "running")), key=lambda j: j.created
        )
        for j in finished[: len(finished) // 2]:
            self.jobs.pop(j.id, None)
            self._last_note.pop(j.id, None)
