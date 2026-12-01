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


def test_filter_collections(client):
    base = {"kind": "sequence", "name": "primes", "params": {"upto": 1000}}
    twin = {"kind": "filter", "base": base, "where": [{"prop": "is_twin_prime", "op": "true"}]}
    r = client.post("/api/collections/window", json={"spec": twin, "limit": 10}).json()
    assert r["length"] == 69 and [i["v"] for i in r["items"]][:5] == [3, 5, 7, 11, 13]
    neg = dict(twin, negate=True)
    assert client.post("/api/collections/describe", json={"spec": neg}).json()["length"] == 168 - 69
    mod = {"kind": "filter", "base": {"kind": "range", "start": 1, "stop": 100},
           "where": [{"prop": "divisor_count", "op": "eq", "value": 2}, {"prop": "digital_root", "op": "ge", "value": 5}],
           "mode": "all"}
    r = client.post("/api/collections/window", json={"spec": mod, "limit": 100}).json()
    import sympy

    expected = [q for q in sympy.primerange(2, 101) if 1 + (q - 1) % 9 >= 5]
    assert [i["v"] for i in r["items"]] == expected
    nested = {"kind": "filter", "base": twin, "where": [{"prop": "is_palindrome", "op": "true"}]}
    r = client.post("/api/collections/window", json={"spec": nested, "limit": 100}).json()
    assert [i["v"] for i in r["items"]] == [3, 5, 7, 11, 101, 151, 181, 191, 313]
    bad = client.post("/api/collections/describe", json={"spec": {"kind": "filter", "base": base, "where": [{"prop": "nope", "op": "true"}]}})
    assert bad.status_code == 422


def test_stats(client):
    spec = {"kind": "range", "start": 1, "stop": 1000}
    r = client.post("/api/collections/stats", json={"spec": spec, "scope": "all", "props": ["is_prime", "euler_phi", "abundancy_class", "is_perfect", "is_fermat", "factorization"]}).json()
    assert r["scanned"] == 1000 and r["failed"] == 0 and not r["sampled"]
    assert r["props"]["is_prime"]["true"] == 168
    assert r["props"]["euler_phi"]["numeric"]["max"] == 996
    assert dict(r["props"]["abundancy_class"]["categories"])["perfect"] == 3
    assert r["props"]["factorization"]["numeric_of"] == "length"
    assert {"prop": "is_fermat", "reason": "never true"} not in r["absent"]  # 3, 5, 17, 257 are Fermat
    big = client.post("/api/collections/stats", json={"spec": {"kind": "sequence", "name": "primes", "params": {"upto": 10**7}}, "scope": "all", "sample": 2000, "props": ["is_prime", "digit_sum"]}).json()
    assert big["sampled"] and big["props"]["is_prime"]["true"] == big["scanned"]
    assert {"prop": "is_prime", "reason": "never true"} not in big["absent"]


def test_workspace_history(client):
    from numlab.api.app import S

    S.store.HISTORY_MIN_GAP = 0
    client.put("/api/workspace/t", json={"state": {"layout": {"panels": {"a": {"title": "A"}}}}})
    client.put("/api/workspace/t", json={"state": {"layout": {"panels": {"b": {"title": "B"}}}}})
    hist = client.get("/api/workspace/t/history").json()["history"]
    assert hist[0]["titles"] == ["A"]
    assert client.post(f"/api/workspace/t/restore/{hist[0]['hid']}").json()["ok"]
    assert client.get("/api/workspace/t").json()["state"]["layout"]["panels"]["a"]["title"] == "A"


def test_compare_and_setops(client):
    primes = {"kind": "sequence", "name": "primes", "params": {"upto": 100}}
    odds = {"kind": "range", "start": 1, "stop": 99, "step": 2}
    r = client.post("/api/collections/compare", json={"a": primes, "b": odds, "props": ["is_prime", "digital_root"], "sample": 1000}).json()
    assert r["counts"] == {"both": 24, "a_only": 1, "b_only": 26}  # 2 is the only even prime
    assert [i["v"] for i in r["preview"]["a_only"]] == [2]
    assert r["a"]["stats"]["props"]["is_prime"]["true"] == 25
    assert r["b"]["stats"]["props"]["digital_root"]["numeric"]["values"] is not None
    for op, n in {"and": 24, "or": 51, "a_minus_b": 1, "b_minus_a": 26, "xor": 27}.items():
        d = client.post("/api/collections/describe", json={"spec": {"kind": "setop", "op": op, "a": primes, "b": odds}}).json()
        assert d["length"] == n, (op, d)
    w = client.post("/api/collections/window", json={"spec": {"kind": "setop", "op": "xor", "a": primes, "b": odds}, "limit": 5}).json()
    assert [i["v"] for i in w["items"]] == [1, 2, 9, 15, 21]







