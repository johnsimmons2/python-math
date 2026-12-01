# Plan: property expansion, parameterized properties, exact fractions

Status: plan only (2026-11-25). Nothing here is implemented yet.

This work runs **alongside** the other phases. Phase 2 (formulas) and the OEIS work are in progress in
another chat, in the main checkout. See §2 for how the two stay out of each other's way.

---

## 1. Goals

1. **Extensible parameterized properties.**
   - A property can take parameters, e.g. `n mod m`, `digits in base b`, `v_p(n)`, `ord_a(n)`, `σ_k(n)`, `k-free`.
   - Every instance is cached, documented, usable in rules and formulas, and shown in every view.
   - Adding a new parameterized property is a single decorated function, exactly as for ordinary properties today.
2. **Exact fractions everywhere.**
   - Any rational result can be clicked to switch between a decimal and the exact fraction, when an exact fraction exists.
3. **About 70 new integer properties**, in batches, each with written documentation (summary, meaning, calculation, notes, OEIS).

---

## 2. Working in parallel (worktree)

**Branch and folder:**
- Create a separate git worktree on a new branch `numlab-properties`, based on the last commit (`c4310c6`).
- Put it outside the main checkout, e.g. `../python-math-properties`.
- The main checkout holds the OEIS chat's uncommitted changes. A worktree based on the commit doesn't see or disturb them.

**Separate runtime.** Two backends must never share a database or prime store.

| | main checkout (other chat) | properties worktree |
|---|---|---|
| backend | `python -m numlab --port 8765` | `NUMLAB_DATA=<worktree>/data python -m numlab --port 8766` |
| frontend | Vite on 5173 | Vite on **5174** with `NUMLAB_BACKEND=http://127.0.0.1:8766` |
| Python venv | `backend/.venv` | its own `backend/.venv` (`pip install -e backend[dev,gpu]`) |
| node_modules | `frontend/node_modules` | its own (`npm install`) |

- One small prerequisite: `frontend/vite.config.ts` hard-codes `port: 5173, strictPort: true`. It needs to read `NUMLAB_FRONTEND_PORT` (default 5173). This one-line change goes in the first commit on the branch.
- `NUMLAB_DATA` and `--port` already exist on the backend.

**Which files each side touches.** This is how merge conflicts stay small.

| Area | Properties branch | Other chat (OEIS / Phase 2) |
|---|---|---|
| New property modules (`modules/arith_*.py`, `modules/*_docs.py`) | **owns** | — |
| `core/registry.py` (params, refs, rational type) | **owns**; changes only add things and stay backward compatible | Phase 2 will add tab-scoped formula properties here, so **coordinate** (§9) |
| `core/numbers.py` (wire `$frac`, msgpack Fraction) | **owns** | — |
| `core/conditions.py` | small additive change (Fraction compare) | — |
| `api/app.py`, `api/services.py`, `api/scans.py` | small, contained edits: a `parse_ref` call where property names come in | OEIS endpoints, so **expect textual conflicts; keep edits local** |
| `frontend/src/components/NumberView.tsx` (fraction toggle) | **owns** | — |
| `frontend/src/formula/expr.ts` | exact rational arithmetic, `A.prop(p=3)` syntax | Phase 2 formula engine, so **coordinate** |
| `frontend/src/api/client.ts`, `panels/*` | parameter chips in the inspector, the instance picker | OEIS panel, so expect small conflicts |
| `docs/ARCHITECTURE.md` | **not edited on this branch**; this file is the plan of record until merge | edited by the other chat |

**Merge procedure:**
1. When the OEIS work is committed, rebase `numlab-properties` onto it and resolve the few textual conflicts in the API files.
2. Run both test suites and `tsc`, then merge.

Each milestone (§8) is a commit, so it can be merged early if Phase 2 needs the registry changes.

---

## 3. Prime signature vs. prime coordinates (clarification)

They're different, and the difference is the point.

