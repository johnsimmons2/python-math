"""SQLite (WAL) store: property value cache, big-object ids, workspaces and settings.

Layout is property-columnar: ``prop_values`` is clustered by (prop_hash, obj_key), so reading
one property for a window of objects is a single B-tree range/point-lookup batch. Objects are
still presented to clients as documents (all properties of one object merged).

All writes go through one writer thread that batches rows into transactions. Reads use
per-thread connections. A bounded in-memory map holds recently written values so readers
never miss values that are queued but not yet committed.
"""

from __future__ import annotations

import json
import queue
import sqlite3
import threading
import time
from collections import OrderedDict
from pathlib import Path

from numlab.core.numbers import int_key, key_int, pack, unpack

SCHEMA = """
CREATE TABLE IF NOT EXISTS prop_defs (
    hash TEXT PRIMARY KEY,
    cls TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    scope TEXT NOT NULL,
    meta TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS prop_values (
    prop_hash TEXT NOT NULL,
    obj_key BLOB NOT NULL,
    value BLOB NOT NULL,
    PRIMARY KEY (prop_hash, obj_key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS big_objects (
    id TEXT PRIMARY KEY,
    cls TEXT NOT NULL,
    obj_key BLOB NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS seq_cache (
    spec_hash TEXT PRIMARY KEY,
    data BLOB NOT NULL,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_history (
    hid INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL,
    state TEXT NOT NULL,
    saved_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS prop_docs (
    cls TEXT NOT NULL,
    name TEXT NOT NULL,
    doc TEXT NOT NULL,
    updated_at REAL NOT NULL,
    PRIMARY KEY (cls, name)
);
CREATE TABLE IF NOT EXISTS prop_instances (
    cls TEXT NOT NULL,
    prop TEXT NOT NULL,
    domains TEXT NOT NULL,
    updated_at REAL NOT NULL,
    PRIMARY KEY (cls, prop)
);
CREATE TABLE IF NOT EXISTS formulas (
    name TEXT PRIMARY KEY,
    cls TEXT NOT NULL,
    def TEXT NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

_STOP = object()


class Store:
    def __init__(self, path: Path, recent_capacity: int = 500_000):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._local = threading.local()
        self._q: queue.Queue = queue.Queue()
        self._recent: OrderedDict = OrderedDict()
        self._recent_cap = recent_capacity
        self._recent_lock = threading.Lock()
        with self._connect() as c:
            c.executescript(SCHEMA)
        self._writer = threading.Thread(target=self._write_loop, name="store-writer", daemon=True)
        self._writer.start()

    # ------------------------------------------------------------------ connections
    def _connect(self) -> sqlite3.Connection:
        c = sqlite3.connect(self.path, timeout=30, check_same_thread=False)
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=NORMAL")
        c.execute("PRAGMA cache_size=-65536")  # 64 MB page cache
        c.execute("PRAGMA mmap_size=1073741824")
        return c

    def _conn(self) -> sqlite3.Connection:
        c = getattr(self._local, "conn", None)
        if c is None:
            c = self._connect()
            self._local.conn = c
        return c

    # ------------------------------------------------------------------ writer
    def _write_loop(self):
        conn = self._connect()
        while True:
            item = self._q.get()
            if item is _STOP:
                break
            batch = [item]
            deadline = time.monotonic() + 0.05
            while len(batch) < 5000:
                try:
                    nxt = self._q.get(timeout=max(0.0, deadline - time.monotonic()))
                except queue.Empty:
                    break
                if nxt is _STOP:
                    self._q.put(_STOP)
                    break
                batch.append(nxt)
            try:
                with conn:
                    for sql, rows, done in batch:
                        if rows:
                            conn.executemany(sql, rows)
            except Exception as e:  # keep the writer alive
                print(f"[numlab] store write failed: {e!r}")
            for _, _, done in batch:
                if done is not None:
                    done.set()
        conn.close()

    def _write(self, sql: str, rows: list, wait: bool = False):
        ev = threading.Event() if wait else None
        self._q.put((sql, rows, ev))
        if ev:
            ev.wait()

    def flush(self):
        self._write("SELECT 1 WHERE 0", [], wait=True)

    def close(self):
        self.flush()
        self._q.put(_STOP)
        self._writer.join(5)

    # ------------------------------------------------------------------ property values
    def put_values(self, rows: list[tuple[str, bytes, object]]):
        """rows: (prop_hash, obj_key, python_value)"""
        if not rows:
            return
        with self._recent_lock:
            for h, k, v in rows:
                self._recent[(h, k)] = v
                self._recent.move_to_end((h, k))
            while len(self._recent) > self._recent_cap:
                self._recent.popitem(last=False)
        self._write(
            "INSERT OR REPLACE INTO prop_values(prop_hash, obj_key, value) VALUES (?,?,?)",
            [(h, k, pack(v)) for h, k, v in rows],
        )

    def get_values(self, prop_hashes: list[str], keys: list[bytes]) -> dict[tuple[str, bytes], object]:
        out: dict[tuple[str, bytes], object] = {}
        missing: dict[str, list[bytes]] = {}
        with self._recent_lock:
            for h in prop_hashes:
                for k in keys:
                    v = self._recent.get((h, k), _STOP)
                    if v is _STOP:
                        missing.setdefault(h, []).append(k)
                    else:
                        out[(h, k)] = v
        c = self._conn()
        for h, ks in missing.items():
            for i in range(0, len(ks), 500):
                chunk = ks[i : i + 500]
                q = f"SELECT obj_key, value FROM prop_values WHERE prop_hash=? AND obj_key IN ({','.join('?' * len(chunk))})"
                for k, v in c.execute(q, [h, *chunk]):
                    out[(h, bytes(k))] = unpack(v)
        return out

    def count_values(self) -> int:
        return self._conn().execute("SELECT COUNT(*) FROM prop_values").fetchone()[0]

    # ------------------------------------------------------------------ prop defs
    def register_props(self, metas: list[dict]):
        now = time.time()
        self._write(
            "INSERT OR IGNORE INTO prop_defs(hash, cls, name, kind, scope, meta, created_at) VALUES (?,?,?,?,?,?,?)",
            [(m["hash"], m["cls"], m["name"], m["kind"], m["scope"], json.dumps(m), now) for m in metas],
        )

    # ------------------------------------------------------------------ big objects
    def put_big(self, obj_id: str, cls: str, n: int):
        self._write("INSERT OR IGNORE INTO big_objects(id, cls, obj_key) VALUES (?,?,?)", [(obj_id, cls, int_key(n))], wait=True)

    def get_big(self, obj_id: str) -> int | None:
        r = self._conn().execute("SELECT obj_key FROM big_objects WHERE id=?", (obj_id,)).fetchone()
        return key_int(bytes(r[0])) if r else None

    # ------------------------------------------------------------------ materialized sequences
    def get_seq(self, spec_hash: str):
        r = self._conn().execute("SELECT data FROM seq_cache WHERE spec_hash=?", (spec_hash,)).fetchone()
        return unpack(r[0]) if r else None

    def put_seq(self, spec_hash: str, data):
        self._write(
            "INSERT OR REPLACE INTO seq_cache(spec_hash, data, created_at) VALUES (?,?,?)",
            [(spec_hash, pack(data), time.time())],
            wait=True,
        )

    # ------------------------------------------------------------------ workspaces & settings
    def get_workspace(self, ws_id: str) -> dict | None:
        r = self._conn().execute("SELECT name, state, updated_at FROM workspaces WHERE id=?", (ws_id,)).fetchone()
        if not r:
            return None
        return {"id": ws_id, "name": r[0], "state": json.loads(r[1]), "updated_at": r[2]}

    HISTORY_KEEP = 200
    HISTORY_MIN_GAP = 30.0  # seconds between history snapshots of a workspace

    def put_workspace(self, ws_id: str, name: str, state: dict):
        """Save a workspace; the previous state is kept in history (at most one snapshot per
        HISTORY_MIN_GAP seconds, last HISTORY_KEEP kept) so a bad save can be undone."""
        prev = self.get_workspace(ws_id)
        if prev and prev["state"] and prev["state"] != state:
            last = self._conn().execute(
                "SELECT MAX(saved_at) FROM workspace_history WHERE id=?", (ws_id,)
            ).fetchone()[0]
            if last is None or time.time() - last >= self.HISTORY_MIN_GAP:
                self._write(
                    "INSERT INTO workspace_history(id, state, saved_at) VALUES (?,?,?)",
                    [(ws_id, json.dumps(prev["state"]), prev["updated_at"])],
                )
                self._write(
                    "DELETE FROM workspace_history WHERE id=? AND hid NOT IN "
                    "(SELECT hid FROM workspace_history WHERE id=? ORDER BY hid DESC LIMIT ?)",
                    [(ws_id, ws_id, self.HISTORY_KEEP)],
                )
        self._write(
            "INSERT OR REPLACE INTO workspaces(id, name, state, updated_at) VALUES (?,?,?,?)",
            [(ws_id, name, json.dumps(state), time.time())],
            wait=True,
        )

    def workspace_history(self, ws_id: str) -> list[dict]:
        rows = self._conn().execute(
            "SELECT hid, state, saved_at FROM workspace_history WHERE id=? ORDER BY hid DESC", (ws_id,)
        ).fetchall()
        out = []
        for hid, state, saved_at in rows:
            st = json.loads(state)
            panels = ((st.get("layout") or {}).get("panels") or {}).values()
            out.append({"hid": hid, "saved_at": saved_at, "titles": [p.get("title") for p in panels]})
        return out

    def restore_workspace(self, ws_id: str, hid: int) -> bool:
        r = self._conn().execute("SELECT state FROM workspace_history WHERE id=? AND hid=?", (ws_id, hid)).fetchone()
        if not r:
            return False
        self.put_workspace(ws_id, ws_id, json.loads(r[0]))
        return True

    def get_prop_doc(self, cls: str, name: str) -> tuple[dict, float] | None:
        r = self._conn().execute("SELECT doc, updated_at FROM prop_docs WHERE cls=? AND name=?", (cls, name)).fetchone()
        return (json.loads(r[0]), r[1]) if r else None

    def put_prop_doc(self, cls: str, name: str, doc: dict):
        if doc:
            self._write(
                "INSERT OR REPLACE INTO prop_docs(cls, name, doc, updated_at) VALUES (?,?,?,?)",
                [(cls, name, json.dumps(doc), time.time())],
                wait=True,
            )
        else:
            self._write("DELETE FROM prop_docs WHERE cls=? AND name=?", [(cls, name)], wait=True)

    def get_instances(self) -> dict[str, dict[str, dict]]:
        """Global parameter domains: {cls: {prop: {param: domain text}}}."""
        out: dict = {}
        for cls, prop, dom in self._conn().execute("SELECT cls, prop, domains FROM prop_instances ORDER BY prop"):
            out.setdefault(cls, {})[prop] = json.loads(dom)
        return out

    def put_instances(self, cls: str, prop: str, domains: dict):
        if domains:
            self._write("INSERT OR REPLACE INTO prop_instances(cls, prop, domains, updated_at) VALUES (?,?,?,?)",
                        [(cls, prop, json.dumps(domains), time.time())], wait=True)
        else:
            self._write("DELETE FROM prop_instances WHERE cls=? AND prop=?", [(cls, prop)], wait=True)

    def get_formulas(self) -> list[dict]:
        return [json.loads(r[0]) for r in self._conn().execute("SELECT def FROM formulas ORDER BY updated_at")]

    def put_formula(self, d: dict):
        self._write("INSERT OR REPLACE INTO formulas(name, cls, def, updated_at) VALUES (?,?,?,?)",
                    [(d["name"], d["cls"], json.dumps(d), time.time())], wait=True)

    def delete_formula(self, name: str):
        self._write("DELETE FROM formulas WHERE name=?", [(name,)], wait=True)

    def get_settings(self) -> dict:
        return {k: json.loads(v) for k, v in self._conn().execute("SELECT key, value FROM settings")}

    def put_settings(self, data: dict):
        self._write("INSERT OR REPLACE INTO settings(key, value) VALUES (?,?)", [(k, json.dumps(v)) for k, v in data.items()], wait=True)

    def delete_settings(self, keys: list[str]):
        self._write("DELETE FROM settings WHERE key=?", [(k,) for k in keys], wait=True)
