---
name: dead-code-and-test-cleanup
description: "Systematically detect and remove dead production code (barrel files, unused files, test-only production exports, unused dependencies) and low-value Vitest tests (internal mocks, JSX puppet-show doubles, callback-only assertions, smoke checks, fragile timing/state workarounds) using deterministic AST and Knip scripts plus objective mutation probes. Read-only audit by default; apply deletions or rewrites only when explicitly requested. TypeScript/JavaScript and Vitest only (not Jest)."
compatibility: "Requires Node.js 22+ and Git. AST test scanning resolves TypeScript from the target project; dead-export detection requires Knip and Oxlint or ESLint in the target project. Vitest only."
---

# Dead Code and Test Cleanup

Eliminate dead production code and low-value Vitest tests with explicit binary criteria, repeatable static scripts, and objective mutation verification. Keep general code review, architecture design, and refactoring outside dead code or test fidelity in `simplified`.

## Scope and Permission

Separate permission from scope:

- **Audit (default, read-only):** Run the bundled inspection scripts, evaluate candidates case by case, and return a concrete action list (`delete`, `rewrite`, `retain`) with file and line evidence. Do not edit target files.
- **Cleanup (apply):** Edit, rewrite, or delete only when the user explicitly asks to clean up, prune, or fix the target. Work in bounded batches of **5–10 files per pass**. Preserve unrelated worktree changes.

Scope rules:

- Target TypeScript/JavaScript codebases using **Vitest** (`vi.mock`, `vi.doMock`, `vi.fn`, `vi.spyOn`). Do not add Jest compatibility or run this workflow on Jest suites.
- Keep temporary JSON snapshots and logs in an ignored project directory (such as `.local/` or `/tmp`), never in tracked source directories.
- Do not maintain an external reviewed-file hash whitelist. Mark any intentionally retained local `vi.mock` / `vi.doMock` directly in source with `// boundary: <reason>` immediately above the call.

---

## Part 1: Dead Production Code (Run in Order)

Execute these four steps in sequence so earlier removals unmask later dead code:

### Step 1 — Split Pure Barrel Files
- **Criterion:** A file is a pure barrel if it contains only re-exports (`export * from`, `export { ... } from`, or `import` followed only by re-exporting those bindings) and declares no owned runtime logic or domain types. Exclude a published package's sole public root entrypoint (e.g., `src/index.ts` declared in `package.json` `exports`).
- **Action:** Rewrite callers to import directly from the owning source file, then delete the empty barrel.

### Step 2 — Delete Dead Production Files (Ignoring Test Callers)
- **Prerequisite:** Check `knip.config.*` for legitimate non-standard production entries (CLI bins, standalone entries, build configs) and non-TS compilers (such as MDX) before trusting output.
- **Command:** Run `knip --production --include files` (scoped to the target workspace if in a monorepo).
- **Criterion:** Any file unreachable from the production entry graph is dead, even if test or story files import it.
- **Action:** Delete confirmed dead production files together with their matching test/story files. Never wire destructive `--write` pruning into automated CI autofix.

### Step 3 — Delete Dead Production Exports Kept Alive Only by Tests
- **Command:** Run [check-prod-unused.mjs](scripts/check-prod-unused.mjs) from a clean git worktree:
  ```sh
  node <skill-dir>/scripts/check-prod-unused.mjs <repo-root> [--cwd <subdir>] [--workspace <name>] [--linter auto|oxlint|eslint]
  ```
- **Mechanism:** Verifies clean worktree → runs `knip --production --fix` to strip `export` from symbols unused in the production graph → runs an isolated single-rule `no-unused-vars: error` lint scan (ignoring test files) → restores the worktree in `finally`.
- **Criterion:** Any reported declaration is unused inside its own file and unused by production code.
- **Action:** Confirm no dynamic/reflection caller exists, then delete the declaration and any tests that only exercise it. Never keep test-only production hooks such as `resetXxxForTests`; isolate tests with `vi.resetModules()` and dynamic `import()` instead.

### Step 4 — Remove Unused Dependencies and Stale Overrides
- Run `knip` for unused `dependencies` / `devDependencies`.
- Before deleting a lockfile override (`pnpm.overrides` / `resolutions`), verify zero resolved consumers in the lockfile.