- **Prime coordinates** (exists today) is the exponent *vector indexed by specific primes*.
  - 12 = 2²·3 → `[2, 1]`.
  - 18 = 2·3² → `[1, 2]`.
  - Every positive integer has a unique vector, so no two numbers share one.
- **Prime factors** (exists today) is *which* primes divide n, ignoring exponents. 12 and 18 both give `[2, 3]`.
- **Prime signature** (proposed) is the *sorted multiset of exponents*, forgetting which primes they belong to.
  - 12 = 2²·3, 18 = 2·3², 20 = 2²·5, 45 = 3²·5, 50 = 2·5², 63 = 3²·7 … all have signature **(2, 1)**. They are all numbers of the shape p²q.
  - Primes share (1), semiprimes pq share (1, 1), and squares of primes share (2).

**Why it's useful:** many multiplicative functions depend *only* on the signature, e.g. τ(n) = ∏(eᵢ + 1). Grouping a tab by signature in Statistics, or using it in a graph rule, shows the factorization's shape apart from which primes it uses. The canonical smallest number with each signature (A025487: 1, 2, 4, 6, 8, 12, 16, 24, …) is a natural companion sequence.

---

## 4. Parameterized properties

### 4.1 Declaring them (module author view)

```python
from numlab.core.registry import prop, Param

@prop("integer", result_type="int", cost="trivial", group="Modular",
      params=[Param("m", "int", default=4, min=1, max=10**18, label="modulus")],
      label="n mod {m}")
def mod(n, r, *, m):
    return n % m

@prop("integer", result_type="int", cost="moderate", group="Primes", deps=["factorization"],
      params=[Param("p", "int", default=2, min=2, prime=True, label="prime")],
      label="v_{p}(n)")
def padic_valuation(n, r, *, p):
    return dict(r.factorization).get(p, 0)

@prop("integer", result_type="int", cost="moderate", group="Modular", deps=["factorization"],
      params=[Param("a", "int", default=10, min=2, label="base a")],
      label="order of {a} mod n")
def multiplicative_order(n, r, *, a): ...   # GuardError when gcd(a, n) != 1
```

- `Param` fields:
  - `name` and `type`: `int`, `rational` (an exact fraction, e.g. 3/2), `str` or `enum`;
  - `default`: a literal, or **`setting("…")`**, which takes the default from the Options menu (§5b);
  - `min` / `max`, and `choices` for enum;
  - `prime=True` (validated), `label` and `description`.
- Labels are templates, so `v_{p}(n)` becomes `v_3(n)` for an instance.
- Validation happens on the server when an instance is created. Bad values return a 422 with a readable message.

### 4.2 Instances, references and caching

- **Instance reference (ref):** a canonical string `name(k=v,…)` with parameters sorted by name and every value present, e.g. `padic_valuation(p=3)` or `mod(m=12)`.
  - A property without parameters keeps its bare name, so every existing API stays valid.
  - The server accepts a bare name for a parameterized property and means its defaults.
- **One parser:** `registry.parse_ref(cls, ref) -> (PropDef, params)`. It is used everywhere a property name is accepted today:
  - `/api/values`;
  - rules and filter conditions;
  - stats `props`, `groupby`, compare;
  - tile properties, highlight rules and graph formulas.
  Response maps are keyed by the canonical ref.
- **Version hash** = hash(definition source, dependency hashes) + canonical params. Every instance therefore has its own cached value column in `prop_values`, and editing the code invalidates all instances.
- **Resolver memoization** keys on `(name, params)`.
  - A property can ask for another one inline, e.g. `r.get("multiplicative_order", a=10)`.
  - `deps` stays the static list used for hashing and blame. Dynamic sub-calls carry the callee's hash in the caller's hash through a `uses=[("multiplicative_order", "a")]` declaration.
- **Watchdog blame** works per instance. The marker index becomes an instance index registered as the job runs, so a timeout on `multiplicative_order(a=10)` doesn't fail other instances.

### 4.3 Which instances exist

