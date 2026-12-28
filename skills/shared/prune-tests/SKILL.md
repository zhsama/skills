---
name: prune-tests
description: "Identify and prune redundant tests using a full mutation-testing kill matrix, while surfacing accidentally-passing fake tests and unverified gaps. Use when asked to prune redundant tests, shrink slow test suites, or audit test effectiveness with mutation testing. Analysis stays read-only by default; delete tests only when explicitly authorized."
compatibility: "Requires the project's test runner and a mutation testing tool for the target language (such as Stryker for JS/TS, PIT for JVM, or cargo-mutants for Rust), or targeted manual fault injection when no mutation tool exists."
---

# Prune Tests

Shrink a test suite toward the smallest, fastest set of tests that catches every real bug the suite catches today, while exposing accidentally-passing fake tests through survived mutants.

## Intent and Permission

Classify the request before editing tests:

- `audit` (default, read-only): build a full kill matrix for the targeted modules, solve the minimum hitting set, verify candidates against source, surface fake/weak tests, and return a concrete pruning report without modifying files.
- `prune` (apply): delete only verified redundant tests—plus fixtures, golden files, mocks, and helpers used exclusively by those deleted tests—when explicitly asked to prune or delete them. Do not rewrite surviving tests unless requested.

## 1. Scope Safely and Build a Full Kill Matrix

Pin the target production files and matching unit/contract test files before running mutation testing. Never point a mutation runner blindly at an entire monorepo containing database, Testcontainers, or network-dependent integration suites—scope explicitly (for example, in Stryker pass `--mutate <source-glob>` and `--testFiles <test-glob>`, storing temporary configs and JSON reports in `/tmp` or an ignored `.local/` directory).

Build a **full kill matrix** recording *every* test that kills each mutant, alongside each test's runtime:

- **Disable bail-on-first-kill (mandatory)**: most mutation tools stop on the first killing test by default (Stryker defaults to `disableBail: false`; PIT requires `fullMutationMatrix`). A first-kill report cannot reveal redundant overlap. Always disable bail (`--disableBail` in Stryker) and emit machine-readable JSON so each mutant lists all killers (`killedBy`).
- **Skip unreachable pairs and non-contract noise**: enable per-test coverage analysis (`coverageAnalysis: "perTest"` when supported) and avoid mutating logging, tracing, or telemetry that no test should assert on. Note static-mutant settings (e.g., `ignoreStatic`) because module-level regexes and constants may be skipped unless explicitly enabled.
- **Filter flaky and non-assertion kills**: build the matrix twice (or re-verify unstable entries) and drop kills that differ between runs—those come from flaky tests. Count a kill only when an assertion fails, never when a test times out or crashes from harness errors.
- **Fallback when no mutation tool exists**: inject targeted faults by hand in an isolated run (flip boundary conditions, drop guard calls, shift off-by-one bounds, return early), record which tests fail on assertions, and restore the source immediately.

## 2. Solve Runtime-Weighted Set Cover

Partition the tests using the verified kill matrix:

1. **Essential tests (mandatory keep)**: every test that is the sole killer (`killedBy.length === 1`) of at least one mutant. Name at least one uniquely killed mutant for each essential test.
2. **Candidate redundant tests**: tests whose killed mutants are completely covered by other tests, or tests that kill zero mutants in the targeted mutate set.

Cover the remaining mutants using each test's runtime as its cost—solve exactly (ILP / branch-and-bound) when the matrix is small, or greedily by newly covered mutants per millisecond otherwise. When two tests kill the identical mutant set, keep the faster, clearer one.

## 3. Verify Candidates Against Source (Mandatory)

Never delete a candidate solely because its local kill count is zero or subsumed. Read the actual test source and assertions first. Protect tests that exercise unmutated or cross-boundary behavior and list them as **out of scope / protected**, not redundant:

- **Cross-file contract coverage**: tests inside the file whose primary assertions verify another module excluded from `--mutate` (such as contract mappers or shared validators).
- **Unmutated surfaces**: configuration parsing, SQL queries, migrations, templates, concurrency or locking races, performance invariants, real/containerized service boundaries, or compile-time type tests (`expectTypeOf`).
- **Static-mutant blind spots**: tests guarding module-level constants, lookup tables, or precompiled regexes skipped by `ignoreStatic`.

## 4. Inspect Survived Mutants for Fake Tests

Inspect survived mutants before finishing—they frequently reveal **accidentally-passing fake tests** (for example, a test intended to guard a validation check whose fixture fails earlier for an unrelated reason, so deleting the production guard still leaves the suite green).

Separate survived mutants into:

- **Real gaps or suspected fake tests**: cite the exact production `file:line`, surviving mutation, and misleading test `file:line` when applicable.
- **Likely equivalent mutants**: mutations behaviorally indistinguishable from the original code.

List these gaps in the report rather than silently writing new tests unless the user asks to fix them.

## 5. Apply Pruning and Prove Equivalence (Authorized Only)

When authorized to delete confirmed redundant tests:

1. Delete only the confirmed redundant tests and any fixtures, golden files, mocks, or helpers left unused exclusively by them.
2. Re-run mutation testing over the **exact same mutant set** to prove the mutation score is equal or higher.
3. Run the kept suite **in random order** and **with each kept test isolated** to catch hidden shared-state dependencies where a deleted test previously initialized state.
4. Run the repository's standard checks for the touched package (lint, typecheck, tests).

## 6. Report

Respond in Chinese using UTF-8 with:

- A **before/after table** of test count, runtime, killed mutants, and mutation score over the identical mutant set. When runtime reduction is smaller than expected, name the slow essential tests that are the sole killers of real mutants.
- **Kept essential tests** with example uniquely killed mutants.
- **Deleted (or recommended-to-delete) redundant tests** plus removed test-only helpers or fixtures.
- **Out-of-scope / protected tests** preserved intact and why.
- **Survived-mutant gaps and suspected fake tests** (distinguished from likely equivalent mutants).
- **Exact commands run** and observed outcomes (including random-order and isolated rerun verification).