---

## Part 2: Vitest AST Audit ([audit-tests.mjs](scripts/audit-tests.mjs))

Run the AST scanner to rank suspect Vitest files before reading them manually:

```sh
# 1. Capture baseline and print top suspect queue (default: quality = mock-boundary + assertion-quality)
node <skill-dir>/scripts/audit-tests.mjs scan <repo-root> [scope...] --out .local/before.json --top 10

# 2. After cleaning a batch, rescan and verify debt was not moved into a helper file
node <skill-dir>/scripts/audit-tests.mjs scan <repo-root> [scope...] --out .local/after.json --top 10
node <skill-dir>/scripts/audit-tests.mjs compare .local/before.json .local/after.json --fail-on-hidden-debt
```

The scanner parses files with the target project's TypeScript compiler (`ts.createSourceFile`, hard-failing on syntax diagnostics) and detects exactly **8 deterministic AST rules**:

| Rule | Queue | Exact AST Trigger |
| --- | --- | --- |
| `M1` | `mock-boundary` | `vi.mock` / `vi.doMock` targeting a relative or `@/`/`~/` path matching `use-*`, `hook(s)`, or `store(s)`, outside boundary paths (`service`, `services`, `api`, `next`, `navigation`, `router`, `i18n`, `test`, `__mocks__`), without an immediately preceding `// boundary:` comment. |
| `M2` | `mock-boundary` | `vi.mock` / `vi.doMock` targeting a local non-boundary module whose inline factory contains JSX (`JsxElement`, `JsxSelfClosingElement`, or `JsxFragment`), without `// boundary:`. |
| `M3` | `mock-boundary` | Callback capture inside a `vi.mock` / `vi.doMock` factory assigning a prop/parameter (or arrow wrapping one) to an outer variable (e.g., `_onConfirm = onConfirm`), without `// boundary:`. |
| `A1` | `assertion-quality` | Direct `it('...', fn)` / `test('...', fn)` with at least one `expect(...)` where **100%** of assertions use Vitest call matchers (`toHaveBeenCalled*`, `toBeCalled*`, `lastCalledWith`, `nthCalledWith`). |
| `A2` | `assertion-quality` | `expect(subject).toBeDefined()` or `.toBeTruthy()` where `subject` is strictly `render(...)`, a bound render result, destructured `container`/`baseElement`, or `<renderResult>.container`/`.baseElement`. |
| `A3` | `assertion-quality` | `.toHaveClass(...)`, `.toHaveAttribute('class', ...)`, assertions reading `.className`/`.classList`/`.getAttribute('class')`, or `.toMatchSnapshot()` / `.toMatchInlineSnapshot()`. |
| `F1` | `fakes-and-fragility` | Non-`const` outer cast chain containing `any`, `never`, or a multi-cast `unknown` bridge (`as unknown as T`), or comment trivia containing `@ts-ignore` / `@ts-nocheck`. |
| `F2` | `fakes-and-fragility` | `*.setState(...)` called inside a test body, fixed waits (`sleep`, `delay`, `waitForTimeout`, or `setTimeout` inside `new Promise`), or unawaited expression statements calling `findBy*`/`findAllBy*`/`waitFor`/`waitForElementToBeRemoved`/`userEvent.*` (except `.setup()`). |

Scoring and anti-gaming rules:
- Each queue scores files by `sum(min(count(rule), 5) * weight)` so a single file with dozens of casts cannot crowd out puppet-show mocks.
- `--focus quality` (default) round-robins `mock-boundary` and `assertion-quality`; use `--focus all` to include `fakes-and-fragility`.
- `compare --fail-on-hidden-debt` compares both changed files and untouched/newly-added files (including test helpers under `__tests__/`, `__mocks__/`, `test/`, `tests/`, `test-utils/`). Moving mocks or casts into a new helper file fails the check.

---

## Part 3: Per-Case Verdict Rules and Mutation Verification

Inspect every candidate **per test case (`it`/`test`)**, never blindly per file—a single file often mixes valuable regressions with filler cases.