- **Default instance:** every parameterized property shows its default instance automatically, e.g. `n mod 4`, `v_2(n)` and `order of 10 mod n` (the decimal period).
- **Tab-scoped instances:** in the inspector, a parameterized row has a **+ chip** ("add v_p for p = …"). The new instance appears in that tab only, matching Phase 2's tab overlay model.
- **One collapsible row per property** (decided): in the inspector and pickers, every instance of a parameterized property sits under a single row, e.g. `v_p(n)` ▸ p = 2, 3, 5.
  - Collapsed, the row shows the default instance's value and "+N more".
  - Expanded, it shows one sub-row per parameter value.
  - Adding many values never floods the list, so there's **no hard cap**. A soft limit per domain comes from Options (§5b).
- **Populating the row: individual values or a domain** (§4.4). The row's **+** field accepts:
  - a single value (`3`);
  - a list (`{2, 3, 5, 7}`);
  - a range in interval notation with a step (`[1,5];1`, `(1,3];0.5`);
  - any union of these.
  Each resulting value becomes a tab-scoped instance. The row remembers the domain text, so it can be edited later, e.g. `[1,5];1` changed to `[1,12];1`.
- **Viewing a populated row as a table:** an expanded row is the parameter sweep, a small parameter-value → result table for the selected object. Each cell is cached like any value. Statistics and the graph can later use that row's domain as an axis.
- **Global instances:** "Apply all" moves an instance into a `prop_instances(cls, ref)` table, so every tab lists it. This is the same promotion path Phase 2 builds for formula properties. Coordinate so both use the same overlay/promotion code (§9).
- **Pickers:** the property pickers (highlight rules, tile properties, graph rules, stats) list instances with a "+ new instance…" entry that shows the parameter form.

### 4.4 Parameter domains (values or ranges)

**Syntax** (whitespace ignored):

```
domain   := part ( ("∪" | "|" | "U") part )*
part     := interval [ ";" step ] | "{" value ("," value)* "}" | value
interval := ("[" | "(") lower "," upper ("]" | ")")      [ = closed (inclusive), ( = open (exclusive)
step     := value                                         default 1, must be > 0
value    := a numeric expression from the existing parser: 7, -3, 1/2, 0.5, 1e3, 2^10, 3!
```

| Input | Values |
|---|---|
| `[1,5];1` | 1, 2, 3, 4, 5 |
| `[1,5]` | 1, 2, 3, 4, 5 (step defaults to 1) |
| `(1,5)` | 2, 3, 4 |
| `(1,3];0.5` | 3/2, 2, 5/2, 3 |
| `[0,1];1/3` | 0, 1/3, 2/3, 1 (exact, no floating drift) |
| `{2,3,5,7}` | 2, 3, 5, 7 |
| `[2,20] \| {97}` | 2 … 20 and 97 |
| `12` | 12 |

**Semantics:**
- Values are generated from the lower bound in exact rational steps: lower, lower + step, …. Open bounds drop an endpoint only when it is hit exactly.
- `(1,3];0.5` starts at 1, excludes it because the bound is open, and continues 1.5, 2, 2.5, 3.
- Duplicates are removed, and the result is sorted.

**Checked against the parameter's type and constraints:**
- An `int` parameter rejects non-integer values or steps with a clear message, e.g. "p must be an integer; (1,3];0.5 produces 3/2".
- `rational` parameters accept them.
- Out-of-range values are rejected.
- Constraint filters such as `prime=True` *filter* instead of failing: `p ∈ [2,20]` keeps 2, 3, 5, 7, 11, 13, 17, 19, with a note "12 non-prime values skipped".

**Errors:**
- An empty result, e.g. `(1,1)`, gives "this domain contains no values".
- Reversed bounds or a non-positive step give "lower bound must not exceed upper", or "step must be > 0".
- A domain larger than the Options limit "max values per domain" (default 200) gives "this domain has 10,000 values; the limit is 200 (change it in Options)".

