# Number Explorer — Architecture Plan

Name: **numlab**. The original `uni` code lives in `legacy/` and was ported into `backend/numlab/modules/`.

## Status (2026-11-25)

**Phases 0 and 1 are built.** Run `.\dev.ps1` and open http://localhost:5173.

### Decisions recorded from review
- **Formula syntax:** math-style. A LaTeX front end may be added later, but the canonical syntax stays the Lark grammar.
- **Raw-Python property cells:** wanted (Phase 2). They run in workers under the watchdog.
- **Target scale:** lists of millions of items and integers of arbitrary size. Refactor when limits are hit.
- **Delivery:** a browser tab on localhost.

### Deviations from the plan, found while building
- **Python 3.13 venv with pip, not uv.** uv isn't installed on this machine. The project still uses a standard `pyproject.toml`, so uv can adopt it later.
- **No primesieve.** It has no Windows wheel for 3.13. A numba segmented sieve (`store/primes.py`) replaces it. It sieves π(10⁹) = 50,847,534 primes in about 2 s across the batch pool.
- **CuPy needs `cupy-cuda12x[ctk]`.** The `[ctk]` extra brings the CUDA headers as pip wheels. It is verified on the RTX 5070 Ti. GPU *compute paths* are still Phase 3; Phase 1 only detects the GPU and smoke-tests it.
- **dockview** is used through the `dockview-react` package.
- **Compute jobs stream one property at a time, cheapest first.** If a job is killed, the worker has recorded which property was running, so the API marks only that property and its dependents as timed out. Everything else is retried, with at most 5 retries. Example: a 200-digit semiprime's factorization times out, but its digit sum and primality still arrive.

### What exists
- **backend/numlab:**
  - `engine/supervisor.py`: worker pools with a heartbeat watchdog, kill + respawn, cancellation and a memory cap.
  - `store/`: SQLite in WAL mode, property-columnar, with order-preserving bigint keys, plus dense prime blocks.
  - `core/`: the registry, wire/key encoding and the safe expression parser.
  - `modules/`: 47 integer properties and 13 sequences.
  - `api/`: REST and WebSocket.
- **frontend/src:**
  - dockview workspace with splits, autosaved to the DB;
  - launcher (list, range, sequence);
  - collection tab with comma-list, tiles and number-line views, highlight-by-property and paging;
  - inspector side tab (Ctrl+click opens another);
  - jobs drawer and engine settings, including watchdog test buttons.
- **Exploration features added after Phase 1:**
  - **Rules** (`frontend/src/views/rules.ts`): any number of highlight, grey-out and hide rules per tab. Highlights can set fill, text, underline, border and bold. The tab shows how many objects are hidden on the page and in the whole set.
  - **Navigation:** pan and zoom on the number line and on single-row tiles. Tiles can show property sub-tiles.
  - **Inspector:** hovering a property enlarges matching objects in the list. Ctrl+click opens a dialog that builds a with/without subset. That subset is a new `filter` collection kind, materialized by `api/scans.py` with parallel `scan_chunk` jobs.
  - **Statistics view:** summary, absent properties, numeric/boolean/category tables and charts, for the page or a sampled whole set.
- **Nested sub-tabs** (`frontend/src/panels/CollectionTab.tsx`):
  - Each collection tab hosts its own inner dock: a fixed "List" sub-tab plus inspector sub-tabs.
  - Sub-tabs can be split, tabbed, dragged, or maximized (⤢) to fill the tab.
  - The inner layout is saved in the tab's params.
  - Middle-click closes any tab or sub-tab.
- **Node graph view** (`frontend/src/views/graph/`):
  - Shows a bounded subset of nodes (default 150).
  - Connection rules are formulas in A and B (`frontend/src/formula/expr.ts`). This is a safe compiler with exact BigInt arithmetic. Each rule is directional, bidirectional or undirected, and can keep only the k nearest matches per node.
  - Layout: rows follow value order, connected nodes group together, and spacing is rotation-safe so nodes never overlap.
  - Navigation: rotate, pan and zoom with labels kept upright.
  - Nodes can be dragged. Dropped nodes are pushed clear of others and their positions are saved; "reset N moved" restores the automatic layout.
  - Hovering a connection explains it: the property values and every evaluated step, e.g. `3 < 4 is true (difference 1)`.
- **Comparison tabs:**
  - Right-click a tab → *Compare to* another tab.
  - Membership is exact: only in A (red), in both, and only in B (green).
  - A metadata diff compares the sampled statistics of both sides.
  - Any of these sets (∩, △, A−B, B−A, ∪) opens as an ordinary tab through the `setop` collection kind.
- **Property documentation:**
  - Every property has a summary, meaning, calculation, notes and OEIS reference. Defaults are in `modules/integer_docs.py`, and your edits are stored in `prop_docs`.
  - Hovering a property name for 1.5 s shows a preview card. Its ✎ opens an "edit property" tab, which also shows the definition code (read-only), dependencies and "used by".
