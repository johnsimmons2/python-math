"""Milestone 3: instances from domains, parameters and exact fractions in formulas."""

from fractions import Fraction

import pytest
from fastapi.testclient import TestClient

from numlab.api.app import create_app
from numlab.api.instances import merge
from numlab.core.formula import FormulaError, compile_formula
from numlab.core.registry import REGISTRY, GuardError, Resolver
from numlab.modules import load_all

load_all()


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    app = create_app(tmp_path_factory.mktemp("data"), {"interactive_workers": 1, "batch_workers": 1})
    with TestClient(app) as c:
        yield c


def F(src, x):
    def resolve(u):
        if u in REGISTRY.props["integer"]:
            return u
        raise FormulaError(f"unknown property '{u}'")

    return compile_formula(src, "integer", REGISTRY, resolve).fn(x, Resolver(REGISTRY, "integer", x))


def expand(client, prop, **domains):
    return client.post("/api/instances/expand", json={"items": [{"prop": prop, "domains": domains}]}).json()["results"][0]


def test_expand(client):
    r = expand(client, "mod", m="[2,4] ∪ {12}")
    assert [i["ref"] for i in r["instances"]] == ["mod(m=2)", "mod(m=3)", "mod(m=4)", "mod(m=12)"]
    assert r["instances"][3] == {"ref": "mod(m=12)", "label": "n mod 12", "params": {"m": "12"}}
    r = expand(client, "padic_valuation", p="[2,20]")
    assert [i["params"]["p"] for i in r["instances"]] == ["2", "3", "5", "7", "11", "13", "17", "19"]
    assert r["notes"] == ["11 non-prime values skipped"]
    assert expand(client, "mod", m="")["count"] == 0
    for bad in ("(1,3];0.5", "[5,1]", "[1,100000]", "(1,1)", "zzz"):
        assert expand(client, "mod", m=bad)["error"]
    assert "no parameters" in expand(client, "euler_phi", m="1")["error"]
    assert "no parameter" in expand(client, "mod", q="1")["error"]


def test_global_instances(client):
    assert client.get("/api/meta").json()["instances"] == {}
    assert client.put("/api/instances/integer/mod", json={"domains": {"m": "[2,3]"}}).status_code == 200
    r = client.put("/api/instances/integer/mod", json={"domains": {"m": "{6} ∪ [2,3]"}, "merge": True}).json()
    assert r["domains"] == {"m": "[2,3] ∪ {6}"}
    g = client.get("/api/meta").json()["instances"]["integer"]["mod"]
    assert [i["ref"] for i in g["instances"]] == ["mod(m=2)", "mod(m=3)", "mod(m=6)"] and g["domains"] == r["domains"]
    assert client.put("/api/instances/integer/mod", json={"domains": {"m": "[9,1]"}}).status_code == 422
    assert client.put("/api/instances/integer/mod", json={"domains": {}}).status_code == 200
    assert client.get("/api/meta").json()["instances"] == {}
    assert merge({"m": "2"}, {"m": "2"}) == {"m": "2"}


def test_parameters_in_formulas():
    assert F("x.mod(m=6)", 17) == 5 and F("x.mod(6)", 17) == 5 and F("x.mod", 17) == 1
    assert F("x.padic_valuation(p = 3) + x.mod(2^3)", 18) == 2 + 2
    assert F("mod(x + 1, m=6)", 17) == 0 and F("(x + 1).mod(7)", 17) == 4
    assert F("x.mod(m=6) == 5 and x mod 2 == 1", 17) is True
    for bad in ("x.mod(m=x)", "x.mod(q=3)", "x.mod(m=0)", "x.mod(1, 2)", "x.padic_valuation(p=4)", "x.digit_sum(3)", "x.mod(m=1/2)", "x.mod(m=2, m=3)"):
        with pytest.raises(FormulaError):
            F(bad, 17)


def test_fractions_are_exact():
    assert F("x / 2", 3) == Fraction(3, 2) and F("x / 2 == 3/2", 3) is True
    v = F("x / 3 * 3", 5)
    assert v == 5 and isinstance(v, int)
    assert F("0.1 + 0.2 == 0.3", 1) is True and F("1/3 + 1/6", 1) == Fraction(1, 2)
    assert F("x ^ -2", 3) == Fraction(1, 9) and F("(x/2) ^ 2", 3) == Fraction(9, 4)
    assert F("floor(x / 2)", 7) == 3 and F("(x / 2) // 1", 7) == 3 and F("(x/2) mod 1", 7) == Fraction(1, 2)
    assert isinstance(F("sqrt(x) / 2", 2), float) and isinstance(F("2 ^ 0.5", 1), float)
    for bad in ("x / 0", "0 ^ -1", "(-2) ^ 0.5", "2 ^ 10000000", "(1/2) ^ 10000000"):
        with pytest.raises(GuardError):
            F(bad, 3)


def test_formula_with_parameters_end_to_end(client):
    import time

    f = client.post("/api/formulas", json={"display": "half6", "source": "x.mod(m=6) / 2", "scope": "tab:z"}).json()
    for _ in range(100):
        r = client.post("/api/values", json={"ids": ["11"], "props": [f["ref"]]}).json()
        if r["pending"] == 0 and r["values"]["11"]:
            break
        time.sleep(0.2)
    v = r["values"]["11"][f["ref"]]["$frac"]
    assert (v["n"], v["d"]) == (5, 2)
    assert client.post("/api/formulas", json={"display": "bad", "source": "x.mod(m=0)", "scope": "tab:z"}).status_code == 422
