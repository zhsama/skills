---
name: review-page
description: "Format plans, architecture or workflow comparisons, UI before/after changes, delivery acceptances, and exploratory concept or architecture explanations for minimal human reading effort. Use for plan reviews, visual UI A/B diffs, staged deliveries, technical concept/mechanism explanations, or when asked for a structured comparison. Skip cards for simple factual Q&A or trivial edits."
compatibility: "Pure Markdown across Codex, Antigravity, T3 Code, Claude Code, and Pi. Uses each host's native browser preview, screenshot, diagram, or inline HTML rendering tools; requires no runtime scripts."
---

# Review page

Turn multi-turn agent work into a single scannable page a human can judge in **30–60 seconds** without reading logs or chasing links. Reply in the user's chosen language.

## When to use vs. skip

- **Use Plan / Acceptance pages** for plan/design reviews (**Plan Page**), finished deliveries (**Acceptance Page**), architecture/workflow comparisons, UI/visual changes, and genuine multi-option trade-offs.
- **Use Visual Explainer mode** for exploratory research, technical surveys, or concept/mechanism explanations (e.g., explaining an ML/system architecture, protocol, or comparing frameworks):
  1. Lead with a **1-sentence first-principles core** (no encyclopedia intro).
  2. **Visual first, never ASCII/`text` pseudo-diagrams**: read [references/visual-and-ui-diffs.md](references/visual-and-ui-diffs.md) and render a clean mechanism diagram or side-by-side comparison board using the host's native rendering tool (`html_preview` → inspect PNG via `read_file` → `html_render` on inline-HTML hosts; Mermaid + compact table on Markdown-only hosts).
  3. **Hard prose budget (≤1 screen below the visual — ~300–600 Chinese chars / ~250 English words)**: cover only the 2–3 load-bearing mechanisms or trade-offs, then offer 2–3 optional follow-up directions instead of dumping a 2,000-word essay.
  4. **Zero acceptance boilerplate**: do **not** append `Observed verification`, `Residual risks`, or `Decisions needed` sections to learning or survey replies.
- **Skip cards completely** for simple factual questions, one-line repairs, internal refactors with no user-visible impact, or progress updates — answer directly in 1–3 plain sentences with no `html_render` call.

## Two page kinds and attention budgets

Choose the page kind that matches the moment. Fewer items are better.

### 1. Plan page (`方案页`, before implementation — 60-second read)

1. **Outcome headline + summary (≤2 sentences)**: state today's problem and what changes for the user, with no internal ticket/task IDs in the title.
2. **Before vs. After (≤5 planned results)**: juxtapose how it works today against the proposed state using a clean diagram, comparison table, or before/after mock/screen. Group minor tweaks into one concise list.
3. **Decisions needed (`needs_user`, 0–3 items max)**: include *only* choices the user might actually change (irreversible actions, scope/behavior shifts, costs, UX/wording left open). **Title each item by what you chose** (e.g., *"Cap retries at 3"*, not *"Retry policy"*), and state why plus what the alternative gives or costs.
4. **Honest boundaries**: list unchecked assumptions with stakes/fallback (`unsure`, ≤3) and anything expected but intentionally excluded (`left_out`, ≤3).

### 2. Acceptance page (`验收页`, after implementation — 30-second read)

1. **Outcome headline + summary (≤2 sentences)**: state what is different for the user and whether it is live/released yet (merged ≠ released).
2. **Before vs. After (`now`, ≤5 key results)**: show the visible difference first — real same-state UI screenshots, exact copied runtime output, or concrete before/after structure/metrics.
3. **Observed verification & gaps (facts only)**: report exact commands run on the final candidate (`git rev-parse --short HEAD`), changed + preserved behavior checks, and surface anything `not_done` or `not_checked` upfront.
4. **Decisions needed (`needs_user`, 0–3 items max)**: only choices genuinely awaiting human judgment; otherwise write `None — ready to proceed / merge.`

## Non-negotiable evidence rules

- **Facts only**: every claim traces to real `git diff`, file paths, or executed command output. Never disguise guesses as observations.
- **Never attach an unviewed image**: open every captured screenshot or rendered preview yourself (`read_file`) after its last edit before showing it to the user.
- **Zero process diary**: omit *"first I searched X, then I tried Y"*. Put commands, file paths, and technical trails concisely in verification or supporting specs — not scattered across narrative paragraphs.
- **Visual & host-adaptive rendering**: read [references/visual-and-ui-diffs.md](references/visual-and-ui-diffs.md) whenever presenting Before vs. After comparisons, UI screenshots, architecture/flow diagrams, or structured comparison boards — on inline-HTML hosts (`html_preview` + `html_render`), render the visual board natively instead of falling back to ASCII or raw Mermaid blocks.
