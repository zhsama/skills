# Cross-Module Simplification

Use the four passes for cross-module or comprehensive requests. Look for simpler designs even when the current code works. Require observable equivalence for edits made under simplification authority.

## Target and Behavior Baseline

1. Capture the explicit target and current worktree state. Include staged, unstaged, and untracked target files when the workspace is implied.
2. Read enough callers, callees, tests, schemas, types, public exports, and documentation to state the behavior being preserved.
3. Record the applicable contract dimensions:
   - Inputs, outputs, serialization, and data shape.
   - Error, fallback, recovery, retry, and logging semantics.
   - Side-effect count and ordering.
   - Async ordering, cancellation, cleanup, concurrency, and streaming behavior.
   - State identity, rendering, lifecycle, accessibility, and user-visible behavior.
   - Public types, exports, package boundaries, and supported runtimes.
4. Keep writes within the authorized target. Investigate owners outside it read-only.

Use the [candidate checklist](simplification-candidates.md) to guide the passes on this baseline.

## Four Independent Passes

Run every pass against the same target, diff, repository rules, and behavior baseline.

### Reuse

Find an existing repository capability with the same semantics. Consider a verified language, platform, framework, or dependency capability when it reduces total owned complexity. Accept reuse only when the semantic contract and ownership match.

### Simplification

Find redundant or derivable state, duplicate sources of truth, dead paths, deep control flow, forwarding wrappers, unused options, speculative extensibility, and compatibility code without a current contract. Name the direct form that performs the same job with fewer concepts.

### Efficiency

Find provably redundant computation, parsing, serialization, I/O, allocation, subscriptions, and retained environments. Distinguish removing objectively duplicate work from claiming a measured performance improvement. Treat reordering, concurrency, caching, memoization, and scheduling as contract-sensitive changes.

### Design and Ownership

Use the [ownership pass](simplicity-and-architecture.md#ownership-pass) to challenge the model, API, and placement behind repeated special cases or leaked implementation details. Check new and moved paths against actual neighboring modules, package exports, and dependency direction.

## Apply Domain Preferences

- Judge candidates against the [clean-code standard](simplicity-and-architecture.md#clean-code-standard).
- For TypeScript or schema changes, load `typescript-toolchain.md`; preserve type honesty and keep validation at the owning runtime boundary.
- For React or web changes, load `react-and-web.md`; verify state derivation, effect purpose, identity, lifecycle, browser support, and accessibility semantics.
- For dependency, parser, protocol, native, or OS changes, load `dependencies-and-runtime.md`; compare semantic fit and total dependency cost before replacement.
- For efficiency candidates, load `performance.md`; describe structural work removal accurately and reserve optimization claims for measured results.
- Load repository-specific rules as hard constraints. Keep repository-only policies out of these cross-project references.

## Candidate Record

For each finding, cite its lens, location, callers, concrete maintenance cost, owner, and proposed change. Use the rule basis and applicable complexity tags from [core review](core-review.md).

- For an equivalent cleanup, identify what disappears, the write scope, evidence of equivalence, validation, and residual risk.
- For a design proposal, explain the assumption causing the friction, the alternative, its benefit, and the contract or migration cost. A proposal can be valuable even when it exceeds the edit scope.

## Independent Discovery and One Writer

When agent delegation is allowed and available, assign the four passes to independent read-only reviewers and launch them concurrently up to the available capacity. Give each reviewer the same baseline and exactly one lens. Require candidate records and prohibit project-file edits.

Keep the main agent as the sole writer. Complete any undispatched passes locally. Disclose a missing independent review when the user requested one.

Complete discovery when all four passes returned or were executed sequentially, including passes that found no candidate.

## Preference and Equivalence Gate

Apply only authorized, compatible cleanups with concrete benefit, the right owner, and proportionate evidence for every affected contract dimension. Respect project rules, standards, and verified runtime behavior. Reject speculative abstractions, unjustified dependencies, conflicts between edits, and changes that overwrite unrelated work.

Leave uncertain equivalence for further verification. Report intentional contract changes as design proposals and suspected bugs separately. Both need explicit authority beyond cleanup before implementation.

## Editing and Validation

1. Deduplicate accepted changes and apply coherent batches in dependency order.
2. Inspect each contract-sensitive diff and clean up stale references caused by the edit. Follow [validation and decisions](simplification-candidates.md#validation-and-decisions) in the repository's required order.
3. Check final status and diff against the authorized scope. Account for each accepted or skipped item and each affected behavior with an observed result or named gap.
