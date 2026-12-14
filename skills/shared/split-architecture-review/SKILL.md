---
name: split-architecture-review
description: "Design and review architecture splits, framework migrations (such as splitting a full-stack app into a standalone SPA and API service), service extractions, and reverse-proxy boundaries. Audits governance drift, standalone backend production contracts, SPA startup recovery, secondary bundle reachability chains, and deploy-image bloat using a read-only preflight script and base-vs-PR attribution. Read-only by default; apply edits only when explicitly requested."
compatibility: "Requires Node.js 20+ (22+ recommended) for the bundled read-only preflight script. Git is recommended for base-vs-head attribution. Targets JavaScript/TypeScript web, API, monorepo, and reverse-proxy codebases."
---

# Split Architecture Review

Catch second-order failures that appear when splitting a monolith, leaving a full-stack framework (for example, Next.js to a standalone SPA + API server), extracting workspace packages, or introducing a reverse-proxy boundary.

Keep general TypeScript code-quality review and simplification in `simplified`, dead-code and Vitest suite cleanup in `dead-code-and-test-cleanup`, and live runtime proving in `empirical-ab-verify`.

## Scope and Permission

Separate intent from write permission:

- **Design:** Before writing migration code, settle the irreversible boundary contracts below so they do not require a second rewrite.
- **Review (default, read-only):** Run the bundled preflight script, inspect changed and newly introduced boundaries, and return findings with base-vs-PR attribution. Do not edit target files.
- **Apply:** Edit target files only when the user explicitly asks to fix or implement specific findings.

## Preflight Script (Read-Only)

Start every review or migration audit by running [audit-split-boundary.mjs](scripts/audit-split-boundary.mjs):

```sh
node <skill-dir>/scripts/audit-split-boundary.mjs <repo-root> [--base <ref>] [--scope <subdir>...] [--json]
```

What the script checks deterministically without modifying the workspace:
- **Reverse-proxy headers (`NGINX_HEADER_DROP`, `NGINX_MISSING_ALWAYS`):** Parses `nginx*.conf` blocks to catch child `location` `add_header` directives that silently drop inherited parent security headers, and security headers missing `always` on 4xx/5xx responses.
- **SPA startup hazards (`HTML_BLOCKING_EXTERNAL_RESOURCE`):** Flags render-blocking external stylesheets/fonts and synchronous external `<script>` tags in SPA HTML entrypoints.
- **Build & packaging parity (`DOCKERFILE_RAW_BUILD_BYPASS`, `PACKAGE_MISSING_SIDE_EFFECTS`, `CATALOG_DRIFT`, `INTERNAL_STAR_BARREL`):** Flags Dockerfiles invoking raw bundler commands when workspace scripts define broader build/typecheck gates, workspace packages missing `"sideEffects"`, workspace dependencies drifting from `pnpm-workspace.yaml` `catalog:`, and internal `export *` barrels.
- **Standalone shutdown candidates (`BACKEND_SHUTDOWN_CHECK`):** Locates standalone HTTP server entrypoints that lack `SIGTERM`/`SIGINT` handlers or fail to close database pools during shutdown (reported strictly as inspection candidates, not confirmed defects).
- **Base attribution:** When `--base <ref>` is supplied inside a Git checkout, tags each finding's file as `changed-in-branch` or `untouched-vs-base`.

## Load on Demand

Load only the reference files that match the boundaries touched by the design or PR:

| Boundary touched | Read |
| --- | --- |
| Lint/secret-scan configs, `Dockerfile`, `pnpm deploy`, workspace `exports`, `catalog:` | [Governance and packaging](references/governance-and-packaging.md) |
| Standalone API server, request limits, shutdown, env validation, SQL inputs, authz, side effects | [Backend contracts](references/backend-contracts.md) |
| SPA shell, lazy chunks, error boundaries, HTML recovery, host shortcuts, Nginx/reverse proxy | [SPA and proxy](references/spa-and-proxy.md) |

## Design Gate (Before Implementation)

When designing a split or framework migration, explicitly answer these five questions before coding:

1. **Package boundary and no-barrel default:** Are shared browser packages declared with `"sideEffects": false` and granular `exports`, with no internal `export *` barrels and no static imports of heavy modules from error or fallback pages?
2. **Standalone backend four contracts:** How are request body limits (with chunked/streaming compatibility), graceful shutdown (HTTP drain + DB pool close + telemetry flush), fail-closed env validation before DB writes, and dirty-input 4xx guards enforced?
3. **Authz and isolation single source of truth:** Which single query builder enforces tenant/visibility/soft-delete filtering across all endpoints, and which fail-closed allowlists control client-exposed modules and outbound fields?
4. **SPA partial-asset failure matrix:** What happens on entry JS 404, entry CSS 404, lazy route 404, bootstrap/dictionary 500, hung external fonts, and offline load—and what prevents React hydration/mounting from overwriting the fallback UI?
5. **Governance migration plan:** Which lint overrides, secret scanners, CI jobs, and `Dockerfile` build/deploy commands must move alongside the split code?

## Review Discipline and Attribution

1. **Mandatory Base-vs-PR attribution:** Tag every finding as `[Introduced by split]`, `[Pre-existing on base]`, or `[Attribution unverified]`. Do not blame a migration PR for untouched baseline debt.
2. **Trace the second static reachability chain:** When a PR splits or removes a heavy dependency from an entrypoint, inspect the full module graph or emitted bundle—not just the edited import—to verify that an error boundary, fallback shell, or barrel does not pull the module back into the initial load.
3. **Never present runtime speculation as confirmed bugs:** Static review cannot prove bundle gzip savings, chunk circularity, middleware streaming compatibility, PostgreSQL lock ordering, real Nginx 404 header inheritance, or production deploy-image size. Mark unexecuted runtime claims as `Hypothesis` and hand them off to `empirical-ab-verify` for live Base-vs-PR verification.
4. **Verify host-shell interaction collisions:** For moved or split UI views, check global keyboard shortcuts inside `[role="dialog"]`, IME composition (`isComposing` / `keyCode === 229`), `keepMounted` hidden refetches on `visibilitychange`, and concurrent `401` redirect storms.

## Reporting

Present results in this order:
1. **Preflight command and scope** (base ref, head ref, deterministic hits vs manual candidates).
2. **Findings grouped by attribution** (`[Introduced by split]` first, then `[Pre-existing on base]`), each with severity, exact file/line, concrete failure path, evidence status (`Verified statically` vs `Hypothesis — verify live`), and minimal repair direction.
3. **Unverified runtime hypotheses** recommended for `empirical-ab-verify`.
