# Simplicity and Architecture

## Clean-Code Standard

Minimize what a maintainer must understand and keep in sync across all affected callers. Compare diff size only after accounting for correctness, ownership, and ongoing maintenance.

- Prefer one source of truth, fewer mutable states, narrow public surfaces, and explicit dependencies.
- Keep behavior near its owner. Split files when responsibilities, lifecycles, or reasons to change diverge.
- Use precise names and reserve comments for non-obvious constraints or transitions. See the [source-organization checklist](simplification-candidates.md#source-organization).

## Ownership Pass

Identify the rule callers rely on. Before choosing a path, find the closest comparable file and check how callers reach it. Search across features and packages by behavior, types, and operations to catch equivalents with different names.

If a future fix would have to land in multiple apps together, give the shared rule one owner. Prefer an existing package's public API. If the rule lives in one app, consider extracting just that rule into a module both can depend on. Keep independently changing policies local.

Repeated caller workarounds can point to a faulty model or API. Compare the design with a simpler representation or contract. For a plausible change grounded in actual use, trace which callers, packages, or stored data would need migration. Hide replaceable decisions and avoid building speculative extension points.

## Module and Package Boundaries

- Compare new directories and local helpers with the closest existing owner. Flag parallel structures or catch-all utilities when they split one responsibility or mix unrelated ones. Cite both paths and the concrete cost.
- Check runtime targets, dependency direction, and public entry points. Flag private cross-package imports.
- Keep platform-specific I/O at its boundary. Where runtimes must implement the same contract separately, check for shared contract tests.
- Extract a package when real consumers, independent ownership, runtime constraints, releases, or measured tooling costs justify it. Prefer extending a suitable existing package first.
- Use explicit exports where they clarify the public API. Evaluate barrels by the dependencies they expose. Use project references for a real project graph and measured build or editor benefits.

## Abstractions

Keep even a single-use abstraction when it names a domain concept, owns an invariant or state transition, isolates a volatile dependency, or defines a useful public API or TypeScript declaration. Inline wrappers whose only job is forwarding, renaming, or exposing unused options.

## Refactoring

- State the current pain, target boundary, dependency direction, risks, and validation before moving code.
- Separate mechanical moves from behavior changes when that materially improves review safety.
- Avoid line-range extraction that preserves the same transitive dependency bag.
- Keep compatibility only at real external/public boundaries and remove it after the migration window.
- Search for stale imports, exports, configs, stories, tests, generated artifacts, and old paths after moves.
- Judge success by reduced concepts, clearer ownership, smaller dependency surfaces, and preserved behavior rather than a flatter directory tree.
