"""Settings persist across restarts (own module: apps share process-wide state, so run one at a time)."""

from fastapi.testclient import TestClient

from numlab.api.app import S, create_app

SMALL = {"interactive_workers": 1, "batch_workers": 1}


def test_settings_persist_across_restart(tmp_path):
    with TestClient(create_app(tmp_path, SMALL)) as c:
        assert S.sup.wait_ready()
        c.put("/api/settings", json={"params.max_domain_values": 7, "display.fraction_default": "fraction", "max_runtime": 9})
    with TestClient(create_app(tmp_path, SMALL)) as c:
        assert S.sup.wait_ready()
        vals = c.get("/api/settings").json()["values"]
        assert vals["params.max_domain_values"] == 7 and vals["display.fraction_default"] == "fraction"
        assert vals["engine.max_runtime"] == 9
        r = c.post("/api/domain/preview", json={"prop": "mod", "text": "[1,8]"})
        assert r.status_code == 422 and "limit is 7" in r.json()["error"]
        c.put("/api/settings", json={"params.max_domain_values": None})
    with TestClient(create_app(tmp_path, SMALL)) as c:
        assert S.sup.wait_ready()
        vals = c.get("/api/settings").json()["values"]
        assert vals["params.max_domain_values"] == 200 and vals["display.fraction_default"] == "fraction"


def test_every_setting_is_declared_at_startup():
    """In a fresh process, before anything is used (a lazily imported module would lose its saved values)."""
    import subprocess
    import sys

    code = ("import numlab.api.app; from numlab.modules import load_all; load_all(); from numlab.core import settings as s;"
            "print(' '.join(x['name'] for x in s.schema()))")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True).stdout.split()
    assert out == ["engine", "limits", "guards", "params", "display"]
