# SPA Shell, Bundle Reachability, and Reverse-Proxy Boundaries

Splitting a frontend into a standalone SPA behind a reverse proxy introduces startup, bundle-graph, interaction, and HTTP-header failure modes that do not exist in a single server-rendered app.

## 1. Second Static Reachability Chain

When a PR claims to lazy-load or split a heavy module (SDK, RPC client, chart/editor runtime, billing shell, CSS bundle):
- Do **not** stop after checking that the main page uses `React.lazy` or dynamic `import()`.
- Trace **every other static import path** from the entry shell: error boundaries (`ErrorBoundary`, `page-error.tsx`), root providers, fallback layouts, auth shells, and `index.ts` re-export barrels.
- A single static import from an error/fallback component into a feature shell can pull the entire feature graph and its CSS right back into the initial entry chunk.
- Measure actual emitted gzipped chunks before and after (`empirical-ab-verify`) instead of estimating savings from source lines.

## 2. SPA Six-State Partial-Asset Failure Recovery Matrix

Audit how the SPA behaves under all six startup failure states—not just the happy path:

| Failure mode | Required behavior to verify |
| --- | --- |
| Entry JS `404` / syntax error (stale HTML after deploy) | Inline recovery bootstrap catches failure, performs bounded reload (with retry budget / loop guard), and renders an actionable fallback if still failing. |
| Entry CSS `404` / load failure | Recovery detects failed stylesheet load **and prevents React mount from silently wiping out the fallback UI inside `#root`**. |
| Lazy route chunk `404` after deploy | Route error boundary or `vite:preloadError` handler detects chunk load failure and offers bounded reload without infinite refresh loops. |
| Bootstrap / dictionary / session API `500` | Renders explicit retryable error state instead of blank screen, stuck spinner, or redirect loop. |
| External font / third-party CDN hang (offline or blocked network) | Never place render-blocking external `<link rel="stylesheet">` (for example, `fonts.googleapis.com`) or synchronous external `<script>` in `index.html`. Self-host critical fonts or load asynchronously with `font-display: swap`. |
| Offline load | Fails cleanly with readable fallback rather than hanging indefinitely on third-party assets. |

## 3. Host-Shell Interaction Collisions

Review moved components inside their full mounted shell, not in isolation:
- **Global shortcuts vs dialogs/inputs:** Verify shell-level keyboard listeners ignore events originating inside `[role="dialog"]`, `[role="alertdialog"]`, inputs/textareas/contenteditable elements, or while modifiers are active—otherwise pressing a navigation hotkey (for example, `B` or `G`) inside a modal discards an unsaved draft.
- **IME composition:** Verify Enter/Escape/shortcut handlers check `event.isComposing || event.nativeEvent.isComposing || event.keyCode === 229` so CJK/IME confirmation never submits forms or closes dialogs prematurely.
- **Hidden refetch and timer leaks (`keepMounted`):** Verify closed dialogs, drawers, and popovers disable queries (`enabled: open`), cancel subscriptions, and clear timers so `visibilitychange` or `refetchOnWindowFocus` does not fire background requests for unmounted/hidden UI.
- **Concurrent `401` / auth failure storms:** Verify parallel API calls failing with `401` coalesce into a single re-auth/redirect flow instead of firing duplicate toasts or thrashing router history.

## 4. Reverse-Proxy and Nginx Traps

- **`add_header` inheritance reset:** In Nginx, adding **any** `add_header` directive inside a `location` block (for example, `Cache-Control` on `/assets/` or `index.html`) silently drops **all** `add_header` directives inherited from the enclosing `server` or `http` block. Re-declare shared security headers via an included snippet in every `location` that defines `add_header`.
- **Missing `always` on security headers:** Without the `always` keyword, Nginx omits `add_header` on `4xx` and `5xx` responses (including `404` pages and normalized error responses). Security headers (`Referrer-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`, `Strict-Transport-Security`) must include `always`.
- **Path normalization and double slashes:** Check how `merge_slashes`, trailing-slash redirects, and `location` prefix matching behave on paths like `//login` or `/api//health` across both `200` and `404` responses.
- **SPA fallback vs API 404 boundary:** Ensure `/api/*` (and health/webhook/asset paths) return real backend `404`/status codes and **never** fall through to `try_files ... /index.html` (which turns broken API/asset URLs into `200 OK` HTML).
- **Cache split:** Serve hashed immutable assets with long-lived `Cache-Control: public, max-age=31536000, immutable` and `index.html` with `Cache-Control: no-cache` (never immutable) so deploys do not pin users to deleted chunk hashes.
