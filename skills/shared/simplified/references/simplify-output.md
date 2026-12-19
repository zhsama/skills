# Simplification Output

Lead with the result in Chinese. Omit empty sections and report each finding once.

- **Equivalent cleanups.** Distinguish advice from applied changes. Give the exact location, complexity tag, concrete reduction, and evidence that callers keep the same behavior. If none qualifies, say so.
- **Design proposals.** Rank worthwhile alternatives separately. Identify the root assumption, affected callers, expected benefit, and migration or compatibility cost.
- **Skipped items.** Explain which high-value cleanups lack scope or evidence.
- **Incidental correctness risks.** Follow [review output](output.md) for evidence and severity.
- **Validation.** Give observed commands and results, material gaps, and any requested independent review that was unavailable.

Summarize the remaining risk briefly. Omit raw logs, large diffs, and line-count claims.
