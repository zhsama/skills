# Commits

## Prepare the Exact Change

Read status, the staged and unstaged diffs, relevant untracked files, and the recent commit convention. Identify the authorized change before staging. Stage explicit paths or hunks when other work is present; do not sweep unrelated files into the commit.

Split changes into atomic commits so each commit represents one coherent, independently reviewable logical change rather than bundling multiple changes into a single large commit. This applies both to direct commit requests and when committing uncommitted changes before pushing for a PR. Separate unrelated fixes, refactors, and dependency changes. Keep a production change, its regression test, and required documentation together when they establish one atomic behavior. Split or reorder unpublished commits when organizing history is in scope; do not silently rewrite published commits.

## Validate and Commit

Run the checks required by the repository and the focused checks that exercise the changed behavior. Inspect the final staged diff and run `git diff --cached --check`. Every commit must be cryptographically signed (using `git commit -S` or active `commit.gpgsign=true`). Do not disable hooks, bypass signing (`--no-gpg-sign`), or weaken checks to get a commit through; if signing is unconfigured or fails, stop and report it instead of creating an unsigned commit.

When formatting or hooks change files, inspect those changes, preserve any unstaged work, and ensure the relevant validation covers the final staged content. Reuse valid observations for unchanged content instead of repeating every expensive check without cause.

Use a concise message explaining the change and its reason, following the repository's convention. After committing, confirm the commit carries a signature (`git show --no-patch --pretty=raw HEAD` showing `gpgsig`, or `git log -1 --show-signature` when verification keys are configured), inspect the commit's changed paths and worktree status, and report the hash, signature status, and actual validation performed. A commit request alone does not authorize a push.

## Push

Check the target remote and branch and whether a PR already exists. Use a normal push for new commits. If the remote has advanced, inspect the divergence and report the reconciliation needed; do not discard remote work or force a rejected push.

For a stack, read [Stacks](stacks.md) before publishing. Some `gh stack` commands use force-with-lease internally even when their names sound like an ordinary push or sync.