- **Statistics grouping:** clicking a property row shows every distinct value with its objects (`/api/collections/groupby`). Each group can open as a tab.
- **Graph physics** (`views/graph/physics.ts`, d3-force):
  1. Several deterministic starting arrangements are each settled.
  2. The one with the fewest edge crossings is kept.
  3. A neighbour-swap pass untangles it further.
  4. The result animates into place.
  - Cycles are pulled together, and the "value order" slider sets how strongly nodes keep their value rows.
  - Dragging runs the live simulation.
  - Hovering a connection colours its A node red and its B node green.
- **Phase 2: formulas (done 2026-11-25):**
  - **Engine.** User-defined properties are math formulas (`core/formula.py`: Lark grammar compiled to closures, exact integers, `x.prop`, any property usable as a function on another number) or Python cells. Python cells run only in workers, under the watchdog.
  - **Scope.** A formula belongs to its tab (internal name `name@tab`) until **Apply all** promotes it to global. Version hashes exclude name and scope, so promoting reuses every cached value. Dependent formulas are retargeted, deletion is blocked while something uses it, and cycles are rejected.
  - **Workers.** Jobs carry the definitions of any formula properties they need, so new formulas work without restarting anything.
  - **UI.** The inspector has **+ formula** (live preview, inferred type), plus Edit / Apply all / delete for formulas. There is a **Table** view with a column picker, sorting and "+ formula column".
  - **Tab metrics** sit under the toolbar: count, share, sum, mean, min or max of a formula over the set, with an optional condition.
  - Tab references to properties are fixed up automatically when a formula is promoted.
- **OEIS data is installed**: 401,974 sequences. `tests/test_oeis_real.py` checks the ranking against the real data and skips when it isn't installed.
- **Layout safety:**
  - Every panel has an error boundary.
  - Autosave pauses after any uncaught error.
  - The backend keeps up to 200 earlier layouts, at most one snapshot per 30 s. They are restorable from ⚙ → Layout history.
- **Tests:** `backend/tests`, 40 tests (33 plus 7 that need the real OEIS data). They cover the watchdog kill, timeout blame, caching, sieve correctness and known values from number theory.

---

## 1. What the product is

A local web app for exploring mathematical objects such as integers, rationals, arbitrary-precision
reals, matrices, polynomials, sequences and trees. It has:

- **A docked, splittable tab workspace.** You can open any number of tabs and split panes horizontally or
  vertically. You can drag tabs between panes. The layout is saved and restored.
- **Collections in a tab.** Each tab explores one *collection*: an explicit list, a range, a named sequence,
  a filtered formula ("n ≤ 10⁶ where isprime(n) and n mod 4 = 1") or a generated tree.
- **Context-aware view modes.** The modes depend on the collection's shape. A list can show as CSV text,
  tiles, a number line, a table, a scatter plot, an Ulam spiral or a mod-n wheel. A tree can show as an
  outline or a node-link diagram. A matrix can show as a grid or a heatmap.
- **An inspector side panel.** Click an object to open it. The panel shows every computed property of
  that object. Press **+** to add a formula where `x` is the object.
- **Tab-scoped formulas that can be promoted.** A formula you add applies at once to every object in
  *that tab only*. **Apply all** promotes it to a global property of the object class, for example every
  Integer everywhere.
- **Tab-level data points.** These are aggregates and derived series over the tab's collection: count,
  sum, mean, gaps, ratios and running products.
- **A persistent cache of everything computed.** New tabs, reopened workspaces and formula-generated
  collections reuse values that were already computed.
- **A backend that never locks up.** Many jobs run at once. Any job that reports no progress for 30 s
  (configurable) is killed, and the rest of the app carries on.

---

## 2. System overview

```
┌──────────────────────────── Browser (React + TS) ────────────────────────────┐
│  dockview layout ─ tabs/splits ─ view registry ─ inspector ─ formula editor  │
│  TanStack Query (REST cache)   Zustand (workspace state)   WebSocket client  │
└───────────────▲──────────────────────────────────────────────▲───────────────┘
                │ REST (CRUD, windowed reads)                  │ WS (job progress,
                │                                              │     streamed values)
┌───────────────┴──────────── API process (FastAPI, asyncio) ──┴───────────────┐
│  Never computes anything heavy. It resolves requests from the cache and      │
│  submits the rest to the Job Supervisor.                                     │
│                                                                              │
│  ┌─────────────┐  ┌──────────────────┐  ┌─────────────────────────────────┐  │
│  │ Registry    │  │ Formula compiler │  │ Job Supervisor                  │  │
│  │ classes,    │  │ parse → AST →    │  │  priority queues, per-job       │  │
│  │ props, gens,│  │ scalar / vector  │  │  heartbeat watchdog, kill +     │  │
│  │ views meta  │  │ / GPU plans      │  │  respawn, cancellation          │  │
│  └─────────────┘  └──────────────────┘  └──────┬──────────┬──────────┬────┘  │
│  ┌──────────────────────────────────────┐      │          │          │       │
│  │ Store: single writer thread + read   │◄─────┘ results  │          │       │
│  │ pool; in-memory LRU over SQLite      │                 │          │       │
│  └──────────────┬───────────────────────┘                 │          │       │
└─────────────────┼─────────────────────────────────────────┼──────────┼───────┘
                  │                                         │          │
        ┌─────────▼──────────┐   ┌──────────────────────────▼─┐  ┌─────▼───────┐
        │ data/numlab.db     │   │ CPU worker processes       │  │ GPU worker  │
        │ (SQLite, WAL)      │   │  interactive pool (2–4)    │  │ (1 process, │
        │ data/seq/*.npy     │   │  batch pool (N-2 cores)    │  │  owns CUDA) │
        │ (dense sequences)  │   │  gmpy2/flint/sympy/numba   │  │  CuPy       │
        └────────────────────┘   └────────────────────────────┘  └─────────────┘
```