**Implementation:**
- `core/domains.py`: `parse_domain(text, param) -> list[value]`.
- The same Lark expression grammar is used for bounds and steps.
- It is shared by the inspector + field, the sweep, the pickers, and later the Phase 2 formula language, e.g. `max(A.mod(m) for m in [2,12])`.
- It is mirrored in TS for instant preview of "→ 5 values" while typing, with the server as the authority.

### 4.5 Formulas and rules

- **Syntax:** `A.padic_valuation(p=3)`, `A.mod(m=6) == B.mod(m=6)`, `x.order(a=2)`. Positional arguments are allowed when there's one parameter: `A.mod(6)`.
- **Prefetch:** the compiler collects refs, not just names, so the graph view prefetches exactly the instances a rule needs.
- **Server-side formulas (Phase 2)** use the same `parse_ref`.

### 4.6 Docs

- Docs are per *property*, not per instance.
- The hover card and the property page show a **Parameters** section with each parameter's description and range, and list the instances in use.
- Summary templates can mention parameters, e.g. "Exponent of {p} in the factorization of n."

---

## 5. Exact fractions ("rational" results)

**Backend:**
- New result type `rational`. Properties return Python `Fraction`.
- msgpack gets an ext type for Fraction (numerator and denominator as big ints).
- Wire format: `{"$frac": {"n": <wire int>, "d": <wire int>, "approx": <float or sci string>}}`.
  - Integer-valued fractions travel as plain ints.
  - `approx` is precomputed on the server, so huge numerators never need converting in JS.
- `conditions.evaluate` compares Fractions exactly.
- `scans._numeric_summary` already keeps means exact (`Fraction(sum, n)`). Means, medians of rationals, and abundancy-style values are returned as `$frac`, so the toggle works in Statistics and Compare too.

**Frontend:**
- **`<FracView>`** (inside `ValueView` / `NumberView`) shows the decimal by default (**decided: decimal first**). **Clicking toggles to the exact fraction** `n⁄d`, shown with big-number abbreviations and click-to-expand as elsewhere.
- **Which form is the default:** a small ⇄ icon on hover shows the value can toggle. The chosen form is remembered per property in `localStorage`, and a global setting flips the default for all properties.
- **"If one exists":** only exact rationals get the toggle. Floats from inherently irrational quantities (log10, sqrt, approximations) show as decimals with no toggle. The rule is that exact values are typed `rational`, never `float`.
- **Formula engine:** `/` currently returns a float when division isn't exact. It will return an exact rational (a BigInt numerator/denominator pair), so connection rules like `A / B == 3/2` are exact. Tooltips and graph explanations show fractions through the same component. This overlaps Phase 2 (§9).
- **Places that show values** and gain the toggle:
  - inspector rows;
  - sub-tiles;
  - statistics tables and summary cards;
  - group table value column;
  - comparison tables;
  - edge-explanation tooltip;
  - chart tooltips.

---

## 5b. App-wide Options menu (configurable limits)

All tunable limits live in one **Options** tab, opened from ⚙ in the status bar. It replaces today's small engine popover and is extensible in the same way as properties.

- **Settings registry:**
  - Modules declare settings next to their code, e.g. `setting("aliquot.max_steps", int, default=500, min=1, max=10**6, label=…, description=…)`.
  - Engine settings move into the same registry: inactivity timeout, max runtime, worker memory cap, worker counts, which take effect after a restart.
  - Values persist in the existing `settings` table.
  - `GET /api/settings` returns the schema and values, grouped by section; `PUT` validates them.
- **The Options tab:**
  - sections with a form field per setting, its description, a "default: …" hint and a reset button;
  - a search box;
  - fields that need a restart are marked;
  - the layout history and watchdog test buttons move here from the popover.
