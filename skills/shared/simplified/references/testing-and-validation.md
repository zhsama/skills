# Testing and Validation

## Risk-Based Tests

Follow the project's test policy. Choose the smallest check that reaches the boundary where the failure can occur.

- Unit or property tests for pure algorithms and domain transformations.
- Integration or contract tests for schemas, databases, RPC, filesystems, queues, caches, SDKs, and runtime boundaries.
- Component tests for user-visible UI behavior and accessibility contracts.
- End-to-end tests for critical user workflows and cross-boundary integration.
- Type tests for public TypeScript API behavior and declaration contracts.
- Visual, browser, device, or platform tests for rendering and native behavior.
- Reproducible benchmarks, traces, or regression budgets for performance changes.

## Test Quality

Derive expectations from requirements, real callers, and established behavior before consulting the proposed implementation. Identify what should change and which neighboring cases must keep working. Ask which plausible wrong implementation could still pass.

- Exercise the real behavior or collaboration under test. Substitute only dependencies outside that claim. A fixture that supplies the expected result proves nothing about how it was produced.
- Assert observable results or state transitions. In UI tests prefer roles, labels, text, and explicit test contracts.
- Isolate data and control time, randomness, and ordering where relevant. Choose edge cases from actual failure modes.

## Validation Claims

- For a testable bug, reproduce the original behavioral failure before the fix when practical and confirm it passes afterward. Check the failure reason. A broken test setup cannot establish a regression.
- Compare at-risk existing behavior before and after the change through the same entry point. Cover affected consumers of shared code. Identify missing baseline evidence explicitly.
- Run focused tests and required repository checks. Report observed commands, results, and material gaps.
- For refactors, validate public imports, package exports, generated artifacts, route/registry invariants, and stale paths in addition to runtime behavior.
- For dependency upgrades, validate the migration guide, breaking changes, affected usage, lockfile, declarations, build output, and runtime matrix.