**Rule:** the API process does I/O and orchestration only. All math runs in worker *processes*.
Python threads cannot be killed safely, and a C call such as a huge factorial ignores Python-level
interrupts. Killing a process is the only reliable way to stop runaway work, especially on Windows.

---

## 3. Technology choices

| Concern | Choice | Why |
|---|---|---|
| Python env | **uv**, pinned to Python **3.13** at first | 3.14.2 is installed, but check wheels for CuPy, numba, python-flint and gmpy2 on 3.14 first (Phase 0 spike). Move up when they all have wheels. |
| Web API | **FastAPI + uvicorn** | Async, typed (pydantic), native WebSocket. |
| Exact integers | Python `int` + **gmpy2** / **python-flint** | flint gives fast factoring (`fmpz.factor`), exact matrices (`fmpz_mat`, `fmpq_mat`) and rigorous reals (`arb`). |
| Primes | **primesieve** (Python bindings) | Multithreaded sieve, nth-prime and prime counting. It replaces the hand-rolled sieves and the `primes.pkl` approach. |
| Arbitrary precision reals | **mpmath** (+ flint `arb`) | Configurable precision and scientific notation. |
| Symbolic | **sympy** (already used) | Number-theory helpers, polynomials, pretty LaTeX. |
| CPU vector / JIT | **NumPy + numba** | int64 or float64 kernels over large ranges, such as digit sums, mod, gcd and sieves. |
| GPU | **CuPy** in a dedicated worker | The RTX 5070 Ti is Blackwell (sm_120), so it needs CUDA ≥ 12.8 builds. GPU work covers int64/float64 vector work and large dense linear algebra. Big ints never go on the GPU. |
| Linear algebra | NumPy/SciPy (float), flint/sympy (exact), CuPy (large float) | Pick per matrix type and size. |
| Formula parsing | **Lark** grammar → own AST | Safe, math-style syntax (`x mod 4`, `x^2`, `n!`) with no `eval`. |
| DB | **SQLite (WAL)**, see §6 | Embedded, zero-ops, fast, single file. |
| Frontend | **React + TypeScript + Vite** | Conventional and easy to extend. |
| Docking / split tabs | **dockview** | Tabs, horizontal and vertical splits, drag-and-drop and layout serialization out of the box. |
| Data fetching | TanStack Query + TanStack Virtual | Windowed fetching and virtualized rendering of huge lists. |
| Visuals | D3 (scales, hierarchy) + SVG for small N, **canvas / PixiJS** for large N | A 1M-point Ulam spiral needs canvas or WebGL. |
| Math display | KaTeX | Shows formulas and property values in proper math notation. |
| Formula editor | CodeMirror 6 + custom language | Autocompletes property and function names and highlights errors inline. |
| Desktop wrapper | None at first (browser on `localhost`) | Tauri can come later if you want a window of its own. |

---

## 4. Domain model

### 4.1 Object classes
An **ObjectClass** is a plugin that defines:

- `name` (`integer`, `rational`, `real`, `complex`, `matrix`, `vector`, `polynomial`, `permutation`, …).
- `encode_key(obj) -> bytes`, a canonical, **order-preserving** key used for storage and range scans.
- `to_wire(obj)` / `from_wire(json)` for JSON transport (see §8 on big numbers).
- `parse(text)` for input (`1e100`, `2^127-1`, `100!`, `[[1,2],[3,4]]`).
- The view modes it supports and its default inspector layout.

### 4.2 Properties
A **PropertyDef** is a named function of one object:

```
id, class, name, kind ∈ {builtin, formula, python}, source, deps[], result_type,
cost ∈ {trivial, cheap, moderate, expensive}, domain_guard (optional predicate),
scope ∈ {global, tab:<id>}, version_hash
```

- **`version_hash`** hashes the source, the deps' hashes and the module version. Cached values are keyed
  by this hash, never by name. Editing a formula therefore produces new values automatically, and
  promoting a tab formula to global reuses every value already computed.
- **deps** form a DAG. `euler_phi`, `sigma` and `is_squarefree` all depend on `factorization`, so that is
  computed once and cached.
- **domain_guard** scopes a property to a subset of the class, for example "only where `isprime(x)`".
- Built-ins are declared in Python modules:

```python
@prop("integer", cost="moderate", deps=["factorization"])
def euler_phi(n: int, f: Factorization) -> int: ...

@prop("integer", cost="trivial", vector=kernels.digit_sum_i64)   # optional numba / CuPy path
def digit_sum(n: int) -> int: ...
```