### A. Delete Outright (Zero Replacement)
Delete a test case (or file, if every case qualifies) when it meets **any** of these criteria:
1. **Language, type, or library behavior:** Tests only TypeScript-enforced types or third-party library defaults (e.g., `Schema.parse` testing Zod, query client prefix invalidation, native DOM defaults).
2. **Constant or passthrough echo:** Asserts that a static constant or pure passthrough wrapper returns its literal input unchanged.
3. **Source-code regex test:** Reads production source with `readFileSync` to match syntax/text patterns.
4. **Purely presentational smoke test:** Only checks render-without-crashing (`A2`), static prop-to-text echo without branching/state/interaction, or incidental CSS classes (`A3`).
5. **Unreachable branch padding:** Uses `vi.doMock` on internal sibling helpers to fabricate inputs impossible in production purely to hit a branch.
6. **Non-contract giant snapshot:** Serializes a DOM tree or large object that is not an intentionally stable public serialization format.
7. **Redundant lower-layer test:** Breaking the target helper or child component already causes an owning parent/feature test to fail (verify via the mutation probe below).

### B. Rewrite onto Real Boundaries
Rewrite a test case when `M1`, `M2`, `M3`, `A1`, or `F2` fires **and** the claimed user/API behavior is not already covered by an owning suite:
- Remove internal hook, store, context, and child-component mocks.
- Move the mock seam to the outermost boundary (network/service contract, external SDK, or unavailable browser API).
- Drive transitions through render-time inputs (`props`, initial store/query state) and public user/API actions—never post-render `store.setState` or captured callbacks.
- Seed a reachable non-empty state before testing reset/clear; advance full fake-timer windows or await settled UI before negative assertions.
- Put `// boundary: <reason>` immediately above any retained local mock explaining the external or unavailable capability it isolates.

### C. Objective Mutation Probe (Required Verification)
Do not judge test quality by coverage percentage. Verify each cleaned behavior with a focused mutation probe:
1. Ensure the target production file is clean and the baseline test passes.
2. Introduce **one realistic production fault** within the claimed contract (remove a guard, flip a condition, drop a field, wrong route).
3. Run the test and confirm an **assertion-level failure** pointing to the contract (compilation errors and timeouts do not count).
   - For a rewritten test: confirm the new assertion catches the fault.
   - For deleting a redundant lower-layer spec: confirm the owning parent suite catches the fault.
4. Restore the mutated production file byte-for-byte immediately (even on error) and re-run the suite to confirm green.

### D. Three Hard Red Lines (Never Violate)
1. **Reachability before deletion:** Never delete a test covering concurrency, races, rollback, permissions, retries, or sync solely because the old test poked internal state. Trace the real production entry point (socket event, refetch, user action) and rewrite it; delete only if the production path itself is proven dead.
2. **No tolerant assertions:** Never accept both valid and buggy outputs (e.g., double-parsing a stringified JSON payload) to keep a cleanup green. Assert the strict contract; if production has a real bug, mark the case `it.fails` with an issue reference (or invert only the buggy assertion with a linked `TODO` when `it.fails` would mask contract validation).
3. **Cascade re-scan after every test-deletion batch:** After deleting or consolidating tests, re-run **Part 1 Step 3** (`check-prod-unused.mjs`) to catch production exports and test helpers that just lost their last caller.

---

## Part 4: Garbage Comments and Suppressions

Clean while touching target files:
- **Delete:** Decorative dividers (`// ═══`), mechanical `// Arrange` / `// Act` / `// Assert` scaffolding, comments that restate the next line, unused lint disable directives, unclosed file-wide `/* eslint-disable */` / `/* oxlint-disable */`, undescribed disables, and production `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`.
- **Keep or add:** `// boundary: <reason>` above justified local mocks; concise "why" comments documenting non-obvious external contracts, browser quirks, or skip conditions (observed failure, frequency, re-enable condition).

---

## Reporting

For both **Audit** and **Cleanup** runs, report:
1. Exact commands run (`knip`, `check-prod-unused.mjs`, `audit-tests.mjs scan/compare`) and raw counts (inventory vs suspects vs confirmed actions).
2. Per-file / per-case decisions (`deleted`, `rewritten`, `retained` with reason) and every mutation probe run (mutated line, observed assertion failure, restored status).
3. Any newly exposed dead production exports from the cascade pass, and any real product bugs surfaced during cleanup.