def test_property_docs(client):

    d = client.get("/api/props/integer/euler_phi").json()

    assert d["doc"]["summary"].startswith("φ(n)") and d["doc"]["oeis"] == "A000010"

    assert "def euler_phi" in d["code"] and d["edited"] == []

    assert "factorization" in d["meta"]["deps"]

    assert "abundance" in client.get("/api/props/integer/divisor_sum").json()["used_by"]

    d = client.put("/api/props/integer/euler_phi", json={"notes": "my note", "summary": d["doc"]["summary"]}).json()

    assert d["doc"]["notes"] == "my note" and d["edited"] == ["notes"]

    d = client.put("/api/props/integer/euler_phi", json={"extra": [{"title": "History", "body": "Euler, 1763."}, {"title": "", "body": ""}]}).json()
    assert d["doc"]["extra"] == [{"title": "History", "body": "Euler, 1763."}] and d["edited"] == ["extra", "notes"]  # notes edit kept
    assert client.put("/api/props/integer/euler_phi", json={"extra": "nope"}).status_code == 422
    d = client.delete("/api/props/integer/euler_phi").json()

    assert d["doc"]["notes"] == "" and d["edited"] == []

    assert client.get("/api/props/integer/nope").status_code == 404

    # every built-in property has a written summary

    for p in client.get("/api/meta").json()["props"]["integer"]:

        assert client.get(f"/api/props/integer/{p['name']}").json()["doc"]["summary"]


def test_groupby(client):
    spec = {"kind": "range", "start": 1, "stop": 60}
    r = client.post("/api/collections/groupby", json={"spec": spec, "prop": "digital_root", "scope": "all"}).json()
    assert r["distinct"] == 9 and r["scanned"] == 60
    assert [g["value"] for g in r["groups"]] == list(range(1, 10))
    g9 = r["groups"][8]
    assert g9["count"] == 6 and [i["v"] for i in g9["items"]] == [9, 18, 27, 36, 45, 54]
    r = client.post("/api/collections/groupby", json={"spec": spec, "prop": "largest_prime_factor", "scope": "all"}).json()
    assert r["groups"][-1]["undefined"] and [i["v"] for i in r["groups"][-1]["items"]] == [1]
    r = client.post("/api/collections/groupby", json={"spec": spec, "prop": "is_prime", "scope": "page", "limit": 10}).json()
    assert [(g["value"], g["count"]) for g in r["groups"]] == [(False, 6), (True, 4)]


def test_all_prop_docs(client):
    docs = client.get("/api/props/integer").json()["docs"]
    names = [d["meta"]["name"] for d in docs]
    assert len(docs) == len(client.get("/api/meta").json()["props"]["integer"]) and "euler_phi" in names
    assert all(d["doc"]["summary"] and d["code"] for d in docs)
    assert client.get("/api/props/nope").status_code == 404


def test_oeis_api(client):
    import sys
    from pathlib import Path

    from numlab import oeis
    from numlab.api.app import S

    sys.path.insert(0, str(Path(__file__).parent))
    from test_oeis import write_fixture

    data_dir = S.collections.data_dir
    assert client.get("/api/oeis/status").json()["installed"] is False
    r = client.post("/api/oeis/match", json={"spec": {"kind": "range", "start": 1, "stop": 10}})
    assert r.status_code == 422
    write_fixture(data_dir)
    oeis.build_index(data_dir)
    assert client.get("/api/oeis/status").json()["installed"] is True

    primes = {"kind": "sequence", "name": "primes", "params": {"upto": 5000}}
    r = client.post("/api/oeis/match", json={"spec": primes}).json()
    assert r["results"][0]["anum"] == "A000040" and r["cached"] is False and r["total_items"] == 669
    assert client.post("/api/oeis/match", json={"spec": primes}).json()["cached"] is True

    d = client.post("/api/collections/describe", json={"spec": {"kind": "oeis", "anum": "https://oeis.org/A000045"}}).json()
    assert d["length"] == 35 and d["title"].startswith("A000045") and d["spec"]["anum"] == "A000045"
    w = client.post("/api/collections/window", json={"spec": d["spec"], "limit": 6}).json()
    assert [i["v"] for i in w["items"]] == [0, 1, 1, 2, 3, 5]
    assert client.get("/api/oeis/seq/A999999").status_code == 404


