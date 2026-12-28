# Visual, UI A/B, and host-adaptive rendering

Load this guide whenever a review page includes **UI Before/After comparisons**, **screenshots**, **architecture diagrams**, or **inline HTML cards**. Stitch each host's native tools directly — never install packages, write custom server scripts, or launch throwaway web servers just to display a comparison.

---

## UI before/after capture protocol

Never describe a UI change in prose alone when real visuals can be captured.

1. **Capture true baseline (`before.png`) before editing**: screenshot the exact page/component at a fixed viewport (e.g., `1280×800` desktop or `390×844` mobile) with realistic content and stable state.
   - If you forgot before editing, capture from the pre-change commit (temp detached checkout or stash). **An intermediate step of the new flow is never a valid `before`.**
2. **Capture matching result (`after.png`)**: use the identical route, viewport size, theme, and data state.
3. **Focus the frame**: crop tightly to the changed region when layout outside it is unchanged, or keep full viewport when spacing/layout shifted.
4. **Mandatory self-check**: open both `before.png` and `after.png` with `read_file` after their last write to verify no blank screen, error overlay, broken asset, or size mismatch before rendering them to the user.

---

## Host-adaptive rendering

### Inline HTML hosts (e.g., T3 Code `html_preview` + `html_render`)

- Keep `html`, `body`, and the outer container transparent with no outer card, border, banner title, or side padding.
- Use theme CSS variables only (`--background`, `--foreground`, `--card`, `--muted-foreground`, `--secondary`, `--border`, `--primary`, `--success`, `--warning`, `--destructive`, `--info`, `--chart-1`..`--chart-6`, `--code-background`, `--radius`, `--font-sans`, `--font-mono`).
- Let content set height: never use `vh`/`vb`/`vmax` or `height: 100%` on `html`/`body`. Wrap wide tables in `overflow-x: auto`.
- Always call `html_preview` (check both dark/light when feasible), open the returned PNG with `read_file` to fix clipping/contrast/wrapping, then call `html_render` with the exact `contentHeight`.
- Keep the text reply below `html_render` complementary — never announce or restate the rendered card verbatim.

#### UI A/B interactive slider + side-by-side recipe (vanilla HTML/CSS/JS)

Use local absolute file paths (`<img src="/abs/path/before.png">`) so full-access hosts inline them automatically. Provide a clean toggle between **Side-by-Side** and **Split Slider**:

```html
<div class="ab-card">
  <div class="ab-head">
    <strong>UI 改前 vs 改后</strong>
    <div class="ab-tabs">
      <button type="button" data-mode="split" class="active">并排对比</button>
      <button type="button" data-mode="slider">拖动滑块</button>
    </div>
  </div>
  <div class="ab-split" data-panel="split">
    <figure><figcaption>Before · 改前</figcaption><img src="/abs/path/before.png" alt="Before" /></figure>
    <figure><figcaption>After · 改后</figcaption><img src="/abs/path/after.png" alt="After" /></figure>
  </div>
  <div class="ab-slider" data-panel="slider" hidden style="--pos: 50%">
    <img src="/abs/path/before.png" alt="Before" class="base" />
    <img src="/abs/path/after.png" alt="After" class="top" />
    <div class="divider"></div>
    <input type="range" min="0" max="100" value="50" aria-label="Before/After split" />
  </div>
</div>
```

Key CSS for `.ab-slider`: `position: relative; overflow: hidden;` with `.top { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; clip-path: inset(0 calc(100% - var(--pos)) 0 0); }`, `.divider { position: absolute; top: 0; bottom: 0; left: var(--pos); width: 2px; background: var(--primary); pointer-events: none; }`, and an invisible full-overlay `input[type=range]` updating `slider.style.setProperty('--pos', range.value + '%')`.

#### Architecture & workflow diagrams

- Prefer crisp responsive inline SVG (`viewBox`, theme CSS variables, zero crossing lines, readable labels at mobile width) over ASCII art.
- For pure component/design previews before backend wiring, render Before and After HTML/CSS components live side-by-side inside the same card.

### Markdown & Artifact hosts (Antigravity, Codex, Claude Code, Pi)

- Render UI comparisons in a two-column GFM table (`| Before | After |`) embedding absolute image paths, or write a single self-contained HTML comparison file when the user wants an interactive slider in their browser.
- Render architecture/flow changes with Mermaid (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram`) plus a compact Before/After Markdown table.
