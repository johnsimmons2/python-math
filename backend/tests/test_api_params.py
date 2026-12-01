"""Milestone 1 through the HTTP API: refs everywhere, settings, domain preview, $frac stats."""

import time

import pytest
from fastapi.testclient import TestClient

from numlab.api.app import create_app


@pytest.fixture(scope="module")
def data_dir(tmp_path_factory):
    return tmp_path_factory.mktemp("data")


@pytest.fixture(scope="module")
def client(data_dir):
    app = create_app(data_dir, {"interactive_workers": 1, "batch_workers": 2, "inactivity_timeout": 5})
    with TestClient(app) as c:
        yield c


def wait_values(client, ids, props, keys, timeout=60):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        r = client.post("/api/values", json={"ids": ids, "props": props}).json()
        if r["pending"] == 0 and all(set(keys) <= set(v) for v in r["values"].values()):
            return r["values"]
        time.sleep(0.2)
    raise AssertionError(f"values not ready: {r}")


def test_meta_exposes_params(client):
    meta = {p["name"]: p for p in client.get("/api/meta").json()["props"]["integer"]}
    assert meta["mod"]["ref"] == "mod(m=4)" and meta["mod"]["label"] == "n mod 4"
    assert meta["mod"]["params"] == [{
        "name": "m", "type": "int", "default": "4", "setting": None, "min": 1, "max": str(10**100), "choices": None,
        "prime": False, "label": "modulus", "description": meta["mod"]["params"][0]["description"]}]
    assert meta["padic_valuation"]["params"][0]["prime"] is True
    assert meta["euler_phi"]["ref"] == "euler_phi" and meta["euler_phi"]["params"] == []
    assert meta["sopfr"]["result_type"] == "int"


def test_values_by_ref(client):
    keys = ["mod(m=4)", "mod(m=5)", "padic_valuation(p=3)", "sopfr", "prime_signature"]
    vals = wait_values(client, ["72", "13"], ["mod", "mod(5)", "padic_valuation(p=3)", "sopfr", "prime_signature"], keys)
    assert vals["72"]["mod(m=4)"] == 0 and vals["72"]["mod(m=5)"] == 2
    assert vals["72"]["padic_valuation(p=3)"] == 2
    assert vals["72"]["sopfr"] == 12 and vals["72"]["prime_signature"] == [3, 2]
    assert vals["13"]["mod(m=4)"] == 1 and vals["13"]["sopfr"] == 13
    # all properties: default instances keyed by their refs
    allv = wait_values(client, ["10"], None, ["mod(m=4)", "padic_valuation(p=2)", "euler_phi"])
    assert allv["10"]["mod(m=4)"] == 2 and allv["10"]["padic_valuation(p=2)"] == 1


@pytest.mark.parametrize("props, msg", [
    (["mod(m=0)"], "at least 1"),
    (["padic_valuation(p=9)"], "must be prime"),
    (["nope"], "unknown property"),
    (["euler_phi(3)"], "takes no parameters"),
])
def test_bad_refs_are_422(client, props, msg):
    r = client.post("/api/values", json={"ids": ["10"], "props": props})
    assert r.status_code == 422 and msg in r.json()["error"]


def test_filter_groupby_stats_compare_by_ref(client):
    rng = {"kind": "range", "start": 1, "stop": 30}
    flt = {"kind": "filter", "base": rng, "where": [{"prop": "mod(3)", "op": "eq", "value": 0}]}
    d = client.post("/api/collections/describe", json={"spec": flt}).json()
    assert d["length"] == 10 and d["spec"]["where"][0]["prop"] == "mod(m=3)"
    assert "n mod 3" in d["title"]
    r = client.post("/api/collections/describe", json={"spec": {**flt, "where": [{"prop": "mod(m=-1)", "op": "defined"}]}})
    assert r.status_code == 422

    g = client.post("/api/collections/groupby", json={"spec": rng, "prop": "mod(m=3)", "scope": "all"}).json()
    assert g["prop"] == "mod(m=3)" and [x["count"] for x in g["groups"]] == [10, 10, 10]

    s = client.post("/api/collections/stats", json={"spec": {"kind": "range", "start": 1, "stop": 4},
                                                    "props": ["mod", "sopfr"], "scope": "all"}).json()
    assert set(s["props"]) == {"mod(m=4)", "sopfr"}
    # mod 4 of 1..4 is 1, 2, 3, 0: the exact mean 3/2 travels as $frac
    assert s["props"]["mod(m=4)"]["numeric"]["mean"] == {"$frac": {"n": 3, "d": 2, "approx": 1.5}}
    assert s["x"]["mean"] == {"$frac": {"n": 5, "d": 2, "approx": 2.5}}

    c = client.post("/api/collections/compare", json={"a": rng, "b": {"kind": "range", "start": 1, "stop": 10},
                                                      "props": ["mod(m=2)"]}).json()
    assert set(c["a"]["stats"]["props"]) == {"mod(m=2)"}
    r = client.post("/api/collections/stats", json={"spec": rng, "props": ["mod(m=x)"], "scope": "all"})
    assert r.status_code == 422