def test_formula_lifecycle(client):
    T1, T2 = "tab:t1", "tab:t2"
    # preview infers the type and evaluates on sample objects
    pv = client.post("/api/formulas/preview", json={"display": "mod4", "source": "x mod 4", "scope": T1, "ids": ["97", "12"]}).json()
    assert pv["values"] == {"97": 1, "12": 0} and pv["result_type"] == "int"
    m = client.post("/api/formulas", json={"display": "mod4", "source": "x mod 4", "scope": T1}).json()
    assert m["name"] == "mod4@t1" and m["display"] == "mod4" and m["group"] == "Tab formulas"
    m2 = client.post("/api/formulas", json={"display": "plus1", "source": "x.mod4 + 1", "scope": T1}).json()
    assert "mod4@t1" in m2["deps"]
    # other tabs can't see tab formulas
    r = client.post("/api/formulas/preview", json={"display": "z", "source": "x.mod4", "scope": T2, "ids": ["5"]})
    assert r.status_code == 422 and "unknown property" in r.json()["error"]
    vals = poll_values(client, ["97", "12"], ["mod4@t1", "plus1@t1"])
    assert vals["97"] == {"mod4@t1": 1, "plus1@t1": 2}
    # can't delete while used; cycles are rejected
    assert client.delete("/api/formulas/mod4@t1").status_code == 422
    r = client.put("/api/formulas/mod4@t1", json={"display": "mod4", "source": "x.plus1 mod 4", "scope": T1})
    assert r.status_code == 422 and "cycle" in r.json()["error"]
    # Apply all: becomes global, keeps its cached values, dependents are retargeted
    g = client.post("/api/formulas/mod4@t1/promote").json()
    assert g["name"] == "mod4" and g["scope"] == "global" and g["hash"] == m["hash"]
    r = client.post("/api/values", json={"ids": ["97"], "props": ["mod4"]}).json()
    assert r["pending"] == 0 and r["values"]["97"]["mod4"] == 1  # served from cache, nothing recomputed
    plus1 = next(f for f in client.get("/api/formulas").json()["formulas"] if f["name"] == "plus1@t1")
    assert plus1["deps_map"] == {"mod4": "mod4"}  # retargeted to the global formula
    # a global formula is visible from any tab
    assert client.post("/api/formulas/preview", json={"display": "z", "source": "x.mod4", "scope": T2, "ids": ["7"]}).json()["values"]["7"] == 3
    # formulas work in filters
    spec = {"kind": "filter", "base": {"kind": "sequence", "name": "primes", "params": {"upto": 100}}, "where": [{"prop": "mod4", "op": "eq", "value": 1}]}
    assert client.post("/api/collections/describe", json={"spec": spec}).json()["length"] == 11


def test_python_cells_and_metrics(client):
    pv = client.post("/api/formulas/preview", json={"display": "py", "kind": "python", "source": "x * 2 + p.digit_sum", "scope": "tab:t3", "ids": ["12"]}).json()
    assert pv["values"]["12"] == 27
    body = "s = 0\nfor d in p.divisors:\n    s += d * d\nreturn s"
    pv = client.post("/api/formulas/preview", json={"display": "py2", "kind": "python", "source": body, "scope": "tab:t3", "ids": ["6"]}).json()
    assert pv["values"]["6"] == 1 + 4 + 9 + 36
    bad = client.post("/api/formulas/preview", json={"display": "py3", "kind": "python", "source": "1/0", "scope": "tab:t3", "ids": ["6"]}).json()
    assert bad["values"]["6"]["$error"].startswith("ZeroDivisionError")
    spec = {"kind": "sequence", "name": "primes", "params": {"upto": 1000}}
    r = client.post("/api/collections/metrics", json={"spec": spec, "scope": "tab:t3", "metrics": [
        {"id": "n", "agg": "count"},
        {"id": "q", "agg": "share", "where": "x mod 4 == 1"},
        {"id": "ds", "agg": "mean", "expr": "x.digit_sum"},
        {"id": "mx", "agg": "max", "expr": "x.collatz_steps", "where": "x < 100"},
    ]}).json()
    res = {m["id"]: m["value"] for m in r["results"]}
    assert res["n"] == 168 and abs(res["q"] - 80 / 168) < 1e-9 and res["mx"] == 118 and r["scanned"] == 168
    assert client.post("/api/collections/metrics", json={"spec": spec, "metrics": [{"id": "s", "agg": "sum"}]}).status_code == 422