- **Initial sections:**
  - **Engine:** inactivity timeout (30 s), max runtime, worker memory cap, interactive / batch workers.
  - **Iteration limits:**
    - aliquot `max_steps` (500) and `max_term_digits` (60);
    - Collatz / Lychrel / persistence step caps;
    - totient-iteration cap.
  - **Size guards:** today's hard-coded caps become settings:
    - divisor-list cap (100,000 divisors);
    - semiperfect check limit (n ≤ 10⁸);
    - π(n) limit (10⁹);
    - Armstrong digit limit (10,000);
    - prime-coordinates largest prime (10⁷);
    - partition-count limit;
    - max input bits for parsed values.
  - **Parameters:** max values per domain (200).
  - **Display:** default fraction form (decimal), hover-card delay (1.5 s), graph node limit default (150).
- **Settings as parameter defaults:**
  - A parameter whose default is `setting("aliquot.max_steps")` reads the current option when its *default instance* is resolved.
  - The canonical ref always records the **effective value**, e.g. `aliquot_kind(max_digits=60,max_steps=500)`. Changing the option therefore creates a different instance with its own cache, and old cached results are never mislabeled.
  - Explicit instances, e.g. raising `max_steps` to 5000 for one number, are unaffected.
- **Guards:** a guard reads its limit from settings and names the setting in its message, e.g. "divisor list capped at 100,000 (Options → Size guards)".

## 6. Property catalog

Columns: result type · cost · parameters · OEIS reference to check. "fact." means the property uses the factorization.

**M1. Gaps from the old code and the prime signature**
- `sopfr`: sum of prime factors with multiplicity (legacy `i_factor_sum`). int · fact. · A001414
- `sopf`: sum of distinct prime factors. int · fact. · A008472
- `arithmetic_derivative` n′. int · fact. · A003415
- `prime_signature`: sorted exponents, descending. int_list · fact. · A025487 (smallest representatives)
- `mod(m)` with default m = 4 (`n mod 9` covers the legacy `i_mod9`). Parameterized, trivial.

**M2. Multiplicative structure (all cheap via the factorization)**
- `carmichael_lambda` λ(n), the reduced totient · A002322
- `liouville` λ(n) = (−1)^Ω · A008836
- `unitary_divisor_count` 2^ω · A034444; `unitary_divisor_sum` · A034448
- `squarefree_part` (core) · A007913; `largest_square_divisor` · A008833
- `is_powerful` · A001694; `is_kfree(k)` with default k = 3 (cube-free · A004709)
- `abundancy_index` σ(n)/n, **rational**
- `is_harmonic` (Ore: n·τ/σ is an integer) · A001599
- `dedekind_psi` · A001615; `jordan_totient(k)` with default k = 2 · A007434
- `sigma_k(k)` σₖ(n) with default k = 2 · A001157
- `padic_valuation(p)` v_p(n) with default p = 2 · A007814
- `abelian_group_count`: ∏ p(eᵢ) · A000688
- `has_primitive_root`: n ∈ {1, 2, 4, p^k, 2p^k} · A033948
- `is_sum_of_two_squares` · A001481; `r2` (representation count) · A004018; `is_sum_of_three_squares` · A004215 (complement)

**M3. Modular and periodic**
- `multiplicative_order(a)`, default a = 10, so the default instance *is* the decimal period of 1/n · A002329-style.
- `is_full_reptend_prime(base)`, default 10 · A001913
- `primitive_root` (smallest, primes only) · A001918
- `legendre(a)` (a | p), primes only. Parameterized.
- `quadratic_residue_count`: number of squares mod n · A000224
- `digits_in_base(b)`, default b = 2. str or int_list · trivial
- `digit_sum_base(b)` · A000120 for b = 2 (already as popcount)

**M4. Prime families**
- `next_prime_gap`, `prev_prime_gap` · A001223-style
- `prime_index` (pₖ = n) · A000720 restricted to primes
- `is_sophie_germain` · A005384; `is_safe_prime` · A005385
- `is_cousin_prime`, `is_sexy_prime`, `is_chen_prime` · A109611
- `is_pythagorean_prime` · A002144; `is_emirp` · A006567; `is_palindromic_prime` · A002385; `is_circular_prime` · A068652
- `is_fermat_pseudoprime(base)` (default 2) · A001567; `is_strong_pseudoprime(base)` · A001262
- `is_wieferich` · A001220

