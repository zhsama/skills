---
name: prune-dead-code
description: "Audit and remove unused files, exports, types, and dependencies in JavaScript/TypeScript repositories using Knip. Use when asked to find or prune dead code, unused exports, or unused dependencies. Audits stay read-only by default; apply deletions only when explicitly authorized."
compatibility: "Requires a JavaScript/TypeScript workspace with Node.js and a package manager (pnpm, npm, or npx) able to run knip."
---

# Prune Dead Code

Find and safely remove whole-repository dead code in JavaScript and TypeScript workspaces using Knip, separating verified dead assets from static-analysis false positives.

## Intent and Permission

Classify the request before touching files:

- `audit` (default, read-only): run Knip, inspect callers and dynamic wiring, separate confirmed dead code from false positives, and return a concrete deletion plan plus recommended `knip.json` ignores.
- `prune` (apply): delete only verified dead items when the user explicitly asks to prune, clean up, or remove them.

Keep unrelated workspace edits intact. Never rewrite git history or commit unless explicitly requested.

## 1. Run a Clean Baseline Scan

Inspect the workspace manifest, monorepo layout (`package.json`, `pnpm-workspace.yaml`), existing `knip.json` / `knip.config.*`, and build/test configs first.

Prefer the project's installed `knip` binary. When Knip is not installed, run it ephemerally without mutating `package.json` or lockfiles, saving machine-readable output to an ignored temporary path (such as `/tmp` or `.local/`):

```sh
pnpm dlx knip --reporter json > /tmp/knip-report.json
# or: npx --yes knip --reporter json > /tmp/knip-report.json
```

Inspect all five categories Knip reports:

1. Unused files
2. Unused dependencies (`dependencies`, `devDependencies`, `unlisted`)
3. Unused exports
4. Unused exported types
5. Duplicate exports

## 2. Verify Findings and Triage False Positives

Knip is static analysis—never blindly delete everything it reports. Verify candidates with repo-wide search (`rg`) and configuration inspection for common false-positive patterns:

- **Dynamic or CLI entrypoints**: scripts loaded via `node --import`, `tsx`, load-test harnesses (e.g., k6), migration/cron scripts, or shell wrappers outside `package.json` scripts.
- **Type-only and conformance files**: `*.types.ts(x)`, compile-time wire-conformance checks, `tsconfig` `include`/`types` entries, and framework virtual entrypoints (Next.js, Vite, Vitest, Storybook).
- **Public package APIs and barrels**: exports consumed by external packages, published `package.json#exports`, or workspace consumers outside Knip's detected entries.
- **Implicit runtime or tooling dependencies**: peer dependencies, Tailwind/PostCSS/Vite plugins, linter plugins, or packages imported dynamically by string name.

Classify every finding into one of three buckets:

1. **Confirmed dead (safe to remove)**: zero static or dynamic references verified in source, configs, scripts, and CI workflows.
2. **False positive / config gap**: genuinely used via dynamic loading or framework conventions—keep the code and record the minimal `knip.json` `entry`, `ignore`, or `ignoreDependencies` rule needed.
3. **Uncertain / owner decision**: public API exports, feature-flagged code, or cross-repo contracts—never delete silently; list with evidence and ask.

## 3. Apply Deletions in Safe Batches (Authorized Only)

Delete confirmed items in dependency order so removals cascade cleanly without churn:

1. **Unused files** first (dead modules, orphan UI components/helpers, orphan tests whose subject no longer exists).
2. **Unused exports and exported types**: remove the `export` keyword for internal-only symbols; delete the symbol itself only when it has no internal callers either.
3. **Unused dependencies**: remove via the repository's package manager (`vp remove`, `pnpm remove`, `npm uninstall`) so lockfiles stay consistent; check workspace catalog entries if used.
4. **Optional `knip.json`**: add or update `knip.json` only if the user asks to keep Knip configured in the repo or CI.

Re-run Knip after each batch to uncover newly orphaned transitive dead code left behind by deleted files.

## 4. Verify and Report

After edits (or after completing a read-only audit), run the repository's actual checks for touched packages (typecheck, lint, tests, build) and re-run Knip to measure the final state.

Respond in Chinese using UTF-8 with:

- A before/after summary table by category (unused files, dependencies, devDependencies, exports, types).
- Confirmed removals (or recommended removals in audit mode) with exact file paths.
- Excluded false positives with reasons (and minimal `knip.json` rules when useful).
- Uncertain items requiring a user decision.
- Exact verification commands run, observed outcomes, and any unverified surfaces.