### 4.3 Collections (what a tab shows)
A **CollectionSpec** is a declarative recipe. It is hashed, so the same recipe reuses the same materialized
result:

| kind | example |
|---|---|
| `explicit` | `2, 3, 5, 7, 1e30+57` |
| `range` | `1 .. 10^6 step 1` |
| `sequence` | `primes`, `fibonacci`, `catalan`, `collatz(27)`; built-in generators |
| `filter` | `x in 1..10^7 where isprime(x) and x mod 4 == 1` |
| `map` | `p^2 + 1 for p in primes[:1000]` |
| `tree` | root `1`, `children(x) = [2x, (x-1)/3 if integral and odd]` (Collatz tree), depth ≤ 20 |
| `matrix` | a single object or a list of matrices |

Collections are **lazy and windowed**. The UI only asks for `offset..offset+limit`, and the server
materializes and caches keys in chunks. Filters over large ranges run as batch jobs that stream matches
in as they are found.

### 4.4 Workspace / tabs
```
Workspace { id, name, layout (dockview JSON), tabs[] }
Tab { id, collection_spec, view_mode, view_options, overlay_props[] (tab-scoped PropertyDefs),
      tab_metrics[] (aggregates), visible_columns[], selection, inspector_state }
```
The workspace autosaves (debounced) to the DB, and named saves are snapshots of it.

---

## 5. The tab-overlay → "Apply all" model

1. You click `97` in a primes tab. The inspector opens a sub-tab beside it and lists all global
   properties of `integer` plus any tab-scoped ones.
2. You press **+** and type `x mod 4`. The server compiles it, checks types and creates a
   `PropertyDef(scope=tab:T1)`.
3. The value for `97` returns at once. Values for the **visible window** of tab T1 compute next, then the
   rest of T1 fills in the background at low priority.
4. Other tabs don't see it, because their property list is `global ∪ own overlay`.
5. **Apply all** changes the scope to `global`. The values are keyed by `version_hash`, not by scope,
   so nothing is recomputed. Every tab now lists the property and computes it lazily when a view needs it.
6. **Name collisions:** a tab-scoped property shadows a global one with the same name and shows a
   marker. Promoting it asks you to rename it or replace the global one.

Formulas can refer to other properties and to collection context:

| symbol | meaning |
|---|---|
| `x` | the object |
| `phi(x)`, `x.phi` | another property or function |
| `i` | index in the collection |
| `prev`, `next` | neighbours in the collection (e.g. prime gap = `next - x`) |
| `parent`, `children`, `depth` | tree context |

Context-dependent formulas are tagged **collection-relative**. They are cached per collection hash, not
per object, so they cannot be applied globally as-is. The UI explains this when you try.

**Tab metrics** are aggregates over the collection, such as `count()`, `mean(x.phi / x)`,
`max(next - x)` and `count(where x mod 4 == 1) / count()`. They appear in a tab header strip and
update as the background fill progresses.

---

## 6. Database choice

**Recommendation: SQLite in WAL mode, with a property-columnar layout, behind a `Store` interface.**
Large dense numeric sequences go into memory-mapped `.npy` files.

| Option | Verdict |
|---|---|
| **MongoDB** | Natural "add a field to the document", but it needs a server running on Windows. Its numbers are int64 or Decimal128 (34 digits), so big integers would be strings anyway and lose numeric range queries. Updating millions of documents on "Apply all" is heavy. **Not recommended.** |
| **SQLite (WAL)** | Embedded, single file, ships with Python. Concurrent readers with one writer suits our "workers compute, one writer persists" design. `WITHOUT ROWID` tables clustered by `(property, key)` make range reads a single B-tree scan. **Recommended.** |
| DuckDB | Excellent for analytics ("all n < 10⁸ where …"), but it's built for bulk loads, not many small writes, and only one process can write. **Add later** as a read-side query engine. It can attach the SQLite file directly. |
| LMDB / RocksDB | Very fast KV, but you would hand-roll everything (queries, schema). Overkill. |
| TinyDB / JSON files | Too slow beyond ~10⁵ values. |

### Why "documents" are still the mental model
`GET /objects/integer/97` returns a **document** that merges every property value for 97. "Adding a
field" means inserting a PropertyDef. Values appear as they are computed, with no schema migration and no
rewriting of existing rows. The physical layout stores one property at a time across many objects.
That suits this workload, because views almost always want *one or a few properties over many objects*.

### Schema sketch
```sql
prop_defs(id PK, class, name, kind, source, deps JSON, result_type, cost,
          domain_guard, scope, version_hash UNIQUE, created_at, module_version)

prop_values(prop_hash, obj_key BLOB, value BLOB,          -- msgpack-encoded value
            PRIMARY KEY (prop_hash, obj_key)) WITHOUT ROWID;

collections(spec_hash PK, spec JSON, status, length NULL, materialized_upto)
collection_keys(spec_hash, idx, obj_key, PRIMARY KEY (spec_hash, idx)) WITHOUT ROWID;

dense_sequences(name PK, dtype, path, upto, count)       -- e.g. primes ≤ 1e10 as uint64 .npy

workspaces(id PK, name, layout JSON, updated_at)
tabs(id PK, workspace_id, spec_hash, state JSON)
settings(key PK, value JSON)                               -- timeouts, pool sizes, precision, …
```