**M5. Digits and recreational**
- `digit_product` · A007954
- `additive_persistence` · A031286; `multiplicative_persistence` · A031346
- `digit_reverse` · A004086
- `distinct_digit_count`, `is_pandigital`
- `is_harshad(base)` (default 10) · A005349
- `is_smith` · A006753; `is_automorphic` · A003226; `is_kaprekar` · A006886; `is_happy` · A007770
- `zeckendorf` (Fibonacci digits) · A014417

**M6. Dynamics (guarded and ticking, like Collatz steps)**
- `collatz_peak` · A025586; `collatz_stopping_time` · A102419
- `aliquot_kind(max_steps, max_term_digits)`. Both defaults come from **Options → Iteration limits** (500 steps, 60 digits).
  - Results: terminating, perfect, amicable, sociable, or **unknown**, reported with where it stopped ("still running after 500 steps; term has 61 digits").
  - The limits are needed because every step factors the current term, and open cases like 276 (one of the "Lehmer five": 276, 552, 564, 660, 966) grow past 100 digits, where factoring takes minutes to hours.
  - Being parameters, the limits can be raised for one number, and each setting is cached separately.
  - Related: `aliquot_length(max_steps, max_term_digits)`, and an **aliquot trajectory** sequence (like Collatz) so the path opens as a tab.
- `amicable_partner` · A063990
- `totient_iterations` · A003434
- `lychrel_steps`, reverse-and-add with a cap · A033665
- `sqrt_cf_period` (period of the continued fraction of √n) · A003285
- `pell_solution` (fundamental x, y of x² − ny² = 1, which can be huge) · A002350 / A002349

**M7. Combinatorial**
- `partition_count` p(n), guard n ≤ 10⁵ · A000041; `distinct_partition_count` · A000009
- `goldbach_partitions` (even n, using the prime store) · A002375
- `is_polygonal(s)` (default s = 5, pentagonal) · A000326 for s = 5; `is_centered_polygonal(s)`; `is_tetrahedral` · A000292; `is_star_number` · A003154

**Not properties: new sequences.** "Is n a record?" depends on every smaller number, so these become tab sources. **Live or precomputed, case by case:**

| Sequence | How | Why |
|---|---|---|
| highly composite · A002182 | **live** | generated directly from non-increasing exponent patterns over the first primes; no scan of every integer |
| superabundant · A004394 | **live** | same exponent-pattern generation |
| prime signature representatives · A025487 | **live** | products of primorials, generated directly |
| aliquot / Collatz trajectories | **live** | one path per start value |
| amicable pairs, sociable cycles | **precomputed** | need σ(n) for *every* n ≤ N. A numba divisor-sum sieve writes a dense σ store (like the prime blocks) that is reused for abundance scans |
| record prime gaps · A002386 | **precomputed** | derived from the prime blocks as they are sieved; stored next to them |

Everything computed, live or precomputed, is cached (`seq_cache` or the dense stores), so repeat requests are instant.

**Formula functions** (callable in rules and Phase 2 formulas, implemented on the server and in the TS evaluator where cheap):
- `is_prime(x)`, `legendre(a, p)`, `order(a, n)`, `v(p, x)`, `mod`, `isqrt`, `digits(x, b)`, `numerator(q)` and `denominator(q)`.
- Any registered property is callable as `prop_name(x, params…)`.

---

## 7. Testing

- **Known values:** each new property is checked against its first terms. They come from sympy where it has the function, or from short literal OEIS term lists in the test file, typed in and verified by hand. The app never fetches OEIS at test time.
- **Domains:**
  - every example in the §4.4 table;
  - open and closed endpoints;
  - exact rational steps;
  - unions and dedupe;
  - int parameters rejecting fractional values;
  - prime filtering with the skipped count;
  - empty, reversed, step ≤ 0 and over-limit errors.
