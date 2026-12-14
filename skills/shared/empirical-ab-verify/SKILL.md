---
name: empirical-ab-verify
description: "Empirically verify high-risk code-review findings, migration regressions, bug hypotheses, performance claims, or proposed fixes in isolated live environments using Base vs Candidate (and optional Minimal Patch) A/B probes with negative controls. Classifies every claim strictly as CONFIRMED LIVE, OVERSTATED, REFUTED, BLOCKED, or NEW BUG while leaving the source checkout untouched. Use when code reading alone cannot prove runtime behavior; use ablation-experiment instead when deciding whether existing code can be simplified."
compatibility: "Requires Node.js 20+ (22+ recommended) and Git for the bundled worktree and clean-teardown helper. Live probes use the target project's own runtime tools (HTTP servers, databases, browsers, reverse proxies, or bundlers)."
---

# Empirical A/B Verification

Turn static code-review hypotheses and proposed fixes into live, reproducible runtime evidence before merging or acting on them. Never upgrade code-reading speculation into a confirmed defect without executing the target behavior against real processes, builds, databases, browsers, or proxies.

Keep general code review in `simplified`, architecture-split preflight checklists in `split-architecture-review`, and simplification experiments that require pre-execution approval in `ablation-experiment`.

## Core Principles

1. **Never touch the user's primary checkout:** Run every build, patch, server, proxy, and database probe inside isolated detached worktrees and temporary directories. Leave the source repository byte-for-byte identical to its pre-run state.
2. **Always compare Base vs Candidate (A/B):** Reproducing an error on the candidate branch alone does not prove the PR introduced it. Run the exact same probe on **Arm A (Base)** and **Arm B (Candidate)** to separate `[Introduced by PR]` from `[Pre-existing on base]`.
3. **Every proposed fix requires a negative control (Arm C):** Testing only the failure trigger is insufficient—fixes frequently introduce subtle compatibility regressions (for example, a body-limit middleware rejecting valid small `Transfer-Encoding: chunked` requests, or a bundle split saving far less gzipped bytes than claimed). Every Arm C patch probe must verify both:
   - **Positive control:** the original failure or risk is resolved.
   - **Negative control:** valid adjacent traffic, error status paths, or build outputs remain intact.
4. **Strict evidence taxonomy (zero hand-waving):** Every claim ends with exactly one status:
   - `CONFIRMED LIVE` — reproduced end-to-end with raw command, exit code, HTTP status/headers, SQL error code, browser trace, or emitted artifact measurement.
   - `OVERSTATED` — the underlying mechanism exists, but real severity, magnitude (for example, gzipped bytes saved), or trigger conditions are materially smaller or narrower than claimed.
   - `REFUTED` — live execution disproved the claim under realistic inputs, with raw counter-evidence.
   - `BLOCKED` — a required external dependency or daemon (such as Docker daemon or production credentials) is unavailable; report the exact block instead of guessing.
   - `NEW BUG` — a real defect discovered during live probing outside the initial claim list.

## Step 1 — Isolate Worktrees and Resources

Use [ab-worktree.mjs](scripts/ab-worktree.mjs) to create isolated detached worktrees inside an ignored temporary directory (such as `<repo>/.local/ab-verify` or `/tmp/ab-verify-<id>`):

```sh
# 1. Create detached Base, Candidate, and optional Patch worktrees + manifest
node <skill-dir>/scripts/ab-worktree.mjs setup <repo-root> \
  --base <base-ref> --head <head-ref> --dir <tmp-dir> [--with-patch]
```

Isolation rules:
- Allocate dedicated high ephemeral TCP ports (for example, `42001–42020`) and isolated temp data/DB directories so probes never collide with local dev servers or databases.
- When running multiple independent verification tracks (for example, backend/DB, frontend/browser, build/proxy), give each track its own non-overlapping worktree and port range.

## Step 2 — Run Live Probes with Negative Controls

Load [Probe patterns](references/probe-patterns.md) for the domains relevant to the claims under test (HTTP/streaming, PostgreSQL/locks, Nginx/reverse proxy, SPA/browser/bundle, deploy image/timing benchmarks).

For each claim:
1. Pin exact inputs, environment variables, package versions, and commands.
2. Execute the identical probe on **Arm A (Base)** and **Arm B (Candidate)**.
3. If evaluating a proposed fix, apply the minimal temporary patch **only** inside the isolated `patch` (or candidate) worktree, run both the positive control and the negative control, and inspect raw responses/metrics.
4. Keep raw outputs, request traces, and temporary diffs inside `<tmp-dir>/evidence/` (never inside tracked repository directories).

## Step 3 — Tear Down and Prove Cleanliness

After finishing all probes, stop every spawned process and run both verification and teardown:

```sh
# 2. Verify source checkout is untouched and no test TCP listeners remain
node <skill-dir>/scripts/ab-worktree.mjs verify-clean <repo-root> \
  --manifest <tmp-dir>/manifest.json --ports 42001,42002

# 3. Remove detached worktrees and temporary directory safely
node <skill-dir>/scripts/ab-worktree.mjs teardown <repo-root> \
  --manifest <tmp-dir>/manifest.json
```

If `verify-clean` fails, stop the remaining listener or inspect the unexpected source-checkout delta before reporting completion.

## Reporting

Return a concise verification matrix followed by per-claim evidence:
1. **Environment & revisions:** exact Base SHA, Candidate SHA, runtime/tool versions (Node, bundler, DB, browser, Nginx), and any blocked capabilities.
2. **Verdict summary table:** Claim ID, Attribution (`Introduced by PR` / `Pre-existing on base`), Verdict (`CONFIRMED LIVE` / `OVERSTATED` / `REFUTED` / `BLOCKED` / `NEW BUG`), and 1-line empirical outcome.
3. **Per-claim evidence:** exact commands, Arm A vs Arm B (vs Arm C) raw results, negative-control outcome, and whether the proposed fix is safe as written or needs revision.
4. **Teardown confirmation:** `verify-clean` and `teardown` exit status proving the source repository is untouched and no listeners remain.