- **Order-preserving key encoding for big ints.** The key is a sign byte, then the magnitude length
  (inverted for negatives), then the big-endian magnitude bytes. `BETWEEN` range scans then work for
  10⁵⁰⁰ just as they do for 7.
- **Single writer.** Workers send result batches back over pipes. One writer thread commits in batches
  (thousands of rows per transaction). Readers use separate connections, and workers may open
  read-only connections to fetch dependency values.
- **Cost-aware persistence.** Everything is cacheable, and the policy is configurable. By default:
  - `trivial` properties (`x mod 4`, parity): computed vectorized on read, **not stored**. Recomputing
    10⁶ of them takes about a millisecond, while reading them back takes far longer.
  - `cheap` and above: persisted.
  - Results that are themselves huge (e.g. the digits of (10⁶)!): stored once, by hash, in a blob
    table, with the value row holding a reference.
- **Dense sequences.** "Primes up to 10¹⁰" means about 455M primes. That's a 3.6 GB uint64 file, which
  is fine as a memory-mapped `.npy` and absurd as SQLite rows or a pickle. primesieve generates it in
  chunks, and the file is indexed by prime count, so `primes[i]` and range lookups are O(1) / O(log n).

---

## 7. Concurrency, timeouts and the job system

### Job lifecycle
```
request ─► API: cache lookup ─► all hits? ── yes ─► respond immediately
                               └─ no ─► split misses into chunks ─► Job(priority, tab_id)
                                         │
             WS: progress / partial values ◄── Supervisor ──► worker process (ctx.tick(...))
```

- **Two CPU pools plus one GPU worker.**
  - The *interactive* pool (2–4 processes) handles inspector clicks and the visible window.
  - The *batch* pool (cores − 2) handles background fill, big filters and sweeps.
  - The *GPU worker* is a single process that owns the CUDA context and runs vectorizable jobs above a
    size threshold.
  A long batch job can therefore never starve a click in another tab.
- **Custom supervisor, not `ProcessPoolExecutor`.** That executor can't kill a single task without
  breaking the pool. The supervisor holds `multiprocessing.Process` workers, each with a pipe and a
  shared-memory heartbeat slot. On Windows, workers are spawned and kept warm because imports take time.
- **Heartbeat watchdog.**
  - Compute code calls `ctx.tick(done, total)` inside loops, and chunked jobs tick automatically between
    chunks.
  - A watchdog thread checks each busy worker's last heartbeat. After `inactivity_timeout` (default
    **30 s**, configurable globally and per request), it **terminates the process**, marks the job
    `failed: no progress`, respawns a worker and notifies the tab.
  - Optional limits: a hard `max_runtime`, and a per-worker memory cap using a Windows Job Object
    through `pywin32`/`psutil`, so a runaway allocation dies alone instead of swapping the machine.
  - A stack overflow or `RecursionError` in a worker kills only that worker, and it is respawned.
- **Pre-flight cost guards.** Some third-party C calls such as `gmpy2.fac(10**9)` can't tick. Before
  running one, cheap estimators run first, for example the digit count via log-gamma for factorials and
  the bit size for factoring. Requests over a threshold ask "this will produce ~8.5 billion digits, run
  anyway?" instead of starting the job. (`100!` itself is only 158 digits and takes microseconds. The
  guards are for things like `(10^9)!` or factoring a 300-digit semiprime.)
- **Cancellation.** Closing a tab or changing its collection cancels its pending jobs. Running jobs get
  a cooperative cancel flag and are killed if they ignore it.
- **CPU vs GPU dispatch.**
  - Int64 or float64 vectorizable work over ≥ ~10⁶ elements goes to the GPU when a CuPy kernel exists.
  - Otherwise it goes to numba-parallel work on the batch pool.
  - Big-int and symbolic work runs on the CPU, per element, chunked across processes.
  - Each worker uses either process-level parallelism or numba threads, never both, so cores are not
    oversubscribed.

---

## 8. Big numbers and scientific notation

- **Input.** `1e100` is the *exact* integer 10¹⁰⁰, never a float, whenever the mantissa × 10^exp is
  integral. `1.5e3` is 1500. `6.02e-23` is a real at the current precision. `2^127-1`, `100!`,
  `10^^3` (tetration, guarded) and `0x…` are also accepted.
- **Wire format.** JSON numbers are only safe up to 2⁵³, so values travel as tagged objects:
  `{"t":"int","v":"9332621544…"}`, `{"t":"real","m":"1.2345…","e":-23,"prec":256}`,
  `{"t":"rat","n":"…","d":"…"}`. Small ints may travel as plain numbers. msgpack over WS can come later
  if it's needed for throughput.
- **Display.** One `<NumberView>` component handles every number:
  - Below ~20 digits it shows the number in full.
  - Larger numbers show as `9.33262154 × 10¹⁵⁷ (158 digits)`, and you can click to expand, copy or
    see the digits paginated.
  - Reals show their precision, and `arb` values can show their error radius.
- **Precision.** The default working precision for reals is configurable (e.g. 256 bits) and can be
  overridden per tab.

