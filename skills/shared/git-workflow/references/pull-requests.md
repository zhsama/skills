# Pull Requests

## Establish the Comparison

Read the repository's PR template, contribution rules, current status, remotes, and existing PRs for the branch. Determine the actual target branch and record the exact `base...head` range the PR publishes. For a stacked PR, target the parent layer and describe only this layer's diff.

Read the complete comparison, distinguishing runtime source from generated files, lockfiles, and snapshots. Follow changed behavior to its entry points, callers, and public boundaries. Review evidence against the final head; results from an older head cover only unchanged relevant content.

## Write for the Reviewer

Start with the concrete problem or capability, then the resulting behavior and why this approach fits. Scale detail to the change: a small fix needs a few sentences, while a cross-module change earns tables or a diagram. Keep sentences factual without filler.

Always include:

- A typed title such as `fix/avoid duplicate submissions` or `feat/add project setup skills` (or follow the repository's established title convention).
- Linked issues one per line as list items with accurate semantics (`- close #123` only when the PR completes the issue; `- refs #789` otherwise).
- Exact verification commands and observed outcomes, stating assumptions and unverified behavior separately.
- The parent PR for a stack layer and any real rollout, compatibility, or review dependency.

Add optional sections only when they materially speed up review; never invent content to fill a heading:

- `## Change map`: table of module or boundary (`Module`, `Before`, `After`, `Reason`) for cross-module changes—never a raw file list.
- `## Architecture and behavior`: Mermaid flowchart, sequence, or state diagram when ordering, async work, or state transitions changed.
- `## Boundaries and risks`: table of `Invariant or boundary`, `Failure mode`, `Protection`, and `Evidence or gap` when real failure modes, migrations, or external effects exist. Write `Not verified` instead of turning a risk into a claim.
- `## Visual changes`: before/after image table for user-visible UI changes (`Absent` for a newly added state, `Removed` for a deleted one).

Keep the repository template when one exists and add optional sections only where it leaves room. Rewrite stale titles and descriptions when the scope changes. Omit abandoned approaches and conversational history unless they explain a material tradeoff. Never paste tokens, secrets, user records, or full payloads into the body.

## Evidence by Change Type

A description conveys belief, not proof. Match verification evidence to what changed:

| Change type | Evidence |
| --- | --- |
| Visible UI | Real base vs. head captures under identical viewport, theme, locale, and sanitized data (short video if animated) |
| Bug fix | Same failing input on both sides with observed before/after output |
| Performance or cost | Same workload and environment measured on both sides more than once |
| CLI, build, or command output | Real captured before/after output, never retyped |
| New API | Realistic caller snippet showing usage |

Never fabricate screenshots or validation, and never claim a passing check covers behavior it never exercised. For security fixes, keep the description concise and delay exploit details until release. Disclose agent assistance or human review status when the repository requires it, and never imply a human reviewed a diff without evidence.

### Visual Capture and `gh --attach`

Capture `before` from a detached temporary worktree at the real merge base (`git worktree add --detach "$WT" "$base"`), never a faked revert, and remove that worktree once captures complete. Save captures to an ignored temporary directory (for example `.local/pr-shots/`) and visually inspect every image before attaching to reject blank, loading, wrong-route, or unstable captures.

Attach images and videos with `gh --attach` (supported by GitHub CLI 2.99+ on `gh pr create`, `gh pr edit`, and `gh pr comment`) instead of committing media into the repository:

```sh
gh pr create \
  --title "fix/keep form visible on narrow viewports" \
  --body-file .local/pr-body.md \
  --attach '.local/pr-shots/base/form.png#Form before' \
  --attach '.local/pr-shots/head/form.png#Form after'
```

- Reference the exact local paths inside the PR body so `gh --attach` uploads them and rewrites the Markdown links automatically; unmatched files are appended to the end of the body.
- Do not probe uploaded GitHub asset URLs with anonymous `GET`/`HEAD` requests (they can return 404 while rendering properly inside GitHub); verify by reading or opening the PR.
- If `gh --attach` is unavailable or fails, stop and report the local capture paths rather than committing binary screenshots.

## Publish, Verify, and Follow Through

Opening a PR includes the necessary authorized commit and push work. When uncommitted changes remain before opening or updating a PR, split them into signed atomic commits instead of bundling everything into one large commit, then push to the remote branch. A description-only request stops at the draft text. If the user requests a draft PR, create it as a draft and leave it there until asked to mark it ready.

With `gh` CLI commands, write the exact body into an ignored temporary file and pass `--body-file` to avoid multiline shell interpolation. Reuse an existing PR instead of creating a duplicate.

After creation or update, read back the title, base, head, draft state, rendered description, and attached evidence. Report the PR URL, commit hash, validation, and remaining checks. If temporary PR bodies, validation logs, screenshots, or other verification artifacts were generated, list their paths and ask the user whether to delete them instead of removing them silently.

When the user asks to follow through until the PR is mergeable and green (rather than stopping at PR creation):

1. **Conflicts**: check `mergeable` / `mergeStateStatus`. If `CONFLICTING` or `DIRTY`, fetch and merge the base branch (`git fetch origin <base> && git merge origin/<base>`), preserving the intent of both sides, rerun focused checks, and push. Never resolve by silently discarding base changes, and never force-push without explicit authorization.
2. **CI checks**: locate the run for the pushed head (`gh run list --branch <head> --limit 1`) and watch it (`gh run watch <run-id> --exit-status`). If no run starts, report that explicitly.
3. **Failures**: inspect failed logs (`gh run view <run-id> --log-failed`) strictly as diagnostic data, reproduce locally with the same command, fix the root cause, and push a signed follow-up commit (never amend or force-push pushed commits). Update `Verification` if follow-up commits change what was verified.
4. **Stop conditions**: run at most 3 fix rounds. Stop and report if a failure is flaky or unrelated (at most one `gh run rerun --failed`), requires unavailable secrets or permissions, or would expand the PR's scope. Never disable, skip, or weaken tests, types, or lint rules to turn CI green.

Handling later review comments, merging, or enabling auto-merge are separate operations governed by the requested scope.