def test_trajectories(client):
    meta = {p["name"]: p for p in client.get("/api/meta").json()["props"]["integer"]}
    assert meta["collatz_steps"]["trajectory"]["sequence"] == "collatz"
    assert meta["digital_root"]["trajectory"]["sequence"] == "digit_sum_chain"
    vals = poll_values(client, ["44", "1000"], ["collatz_steps", "totient_iterations"])
    assert vals["44"]["collatz_steps"] == 16 and vals["1000"]["totient_iterations"] == 9  # 1000→400→160→64→32→16→8→4→2→1
    def items(name, start):
        spec = {"kind": "sequence", "name": name, "params": {"start": start}}
        return [i["v"] for i in client.post("/api/collections/window", json={"spec": spec, "limit": 200}).json()["items"]]
    c = items("collatz", 44)
    assert c[:4] == [44, 22, 11, 34] and c[-1] == 1 and len(c) == 17  # 16 steps
    assert items("digit_sum_chain", 99999) == [99999, 45, 9]
    t = items("totient_chain", 1000)
    assert t[0] == 1000 and t[1] == 400 and t[-1] == 1 and len(t) == 10
    assert items("aliquot", 220) == [220, 284, 220]  # amicable pair: stops when it repeats
    assert items("aliquot", 12) == [12, 16, 15, 9, 4, 3, 1, 0]
    assert items("digit_product_chain", 77) == [77, 49, 36, 18, 8]


def test_aliquot_sequence_limits(client):
    def describe(**params):
        return client.post("/api/collections/describe", json={"spec": {"kind": "sequence", "name": "aliquot", "params": params}})

    # the Options defaults are written into the spec, so a cached path never outlives a changed limit
    d = describe(start=276).json()
    assert d["spec"]["params"] == {"start": 276, "max_steps": 500, "max_term_digits": 60}
    assert d["title"] == "Aliquot sequence (276)"
    client.put("/api/settings", json={"limits.aliquot_max_steps": 7})
    try:
        d7 = describe(start=276, max_steps="").json()
        assert d7["spec"]["params"]["max_steps"] == 7 and d7["length"] == 8  # stops at the limit, keeping what it has
        seqs = {s["name"]: s for s in client.get("/api/meta").json()["sequences"]}
        assert [p["default"] for p in seqs["aliquot"]["params"]] == [220, 7, 60]
        props = {p["name"]: p for p in client.get("/api/meta").json()["props"]["integer"]}
        assert props["aliquot_kind"]["ref"] == "aliquot_kind(max_steps=7,max_term_digits=60)"
    finally:
        client.put("/api/settings", json={"limits.aliquot_max_steps": None})
    assert describe(start=276, max_steps=3).json()["title"] == "Aliquot sequence (276, 3)"
    assert describe(start=276, max_term_digits=10**9).status_code == 422


def test_record_sequences(client):
    def window(name, limit=20, **params):
        spec = {"kind": "sequence", "name": name, "params": params}
        r = client.post("/api/collections/window", json={"spec": spec, "limit": limit})
        assert r.status_code == 200, r.text
        return [i["v"] for i in r.json()["items"]]

    assert window("highly_composite", count=8) == [1, 2, 4, 6, 12, 24, 36, 48]
    assert window("amicable_pairs", upto=3000) == [220, 284, 1184, 1210, 2620, 2924]  # sieves a block of s(n) first
    assert window("sociable_cycles", upto=20_000) == [12496, 14288, 15472, 14536, 14264]
    assert window("record_prime_gaps", upto=1000) == [2, 3, 7, 23, 89, 113, 523, 887]
    for name, bad in (("amicable_pairs", {"upto": 10**12}), ("amicable_pairs", {"upto": ""}), ("highly_composite", {"count": 0})):
        r = client.post("/api/collections/describe", json={"spec": {"kind": "sequence", "name": name, "params": bad}})
        assert r.status_code == 422, (name, bad)
