import time

import pytest

from numlab.engine.supervisor import JobError, Supervisor
from numlab.settings import Settings


@pytest.fixture(scope="module")
def sup(tmp_path_factory):
    s = Settings(inactivity_timeout=2.0, interactive_workers=1, batch_workers=2)
    sup = Supervisor(s, tmp_path_factory.mktemp("data"))
    sup.start()
    assert sup.wait_ready(120)
    yield sup
    sup.stop()


def test_hung_job_is_killed_and_others_keep_running(sup):
    t0 = time.monotonic()
    hang = sup.submit("debug_hang", {"seconds": 600}, pool="batch")
    # interactive work is unaffected while the batch job hangs
    ok = sup.submit("compute_props", {"cls": "integer", "items": [("97", 97, ["euler_phi"])]})
    assert ok.future.result(30) == 1
    with pytest.raises(JobError) as ei:
        hang.future.result(30)
    assert ei.value.kind == "timeout"
    assert time.monotonic() - t0 < 20
    # the slot respawned a worker and accepts new work
    again = sup.submit("debug_busy", {"seconds": 0.2}, pool="batch")
    assert again.future.result(60) == "ok"


def test_job_that_ticks_survives_past_timeout(sup):
    job = sup.submit("debug_busy", {"seconds": 4}, pool="batch")
    assert job.future.result(30) == "ok"


def test_recursion_error_is_reported_not_fatal(sup):
    job = sup.submit("debug_recursion", {"depth": 10**6}, pool="batch")
    with pytest.raises(JobError) as ei:
        job.future.result(60)
    assert ei.value.kind in ("error", "crashed")


def test_cancel_running_job(sup):
    job = sup.submit("debug_busy", {"seconds": 60}, pool="batch")
    while job.state != "running":
        time.sleep(0.05)
    assert sup.cancel(job.id)
    with pytest.raises(JobError) as ei:
        job.future.result(30)
    assert ei.value.kind == "cancelled"


def test_emit_streams_partial_results(sup):
    got = []
    job = sup.submit(
        "compute_props",
        {"cls": "integer", "items": [(str(n), n, ["is_prime"]) for n in range(1, 50)]},
        on_emit=lambda j, batch: got.extend(batch),
    )
    assert job.future.result(30) == 49
    assert len(got) == 49 and dict(got)["7"]["is_prime"] is True