---

## 9. Formula language

- **Syntax.** Math-style, parsed by a Lark grammar. It supports `+ - * / // ^ mod !`, comparisons,
  `and / or / not`, `if … then … else …`, function calls, `x.prop`, list literals and comprehensions for
  collections (`p^2 + 1 for p in primes where p < 1000`).
- **Compile targets.** Each formula AST is compiled to up to three plans:
  1. **scalar:** exact Python/gmpy2 per object. This always exists.
  2. **vector:** NumPy/numba over int64/float64 arrays. Used when every op is vectorizable and the
     values fit.
  3. **gpu:** CuPy. Same conditions as vector, for large N.
  The planner falls back automatically. For example, `x^2` on numbers > 3·10⁹ overflows int64, so it
  falls back to scalar.
- **Safety.** There's no `eval` of user text, because the AST only maps to registered functions. An
  optional **"Python cell"** property kind runs arbitrary code you write in a worker (this is a local,
  single-user tool). It is clearly labeled and still bound by the watchdog.
- **Introspection.** The editor autocompletes every function and property, shows the inferred result type
  and cost, and previews the value for the selected object as you type.

---

## 10. Frontend structure

```
┌ toolbar: [workspace ▾] [+ new tab ▾ list | range | sequence | formula | tree | matrix]  ⚙ jobs(3) ┐
├──────────────────────────────────────┬────────────────────────────────────────────────────────────┤
│ [Primes ≤ 10⁶ ×] [Collatz tree ×]    │ [Inspector: 97 ×] [Matrix A ×]                             │
│ view: ( CSV | tiles | line | table ) │ 97                                    integer · prime      │
│ metrics: count 78,498 · mean gap …   │ ─────────────────────────────────────────────────────────  │
│                                      │ factorization   97                                         │
│ ○──●──●──○──●──○──●──○──○──○──●──    │ phi             96                                         │
│ 0  2  3  4  5  6  7  8  9 10 11      │ digit_root      7                                          │
│                                      │ x mod 4  [tab]  1                            [Apply all]   │
│                                      │ [+ add formula]                                            │
└──────────────────────────────────────┴────────────────────────────────────────────────────────────┘
```

- **The layout is a dockview** with tabs and arbitrary splits. Inspectors open as tabs docked beside their
  source tab by default, and you can drag them anywhere.
- **View registry.** Each view declares the collection shapes and classes it accepts (`list<integer>`,
  `tree<*>`, `matrix<real>`, …) plus its options schema. The view picker shows only the views that fit.
  Most new modules then need **no frontend code**, because they add properties and generators that
  existing views already render. A module only ships a view when it needs a new visual.
- **Rendering by size.** SVG is used below ~5k elements. Canvas or WebGL is used above that. Lists and
  tables are virtualized.
- **Live jobs.** A jobs drawer shows running jobs with progress, ETA, the owning tab and a cancel button.
  Timed-out jobs appear in red with "retry with longer timeout".
- **Folders.** `src/layout`, `src/views/<name>`, `src/inspector`, `src/formula`, `src/api`,
  `src/components/NumberView`.

---

## 11. Extensibility: modules

```
backend/numlab/modules/
  number_theory/      # factorization, phi, sigma, is_perfect, … (ported from uni/)
  sequences/          # primes, fibonacci, lucas, catalan, collatz, partitions
  linear_algebra/     # matrix/vector classes, det, rank, rref, eigen, charpoly
  trees/              # collatz tree, Stern–Brocot, Calkin–Wilf, factor trees
  combinatorics/      # binomial, permutations, partitions
```

- A module is a Python package that registers classes, properties, generators and functions with
  decorators. The server discovers modules at startup and hot-reloads them in dev mode.
- Changing a built-in's code bumps its `module_version`, which changes its `version_hash`. Stale cached
  values are then ignored and garbage-collected later.
- Each module has its own tests, comparing against known values such as OEIS terms.

---

## 12. Porting the legacy `uni` code

The concepts carry over: `Uniton` becomes the `integer` class plus a set of properties. Several things
change in the port:

- **Eager to lazy.** `Uniton.__init__` computes ~40 properties up front. Each becomes its own lazily
  computed `@prop`.
- **O(n) lists.**
  - `proper_divisors` and `relative_primes` loop over every number below n. They become
    factorization-based divisor generation and a computed φ.
  - `primes_less_than` returns lists of up to n entries. It becomes a count, with the full list
    available as a separate on-demand collection.
- **List membership.** `is_twin_prime` does `x in PRIME_NUMBERS` on a list, which is O(n). It becomes a
  primality test.
- **Bugs to fix.**
  - `i_deficiency = abundancy` is identical to `i_abundancy`. It is probably meant to be negated.
  - In `uu.query`, the `gte`/`lte`/`eq` checks are inverted: they return `False` exactly when the
    condition holds.
- **Primes.** `primes.txt` (5.9 MB, tracked in git) and `primes.pkl` move out of git into
  primesieve-generated dense sequence files under `data/`.
- **Working tree.** The uncommitted changes in `__main__.py` and `worker.py` should be committed (or
  stashed) as the "legacy" snapshot before the restructure.

