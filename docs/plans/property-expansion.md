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

- `Param` fields: `name`, `type` (`int` | `str` | `enum`), `default`, `min` / `max`, `choices` (for enum), `prime=True` (validated), `label` and `description`.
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
- **Global instances:** "Apply all" moves an instance into a `prop_instances(cls, ref)` table, so every tab lists it. This is the same promotion path Phase 2 builds for formula properties. Coordinate so both use the same overlay/promotion code (§9).
- **Pickers:** the property pickers (highlight rules, tile properties, graph rules, stats) list instances with a "+ new instance…" entry that shows the parameter form.

### 4.4 Formulas and rules

- **Syntax:** `A.padic_valuation(p=3)`, `A.mod(m=6) == B.mod(m=6)`, `x.order(a=2)`. Positional arguments are allowed when there's one parameter: `A.mod(6)`.
- **Prefetch:** the compiler collects refs, not just names, so the graph view prefetches exactly the instances a rule needs.
- **Server-side formulas (Phase 2)** use the same `parse_ref`.

### 4.5 Docs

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
- **`<FracView>`** (inside `ValueView` / `NumberView`) shows the decimal by default. **Clicking toggles to the exact fraction** `n⁄d`, shown with big-number abbreviations and click-to-expand as elsewhere.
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
- `is_cousin_prime`, `is_sexy_prime`, `is_chen_prime` · A109909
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
- `collatz_peak` · A025586; `collatz_stopping_time` · A126241
- `aliquot_kind` (terminating / perfect / amicable / sociable / unknown with a step cap) and `aliquot_length`
- `amicable_partner` · A063990
- `totient_iterations` · A003434
- `lychrel_steps`, reverse-and-add with a cap · A033665
- `sqrt_cf_period` (period of the continued fraction of √n) · A003285
- `pell_solution` (fundamental x, y of x² − ny² = 1, which can be huge) · A002350 / A002349

**M7. Combinatorial**
- `partition_count` p(n), guard n ≤ 10⁵ · A000041; `distinct_partition_count` · A000009
- `goldbach_partitions` (even n, using the prime store) · A002375
- `is_polygonal(s)` (default s = 5, pentagonal) · A000326 for s = 5; `is_centered_polygonal(s)`; `is_tetrahedral` · A000292; `is_star_number` · A003154

**Not properties: new sequences.** "Is n a record?" depends on every smaller number, so these become tab sources:
- highly composite · A002182;
- superabundant · A004394;
- record prime gaps · A002386;
- amicable pairs;
- the prime signature representatives · A025487.

**Formula functions** (callable in rules and Phase 2 formulas, implemented on the server and in the TS evaluator where cheap):
- `is_prime(x)`, `legendre(a, p)`, `order(a, n)`, `v(p, x)`, `mod`, `isqrt`, `digits(x, b)`, `numerator(q)` and `denominator(q)`.
- Any registered property is callable as `prop_name(x, params…)`.

---

## 7. Testing

- **Known values:** each new property is checked against its first terms. They come from sympy where it has the function, or from short literal OEIS term lists in the test file, typed in and verified by hand. The app never fetches OEIS at test time.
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
   - `Param` and refs in the registry;
   - `parse_ref` wired into values, conditions, stats, groupby and compare;
   - the `rational` type with wire, msgpack and `FracView`;
   - `mod(m)` and `padic_valuation(p)` as the first parameterized properties;
   - M1 properties and docs.
2. **M2 multiplicative structure:** properties and docs.
3. **Parameter UI:**
   - the inspector + chip;
   - tab-scoped instances;
   - instance pickers in rules, tiles, stats and graph;
   - `A.prop(p=3)` in the formula language;
   - exact rationals in the TS evaluator.
4. **M3 modular** and **M4 prime families.**
5. **M5 digits** and **M6 dynamics.**
6. **M7 combinatorial**, plus the record-setter **sequences**.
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

## 10. Open questions

1. **Default fraction display:** decimal-first (proposed) or fraction-first?
2. **Instance limit:** should tabs cap how many instances of one parameterized property they keep (e.g. 20), to keep pickers readable?
3. **Aliquot step cap:** 276 is a famous open case. Is a step cap of a few hundred with an "unknown" result acceptable?
4. **Sequences:** should record-setting sequences (highly composite, …) be computed live up to a bound, or precomputed and stored like the prime store?
