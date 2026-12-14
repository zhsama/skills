# Governance and Packaging Checklist

When code moves out of a monolith into new apps or workspace packages, static gates frequently stay pointed at the old paths or silently lose coverage. Audit these five areas whenever a split touches build, lint, container, or package boundaries.

## 1. Lint and Static-Check Drift

- **Path and extension coverage:** Verify that lint configs (`oxlint`, `eslint`, `tsconfig`) cover every new app root and file extension (including `.jsx`/`.mjs`/`.cjs` scripts and generated-free config files).
- **Rule-set regressions during framework swaps:** When replacing a framework preset (for example, removing a Next.js lint override), verify that baseline correctness rules are not accidentally disabled or narrowed to a subset of files.
- **Typecheck coverage:** Confirm every new workspace package and standalone server entrypoint participates in the root `typecheck` command—and that no `tsconfig` excludes newly added runtime folders.

## 2. Secret and Security Scanner Drift

- **New roots and client-bundled data files:** Check secret-scanning and security workflows for hardcoded paths or file-extension filters. Client-bundled JSON/locale files (such as `messages/*.json`), static HTML entrypoints, and Nginx configs often slip outside JS/TS-only scans.
- **Public environment variable prefixing:** Confirm that splitting a frontend out of a full-stack app does not expose server-only secrets via Vite `VITE_*` / `define` / `envPrefix` or copy server env files into the SPA build stage.

## 3. Dockerfile vs `package.json` Build Parity

- **No silent CI/typecheck bypass:** Compare `Dockerfile` `RUN` build commands against the workspace's `package.json` `build` and `typecheck` scripts. Invoking raw `vite build` or `tsup` in Docker can skip `tsc --noEmit`, schema generation, or post-build asset existence gates that local scripts enforce.
- **Asset-existence gates:** When a container copies built SPA assets into an Nginx or API image, verify the build fails loudly if expected outputs (`index.html`, manifest, server entry) are missing.

## 4. Production Deploy Image Bloat (`pnpm deploy --prod`)

- **Phantom optional peers and dev/framework leftovers:** Full-stack splits often leave old framework packages, native compilers, or browser test tooling (`next`, `@next/swc-*`, `playwright`, test runners) reachable in production deploy trees through hoisted or optional peer dependencies.
- **Verify against real deployed output:** Do not guess deploy size from `package.json` alone. Run `pnpm deploy --prod` (or inspect the built runtime stage) to verify actual shipped bytes and dependencies, and route container/runtime size checks to `empirical-ab-verify`.

## 5. Workspace Package Boundaries and `catalog:`

- **Tree-shaking metadata:** Shared packages consumed by a browser bundle should declare `"sideEffects": false` (or an explicit list of side-effectful CSS/polyfill files) and granular `"exports"` subpaths rather than a single monolithic root export.
- **No internal `export *` barrels:** Avoid pure re-export barrels inside apps and internal folders; they hide circular dependencies, break dead-code detection, and create secondary bundle reachability chains.
- **Dependency alignment:** When the monorepo uses `pnpm-workspace.yaml` `catalog:`, keep shared dependencies (framework, router, query, UI primitives, TypeScript, bundler) aligned on `catalog:` rather than pinning duplicate versions per package.
- **No transparent passthrough wrappers:** Do not introduce 1:1 thin wrapper layers solely to preserve an old framework's folder shape. A boundary wrapper earns its keep only when it enforces protocol translation, polymorphism, or isolation.