---

## 13. Repository layout

```
python-math/
  backend/
    pyproject.toml            # uv-managed
    numlab/
      api/                    # FastAPI routers, WS hub, schemas
      core/                   # classes, property registry, collections, formula/ (grammar, planner)
      engine/                 # supervisor, workers, watchdog, gpu worker, estimators
      store/                  # sqlite store, key encoding, dense sequences, LRU
      modules/                # pluggable math
      settings.py
    tests/
  frontend/
    package.json              # Vite + React + TS
    src/...
  legacy/                     # the original uni/ code, kept for reference until fully ported
  data/                       # gitignored: numlab.db, seq/*.npy, blobs/
  docs/ARCHITECTURE.md
  dev.ps1                     # starts backend + frontend together
```

---

## 14. Roadmap

| Phase | Goal | Done when |
|---|---|---|
| **0. Foundations** | Restructure the repo, set up uv + Vite and a wheel/GPU spike (CuPy on sm_120, numba, flint on the chosen Python) | `dev.ps1` serves a blank docked UI, and `/health` reports CPU count + GPU name |
| **1. Walking skeleton** | Supervisor with heartbeat kill, SQLite store, `integer` class with ~15 ported properties, `explicit`/`range`/`primes` collections, CSV/tiles/number-line views, inspector, split tabs | You can open two primes tabs side by side, click a number and see its properties. A deliberately hung job is killed at 30 s while other tabs stay responsive. |
| **2. Formulas** | Grammar, scalar plan, tab-scoped properties, Apply all, table view, tab metrics, workspace save/restore, **OEIS lookup and import (§14.1, after the feasibility decisions there)** | `x mod 4` added in one tab doesn't appear in another until Apply all. A reload restores everything from cache. |
| **3. Scale** | Vector and GPU plans, primesieve dense store, batch pool, background fill, filter collections over 10⁸+, canvas views (Ulam spiral) | "primes ≤ 10⁹ where x mod 4 == 1" streams results, and a second run is near-instant |
| **4. More objects** | rational / real / complex, matrices and linear algebra, polynomials, trees and tree views | You can explore a Collatz tree, and inspecting a matrix shows det, rank and eigenvalues |
| **5. Polish** | Plots and histograms, export (CSV/Parquet), module hot reload, DuckDB analytics, optional Tauri shell | — |

---

### 14.1 Phase 2 addition: OEIS lookup and import (feasibility reviewed 2026-11-25)

**Goal.**
- A **"Find in OEIS"** button on a collection tab reports which known sequences contain the tab's terms.
- Results are cached, so the same terms are never looked up twice.
- A **tab can be created directly from an OEIS A-number or link** (e.g. `A006577` or `https://oeis.org/A006577`).

**What the review found.** These facts were read from oeis.org on 2026-11-25: robots.txt, the hints page, the JSON format wiki, the EULA and the Download wiki.

- *JSON search exists.* `https://oeis.org/search?q=1,2,3,6,11&fmt=json` returns a **bare JSON array** of entries.
  - Each entry has `number`, `name`, `data`, `offset`, `keyword`, `formula`, `comment`, `xref` and more.
  - `data` holds the terms as one comma-separated string.
  - `q=id:A006577` returns a single entry.
  - Pagination, page size and result caps are **not documented**.
- *Matching semantics.* A plain comma list matches only **consecutive** terms. `subseq:` matches terms in order but not necessarily adjacent. `signed:` and `seq:` control how signs are treated. OEIS recommends entering about 6 terms, starting from the second term, and removing common factors first.
- **Blocker for the naive design.** robots.txt has `User-Agent: *` → `Disallow: /search` and `Crawl-Delay: 10`. The JSON search endpoint is under `/search`, so an app that calls it automatically goes against the site's stated robots policy. Nothing on the pages exempts API use, and no rate limits are published. *Calling `/search` from the app is therefore not the plan.*
- *Allowed paths.* Sequence pages (`/A006577`) and b-files (`/A006577/b006577.txt`, a "Table of n, a(n)") are **not** disallowed. Crawl-Delay 10 still applies (seconds, by convention). The b-file format has not been verified yet.
- *Bulk data is offered for download.*
  - `https://oeis.org/stripped.gz` has one sequence per line: the A-number, then comma-separated terms. It is about 61 MB unzipped.
  - `https://oeis.org/names.gz` has one name per line. It is about 31 MB unzipped.
  - The GitHub repo `oeis/oeisdata` holds the full content plus incremental updates.
  - How often the gz files are refreshed is **not stated**. The headers shown on the wiki dated from 2023.
- *License.*
  - OEIS data is **CC BY-SA 4.0**.
  - Attribution must credit *The On-Line Encyclopedia of Integer Sequences* and link to `https://oeis.org/` or the specific sequence, for example `https://oeis.org/A000108`.
  - OEIS can change the EULA without notice.

