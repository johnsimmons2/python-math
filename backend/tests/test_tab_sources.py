"""Tabs typed on the New tab page: lists of ranges, formulas a(n) and recurrences."""

import pytest
from fastapi.testclient import TestClient

from numlab.api.app import create_app
from numlab.core import terms
from numlab.core.expr import ExprError
from numlab.modules import load_all

load_all()


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    app = create_app(tmp_path_factory.mktemp("data"), {"interactive_workers": 1, "batch_workers": 1, "inactivity_timeout": 5})
    with TestClient(app) as c:
        yield c


def describe(client, **spec):
    return client.post("/api/collections/describe", json={"spec": spec})


def window(client, spec, offset=0, limit=200):
    r = client.post("/api/collections/window", json={"spec": spec, "offset": offset, "limit": limit})
    assert r.status_code == 200, r.text
    return [int(i["id"]) for i in r.json()["items"]]


# ---------------------------------------------------------------- ranges
def test_parse_ranges():
    rs = terms.parse_ranges("1..10, 2^64..2^64+3 step 2; 100..90 step -5\n7, binomial(5, 2)..12, 3 … 4")
    assert [(int(r["start"]), int(r["stop"]), int(r["step"])) for r in rs] == [
        (1, 10, 1), (2**64, 2**64 + 3, 2), (100, 90, -5), (7, 7, 1), (10, 12, 1), (3, 4, 1)]
    for bad, msg in (("5..1", "step -1"), ("1..10 step 0", "cannot be 0"), ("", "at least one"), ("1..2/3", "whole number"), ("1..", "a..b")):
        with pytest.raises(ExprError, match=msg):
            terms.parse_ranges(bad)


def test_ranges_tab(client):
    d = describe(client, kind="ranges", source="1..5, 100..90 step -5, 2^64, 10..20 step 4").json()
    spec = d["spec"]
    assert d["length"] == 5 + 3 + 1 + 3 and d["title"].startswith("1..5, 100..90 step -5")
    everything = [1, 2, 3, 4, 5, 100, 95, 90, 2**64, 10, 14, 18]
    assert window(client, spec) == everything
    for off in range(len(everything)):  # windows that start and end inside different ranges
        for lim in (1, 2, 4, 7):
            assert window(client, spec, off, lim) == everything[off : off + lim], (off, lim)
    huge = describe(client, kind="ranges", source="1..10^15, -5..-1").json()
    assert huge["length"] == 10**15 + 5
    assert window(client, huge["spec"], 10**15 - 2, 4) == [10**15 - 1, 10**15, -5, -4]
    assert describe(client, kind="ranges", source="3..1").status_code == 422


# ---------------------------------------------------------------- formulas
def test_formula_tab(client):
    d = describe(client, kind="formula", expr="a(n) = n^2 + 1", start="0", stop="10^12").json()
    assert d["length"] == 10**12 + 1 and d["spec"]["expr"] == "n^2 + 1"
    assert window(client, d["spec"], 0, 5) == [1, 2, 5, 10, 17]
    assert window(client, d["spec"], 10**12 - 1, 10) == [(10**12 - 1) ** 2 + 1, 10**24 + 1]
    p = describe(client, kind="formula", expr="prime(n) * n.digit_sum", start="1", stop="6").json()
    assert window(client, p["spec"]) == [2, 6, 15, 28, 55, 78]
    for expr, stop, msg in (("n/2", "5", "1/2 is not a whole number"), ("is_prime(n)", "5", "yes/no"), ("sqrt(n)", "5", "decimal"),
                            ("12 // (n - 3)", "5", "a(3) is undefined: division by zero")):
        spec = describe(client, kind="formula", expr=expr, start="1", stop=stop).json()["spec"]
        r = client.post("/api/collections/window", json={"spec": spec, "limit": 10})
        assert r.status_code == 422 and msg in r.json()["error"], (expr, r.text)
    for expr, msg in (("a(n-1) + 1", "use Recurrence"), ("x + 1", "unknown name 'x'"), ("n +", "could not parse"), ("", "type a formula")):
        r = describe(client, kind="formula", expr=expr, start="1", stop="5")
        assert r.status_code == 422 and msg in r.json()["error"], (expr, r.text)
    assert describe(client, kind="formula", expr="n", start="5", stop="1").status_code == 422


# ---------------------------------------------------------------- recurrences
def test_recurrence_tab(client):
    d = describe(client, kind="recurrence", expr="a(n) = a(n-1) + a(n-2)", initial="0, 1", start="0", count="300").json()
    assert d["length"] == 300 and d["title"] == "a(n) = a(n-1) + a(n-2), from 0, 1"
    fib = [0, 1]
    while len(fib) < 300:
        fib.append(fib[-1] + fib[-2])
    assert window(client, d["spec"], 0, 300) == fib
    q = describe(client, kind="recurrence", expr="a(n - a(n-1)) + a(n - a(n-2))", initial=["1", "1"], start="1", count=20).json()
    assert window(client, q["spec"]) == [1, 1, 2, 3, 3, 4, 5, 5, 6, 6, 6, 8, 8, 8, 10, 9, 10, 11, 11, 12]
    stern = describe(client, kind="recurrence", expr="if n mod 2 == 0 then a(n/2) else a((n-1)/2) + a((n+1)/2)",
                     initial="0, 1", start="0", count="16").json()
    assert window(client, stern["spec"]) == [0, 1, 1, 2, 1, 3, 2, 3, 1, 4, 3, 5, 2, 5, 3, 4]
    fact = describe(client, kind="recurrence", expr="n * a(n-1)", initial="1", start="0", count="3").json()
    assert window(client, fact["spec"]) == [1, 1, 2]
    no_init = describe(client, kind="recurrence", expr="n^2", initial="", start="3", count="3").json()
    assert window(client, no_init["spec"]) == [9, 16, 25]


def test_recurrence_errors(client):
    cases = (
        ("a(n+1)", "1", "only earlier terms"),
        ("a(n-3)", "1", "comes before the first term"),
        ("a(n-1) / 2", "3", "a(1) = 3/2 is not a whole number"),
        ("a(n-1)^a(n-1)", "3", "too large"),
    )
    for expr, init, msg in cases:  # all terms are computed when the tab opens, so it says so straight away
        r = describe(client, kind="recurrence", expr=expr, initial=init, start="0", count="40")
        assert r.status_code == 422 and msg in r.json()["error"], (expr, r.text)
    for kw, msg in (({"count": "0"}, "from 1 to"), ({"count": "2000000"}, "from 1 to"), ({"initial": "1, x"}, "could not parse"),
                    ({"initial": "1/2"}, "whole number"), ({"expr": "b(n-1)"}, "unknown function 'b'")):
        spec = {"kind": "recurrence", "expr": "a(n-1) + 1", "initial": "1", "start": "0", "count": "10", **kw}
        r = client.post("/api/collections/describe", json={"spec": spec})
        assert r.status_code == 422 and msg in r.json()["error"], (kw, r.text)


def test_typed_tabs_work_with_statistics(client):
    spec = describe(client, kind="formula", expr="2*n + 1", start="1", stop="50").json()["spec"]
    r = client.post("/api/collections/stats", json={"spec": spec, "scope": "all", "props": ["is_prime"]}).json()
    assert r["scanned"] == 50
