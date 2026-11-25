import time

import pytest
from fastapi.testclient import TestClient

from numlab.api.app import create_app


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    app = create_app(tmp_path_factory.mktemp("data"), {"interactive_workers": 2, "batch_workers": 2, "inactivity_timeout": 3})
    with TestClient(app) as c:
        yield c


def poll_values(client, ids, props, timeout=60, **kw):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        r = client.post("/api/values", json={"ids": ids, "props": props, **kw}).json()
        if r["pending"] == 0 and all(len(v) == len(props) for v in r["values"].values()):
            return r["values"]
        time.sleep(0.2)
    raise AssertionError(f"values not ready: {r}")


def test_meta_and_health(client):
    meta = client.get("/api/meta").json()
    assert any(p["name"] == "euler_phi" for p in meta["props"]["integer"])
    assert {s["name"] for s in meta["sequences"]} >= {"primes", "fibonacci", "collatz"}
    assert client.get("/api/health").json()["cpu_count"] > 0


def test_parse(client):
    r = client.post("/api/parse", json={"text": "2, 1e100, 100!"}).json()
    assert r["items"][0] == {"id": "2", "v": 2}
    assert r["items"][1]["v"] == {"$int": "1" + "0" * 100}
    r = client.post("/api/parse", json={"text": "10^10^10"})
    assert r.status_code == 422 and r.json()["size"] is True


def test_collections(client):
    r = client.post("/api/collections/window", json={"spec": {"kind": "range", "start": 1, "stop": 100}, "limit": 10}).json()
    assert r["length"] == 100 and [i["v"] for i in r["items"]] == list(range(1, 11))
    r = client.post("/api/collections/window", json={"spec": {"kind": "sequence", "name": "primes", "params": {"upto": 1000}}, "offset": 160, "limit": 50}).json()
    assert r["length"] == 168 and [i["v"] for i in r["items"]][-1] == 997
    r = client.post("/api/collections/window", json={"spec": {"kind": "sequence", "name": "fibonacci", "params": {"count": 200}}, "offset": 100, "limit": 2}).json()
    assert r["items"][0]["v"] == {"$int": "354224848179261915075"}
    r = client.post("/api/collections/describe", json={"spec": {"kind": "sequence", "name": "collatz", "params": {"start": 27}}}).json()
    assert r["length"] == 112


def test_values_compute_and_cache(client):
    vals = poll_values(client, ["97", "561"], ["euler_phi", "is_carmichael", "factorization"])
    assert vals["97"]["euler_phi"] == 96
    assert vals["561"]["is_carmichael"] is True
    assert vals["561"]["factorization"] == [[3, 1], [11, 1], [17, 1]]
    # second request is served from cache with nothing pending
    r = client.post("/api/values", json={"ids": ["97"], "props": ["euler_phi"]}).json()
    assert r["pending"] == 0 and r["values"]["97"]["euler_phi"] == 96


def test_timeout_blames_one_object_and_finishes_the_rest(client):
    # a 200-digit semiprime with two 100-digit factors: factoring will not finish in 3 s
    import gmpy2

    p = int(gmpy2.next_prime(7 * 10**99 + 12345))
    q = int(gmpy2.next_prime(3 * 10**99 + 999))
    hard = str(p * q)
    props = ["factorization", "euler_phi", "num_digits", "is_prime"]
    vals = poll_values(client, ["12", hard, "30"], props, timeout=90)
    assert vals["12"]["factorization"] == [[2, 2], [3, 1]]
    assert vals["30"]["euler_phi"] == 8
    # only the property that hung (and its dependents) fail; cheap ones still arrive
    assert vals[hard]["factorization"]["kind"] == "timeout"
    assert "while computing factorization" in vals[hard]["factorization"]["$error"]
    assert vals[hard]["euler_phi"]["kind"] == "timeout"
    assert vals[hard]["num_digits"] == 200
    assert vals[hard]["is_prime"] is False