**Proposed design, based on those findings.**
1. **Local index instead of live search.**
   - On first use, the app asks you before downloading `stripped.gz` and `names.gz`, showing their size and source. They are stored under `data/oeis/` and refreshed on demand, at most monthly. The OEIS gzips' refresh schedule isn't published; switching to `oeisdata` is a possible improvement later.
   - A local index is built over about 400k sequences, for example an n-gram index of consecutive 3-term windows mapping to sequence and position.
   - Lookups then run entirely offline in a batch-pool job. They support *consecutive* matching (the OEIS default), *subsequence* matching, matching after removing common factors, and an option to ignore signs.
2. **Result cache.** Matches are keyed by a hash of the normalized term list plus the match mode and the index version, and stored in SQLite. This makes repeat lookups instant and costs nothing at oeis.org.
3. **Sequence details on demand only.**
   - When you open a match, the name comes from `names.gz`.
   - Only an explicit "fetch more terms" action downloads the b-file from the allowed path. At most one request goes out every 10 s, with a descriptive User-Agent, and every file is cached forever.
   - No requests are made to `/search`.
4. **Tab from an A-number.** This adds a new `oeis` collection kind (`{kind: "oeis", id: "A006577"}`).
   - Terms come from the local `stripped` data, or from the b-file once fetched.
   - The tab title links to `https://oeis.org/A006577` with the required attribution.
   - Each term is an ordinary `integer` object, so every view and property works on it.
5. **UI.**
   - "Find in OEIS" sends the current page's terms, or the first N terms of the set.
   - The results list shows the A-number, name and a match preview with the matching terms highlighted, plus an "open as tab" button.
   - The comparison view gains "compare with A######".
   - Property docs already store an OEIS reference per property. Those links become clickable imports.

**Decision (2026-11-25):**
- Offline only: the app makes **no calls to the OEIS search/API**.
- The local bulk download is approved. It is a single fetch of the published `stripped.gz` / `names.gz` files, which `robots.txt` does not disallow, run only when you ask for it or approve a refresh.
- Extra terms come from the downloaded data only. If more are wanted later, use the `oeisdata` repository rather than per-sequence b-file requests.

**Why it is small.** `stripped.gz` holds only each sequence's *data line*, the first few dozen terms that OEIS stores in its `data` field (a few hundred characters). It leaves out comments, formulas, programs, references and long b-file term lists. About 400k sequences × roughly 150 bytes ≈ 60 MB uncompressed, and the gzip is several times smaller. That data line is exactly what OEIS's own search matches against, so it is enough for lookup. The full content, with b-files of up to tens of thousands of terms per sequence, is much larger and lives in `oeisdata`. Its size is unverified.

**Implemented (2026-11-25).** This lives in `backend/numlab/oeis.py`, `panels/OeisPanel.tsx` and the OEIS sub-tab on every collection tab.
- **Install.** An explicit in-app button downloads `stripped.gz` and `names.gz`. Parsing produces `data/oeis/oeis.db` (terms and names) and a sorted, memory-mapped index of 3-term windows (`idx_h/s/p.npy`).
- **Matching a long set against short stored prefixes.** A 10,000-item set can only be checked against the terms OEIS stores, so:
  1. *Candidates:* the first 400 three-term windows of the set vote for (sequence, alignment) pairs. Windows hitting more than 3,000 sequences, such as 1,2,3, are skipped.
  2. *Verification:*
     - *aligned:* the overlapping terms agree in order (or a long run agrees, then the first difference is reported);
     - *value range:* for strictly increasing sequences, the set is compared within OEIS's stored value range (same values / subset / superset).
  3. *Score:* each agreeing term is weighted by log₁₀(|t|+2), so specific terms count more. Mismatches are penalised; full agreement and direct (untransformed) matches get a bonus.
  4. *Coverage* is always reported: how many of the set's items were compared, and how many lie beyond the stored data and are therefore unverified offline.
  5. *Transforms:* the set divided by its common factor, signs ignored, sorted, and first differences.
- **Caching.** Results are cached per (terms, total, index version, matcher version).
- **New collection kind** `oeis` opens any A-number or link as a tab. The New tab page has an input for it, and results offer *open as tab* and *compare with this tab*.
- **Tests:** `tests/test_oeis.py` runs against a fixture shaped like the real files. No network is used.

**Feasibility verdict.** This is feasible as long as the app doesn't call OEIS search directly. Open decisions before implementation:
- Are you comfortable with an approximately 60 + 30 MB bulk download (plus index) stored locally?
- Should we use the stripped gz files or the `oeisdata` git repository (fresher, much larger)?
- The b-file format needs verifying.
- Should a polite live search be allowed for queries the local index can't answer? If so, it would be opt-in and would require confirming the robots.txt question with the OEIS Foundation first.

---

## 15. Open questions

1. **Formula syntax.** Math-style (`x mod 4`, `x^2`) is assumed, with Python-style operators also
   accepted. Is that right?
2. **Raw-Python property cells.** Do you want them, given they're local-only and watchdog-limited?
3. **Target scales.** How large should "large" be? For example, ranges up to 10⁹ elements, and single
   integers up to 10¹⁰⁰⁰⁰ digits? This affects the defaults for the dense store and the guards.
4. **Running the app.** Should it be a browser tab on localhost, or a desktop window (Tauri) eventually?
5. **Name.** Is `numlab` fine, or do you prefer to keep `uni`?