- **Settings:**
  - schema and validation;
  - persistence;
  - setting-backed defaults changing the canonical ref;
  - guards reading limits.
- **Parameterized properties:**
  - ref parsing, canonicalization and validation errors;
  - distinct hashes per instance;
  - caching per instance;
  - blame on timeout per instance;
  - bare name = default instance.
- **Fractions:**
  - msgpack and wire round trips, including big numerator/denominator;
  - conditions comparing Fractions;
  - stats mean returned as `$frac`.
- **Frontend:**
  - `tsc`;
  - an esbuild unit check for the exact-rational formula arithmetic, like the existing formula test;
  - browser checks: the fraction toggle in the inspector, Statistics and tooltips; adding an instance via the + chip.

---

## 8. Milestones (each one a commit on `numlab-properties`)

1. **Groundwork:**
   - the configurable Vite port;
   - `Param` (including `rational` and `setting(...)` defaults) and refs in the registry;
   - the **settings registry and Options tab** (§5b), moving today's engine settings and hard-coded guards into it;
   - `core/domains.py` domain parsing (§4.4), with tests;
   - `parse_ref` wired into values, conditions, stats, groupby and compare;
   - the `rational` type with wire, msgpack and `FracView`;
   - `mod(m)` and `padic_valuation(p)` as the first parameterized properties;
   - M1 properties and docs.
2. **M2 multiplicative structure:** properties and docs.
3. **Parameter UI:**
   - one collapsible row per parameterized property, populated from the + field with single values, lists or domains (§4.4), with a live "→ N values" preview;
   - the expanded row as a parameter → result table;
   - tab-scoped instances;
   - instance pickers in rules, tiles, stats and graph;
   - `A.prop(p=3)` in the formula language;
   - exact rationals in the TS evaluator.
4. **M3 modular** and **M4 prime families.**
5. **M5 digits** and **M6 dynamics.**
6. **M7 combinatorial**, plus the record-setter **sequences**: live generators and the σ-sieve dense store.
7. **Rebase, run the full suites and merge** into the main line after the OEIS work lands.

Milestones 2 and later depend only on 1. Milestone 3 is the only one that touches Phase 2's areas (the formula engine and tab overlays), so time it to coordinate (§9).

---

## 9. Coordination points with Phase 2 / OEIS

- **Registry:** Phase 2 adds tab-scoped formula properties (`kind="formula"`, `scope="tab:<id>"`). Parameterized builtins add `params`.
  - Agree that both live on `PropDef`.
  - Agree that the instance/overlay storage is shared: `prop_instances` for parameter instances and the Phase 2 overlay table for formulas, both promotable by "Apply all".
  - Land milestone 1 early so Phase 2 builds on it.
- **Formula language:** `A.prop(params)` call syntax and exact rationals should be in the Phase 2 grammar too, on both the server and the TS side. Whichever branch lands first sets the syntax, and the other adopts it.
- **OEIS:** the property docs' `oeis` field and the new sequences can link to the local OEIS index once it exists, e.g. "open A001414 as a tab". This needs no changes on the properties branch.

---

## 10. Decisions (2026-11-25)

1. **Fraction display:** decimal first; click toggles to the exact fraction; the choice is remembered per property.
2. **Instances:** no hard cap. Each parameterized property is one collapsible row, populated with individual values, lists or interval domains with a step, e.g. `[1,5];1` or `(1,3];0.5` (§4.3, §4.4). Domain size is limited only by an Options setting.
3. **Aliquot limits:** `max_steps` and `max_term_digits` parameters, with defaults set in the **Options menu** next to the watchdog timeout (§5b). It returns an honest "unknown" result, and there's an aliquot trajectory sequence (§6, M6).
5. **Options menu:** one app-wide Options tab backed by a settings registry. It holds engine settings, iteration limits, size guards, domain limits and display defaults (§5b).
4. **Sequences:** a mix of live and precomputed, chosen per sequence (table in §6). Everything is cached.
