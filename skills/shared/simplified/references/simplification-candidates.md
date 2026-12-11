# Simplification Candidates

Start with the requested outcome and its callers. For each relevant candidate, consider removing, inlining, or merging it. Identify the maintenance burden removed and what could break. A small change needs no written checklist.

## Contract and Ownership

- Check [ownership and reuse](simplicity-and-architecture.md#ownership-pass) before adding or moving code. Retain options, state, and types required by real consumers.
- Trace inputs and failures through [the responsible boundary](core-review.md#contracts-and-recovery). A TypeScript annotation alone cannot validate external data.
- Compare the obligations of a replacement with those of the existing platform or package capability. Evaluate tests by the regressions they actually detect.

## Source Organization

- **Comments:** keep professional English explanations of reasons and constraints. Remove comments that narrate the code, but preserve licenses, required directives, and necessary API documentation. Do not add environment-marker comments when the module boundary already makes the runtime clear.
- **Types:** keep private types beside their behavior. Extract to `types.ts` or a cohesive contract module when sharing or independent ownership warrants it. Derive from an owning schema or declaration instead of maintaining duplicate shapes. Avoid mechanical return annotations, exported private types, and a catch-all types file.
- **Constants:** colocate a value with its single owner. Extract a domain constant when consumers share the same invariant or configuration ownership. Do not centralize unrelated literals, turn every literal into a constant, or inline protocol/configuration values that need a name or separate owner.
- **Aliases and imports:** use explicit, traceable imports and preserve established project aliases. Add an alias only for a concrete navigation or boundary benefit. Keep its authoritative mapping consistent across compiler, build, test, and runtime resolution; prefer package exports across workspace packages. Avoid config-import side effects that rewrite other config files.
- **Moves and merges:** update the affected callers, exports, tests, and configuration together. A shorter file is not an improvement if it spreads one behavior across more places or exposes a private contract.

## Validation and Decisions

For authorized edits, validate each coherent batch with focused behavior, type, and lint checks. Run required repository checks and repeat affected checks when the behavior or evidence changes.

- A behavioral regression supports keeping the protection or finding an equivalent implementation.
- A compile or import failure can indicate an incomplete edit. An environment failure leaves the question open.
- A pass supports only the exercised behavior. Check the callers and contract before accepting equivalence.

Report what complexity was removed or retained and why, with observed validation and remaining uncertainty. Diff size may add context, but it is not the objective or proof of correctness.