def test_domain_preview(client):
    r = client.post("/api/domain/preview", json={"prop": "mod", "text": "[2,6];2"}).json()
    assert r["count"] == 3 and r["values"] == [2, 4, 6] and r["refs"] == ["mod(m=2)", "mod(m=4)", "mod(m=6)"]
    r = client.post("/api/domain/preview", json={"prop": "padic_valuation", "param": "p", "text": "[2,20]"}).json()
    assert r["count"] == 8 and r["skipped"] == 11 and r["notes"] == ["11 non-prime values skipped"]
    r = client.post("/api/domain/preview", json={"prop": "mod", "text": "(1,3];0.5"})
    assert r.status_code == 422 and "must be an integer" in r.json()["error"]
    r = client.post("/api/domain/preview", json={"prop": "euler_phi", "text": "[1,3]"})
    assert r.status_code == 422


def test_settings_api(client):
    s = client.get("/api/settings").json()
    names = [sec["name"] for sec in s["sections"]]
    assert names[:3] == ["engine", "limits", "guards"] and "params" in names and "display" in names
    eng = {x["key"]: x for x in s["sections"][0]["settings"]}
    assert eng["engine.batch_workers"]["restart"] is True
    assert s["values"]["engine.inactivity_timeout"] == 5  # test override

    r = client.put("/api/settings", json={"guards.divisor_list_cap": 50, "display.fraction_default": "fraction"})
    assert r.status_code == 200 and r.json()["values"]["guards.divisor_list_cap"] == 50
    assert client.put("/api/settings", json={"guards.divisor_list_cap": -1}).status_code == 422
    assert client.put("/api/settings", json={"no.such": 1}).status_code == 422
    assert client.put("/api/settings", json={"display.fraction_default": "hex"}).status_code == 422
    # legacy (pre-Options) names are still accepted
    assert client.put("/api/settings", json={"max_runtime": 7}).json()["values"]["engine.max_runtime"] == 7

    # a guard reads the new limit in the worker; limit errors are never cached
    v = wait_values(client, ["720720"], ["divisors"], ["divisors"])
    assert v["720720"]["divisors"]["kind"] == "limit"
    client.put("/api/settings", json={"guards.divisor_list_cap": None})  # null = reset to default
    assert client.get("/api/settings").json()["values"]["guards.divisor_list_cap"] == 100_000
    v = wait_values(client, ["720720"], ["divisors"], ["divisors"])
    assert isinstance(v["720720"]["divisors"], list) and len(v["720720"]["divisors"]) == 240


def test_filters_that_met_a_limit_are_recomputed(client):
    spec = {"kind": "filter", "base": {"kind": "range", "start": 1, "stop": 20},
            "where": [{"prop": "is_weird", "op": "error"}]}
    client.put("/api/settings", json={"guards.semiperfect_max_n": 10})
    # 12, 18 and 20 are abundant and above the limit (the rest never reach the subset-sum check)
    assert client.post("/api/collections/describe", json={"spec": spec}).json()["length"] == 3
    client.put("/api/settings", json={"guards.semiperfect_max_n": None})
    assert client.post("/api/collections/describe", json={"spec": spec}).json()["length"] == 0


# ---------------------------------------------------------------- with formula properties (Phase 2)
T = "tab:m1"


def test_formulas_meet_parameters(client):
    """Tab formulas (name@tab) and parameterized refs work side by side everywhere."""
    f = client.post("/api/formulas", json={"display": "twice_mod", "source": "2 * x.mod", "scope": T}).json()
    assert f["name"] == f["ref"] == "twice_mod@m1" and f["params"] == []
    v = wait_values(client, ["7"], [f["ref"], "mod(m=6)"], [f["ref"], "mod(m=6)"])
    assert v["7"] == {"twice_mod@m1": 6, "mod(m=6)": 1}
    spec = {"kind": "filter", "base": {"kind": "range", "start": 1, "stop": 20}, "where": [
        {"prop": "twice_mod@m1", "op": "eq", "value": 2}, {"prop": "mod(m=3)", "op": "eq", "value": 0}]}
    w = client.post("/api/collections/window", json={"spec": spec, "limit": 20}).json()
    assert [i["v"] for i in w["items"]] == [9]
    s = client.post("/api/collections/stats", json={"spec": spec["base"], "scope": "all", "props": ["twice_mod@m1", "mod(m=6)"]}).json()
    assert set(s["props"]) == {"twice_mod@m1", "mod(m=6)"} and s["failed"] == 0


def test_metric_means_are_exact(client):
    r = client.post("/api/collections/metrics", json={"spec": {"kind": "range", "start": 1, "stop": 4}, "scope": T, "metrics": [
        {"id": "a", "agg": "mean", "expr": "x"}, {"id": "b", "agg": "mean", "expr": "x.mod", "where": "x < 4"}]}).json()
    by = {m["id"]: m["value"] for m in r["results"]}
    assert (by["a"]["$frac"]["n"], by["a"]["$frac"]["d"]) == (5, 2) and by["b"] == 2


def test_builtin_names_cannot_be_redefined(client):
    r = client.post("/api/formulas", json={"display": "sopfr", "source": "x + 1", "scope": "global"})
    assert r.status_code == 422
    v = wait_values(client, ["12"], ["sopfr"], ["sopfr"])
    assert v["12"]["sopfr"] == 7


def test_slow_formula_is_blamed_alone(client):
    client.post("/api/formulas", json={"display": "spin", "kind": "python", "scope": T,
                                       "source": "while True:\n    pass\nreturn 1"})
    v = wait_values(client, ["12"], ["spin@m1", "num_digits", "mod(m=5)"], ["spin@m1", "num_digits", "mod(m=5)"], timeout=60)
    assert v["12"]["spin@m1"]["kind"] == "timeout" and "spin@m1" in v["12"]["spin@m1"]["$error"]
    assert v["12"]["num_digits"] == 2 and v["12"]["mod(m=5)"] == 2
