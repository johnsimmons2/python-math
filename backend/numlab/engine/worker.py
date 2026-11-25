"""Worker process entry point. Each worker runs one job at a time, sent over a pipe."""

from __future__ import annotations

import sys
import time
import traceback


def worker_main(conn, shared, name: str, data_dir: str):
    sys.set_int_max_str_digits(0)
    # Deep recursion should fail as RecursionError, not crash the process; if C code still
    # overflows the stack, only this worker dies and the supervisor respawns it.
    sys.setrecursionlimit(20_000)

    from numlab.engine import context
    from numlab.engine.tasks import TASKS, init_worker

    init_worker(data_dir)
    conn.send(("ready", name))

    while True:
        try:
            msg = conn.recv()
        except (EOFError, OSError):
            return
        if msg[0] == "stop":
            return
        _, job_id, task, args = msg[:4]
        if len(msg) > 4:
            from numlab.core import settings as opts

            opts.load_snapshot(msg[4])
        ctx = context.JobContext(conn, job_id, shared)
        context.set_current(ctx)
        shared[0] = time.monotonic()
        shared[1] = 0
        shared[2] = 0
        shared[3] = -1
        try:
            result = TASKS[task](ctx, **args)
            ctx.flush()
            conn.send(("result", job_id, result))
        except BaseException as e:  # noqa: BLE001 - report everything, incl. RecursionError
            try:
                ctx.flush()
            except Exception:
                pass
            conn.send(("error", job_id, type(e).__name__, str(e) or type(e).__name__, traceback.format_exc(limit=8)))
        finally:
            context.set_current(None)
