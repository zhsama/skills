# Live A/B Probe Patterns and Negative Controls

Use these patterns to avoid false positives, overstated claims, and regressions hidden inside proposed fixes.

## 1. HTTP Middleware, Body Limits, and Streaming

- **Positive control (oversized payload):** Send an oversized body (both with explicit `Content-Length` and streamed with `Transfer-Encoding: chunked`) against the real server process on Arm A, Arm B, and Arm C. Verify exact HTTP status (`413`) and that downstream handlers do not execute.
- **Negative control (chunked & small valid bodies):** Send a valid small JSON/form payload **without `Content-Length`** using `Transfer-Encoding: chunked` (via Node `http.request` or `curl -H "Transfer-Encoding: chunked"`). Many naive body-limit middlewares either fail when `Content-Length` is absent or consume the request stream so the downstream JSON parser throws `500`.
- **Route exceptions:** Test any streaming, webhook, or file-upload route that intentionally accepts larger payloads or raw signatures.

## 2. Database, SQL Validation, and Lock Ordering

- **Dirty-input 4xx vs 500:** Send malformed UUIDs, out-of-range dates (including year `0000` and invalid calendar days), and bad enums against a real PostgreSQL engine (native or PGlite). Record exact SQLSTATE (`22P02`, `22008`) vs HTTP status on Base vs Candidate.
- **Lock-order / deadlock claims:** Never conclude a deadlock exists purely by reading SQL statements. Open two real concurrent DB connections, execute the exact transaction steps in an interleaved order, and query `pg_locks` (`relation`, `mode`, `granted`) after each statement—foreign-key `INSERT`/`UPDATE` statements implicitly acquire `FOR KEY SHARE` locks on parent rows that often prevent the suspected inversion.

## 3. Reverse Proxy and Nginx Behavior

- **Run real Nginx against the real config:** Launch an isolated `nginx -p <tmp-prefix> -c <tmp-nginx.conf> -g "daemon off; pid <tmp-prefix>/nginx.pid;"` bound to a high ephemeral port pointing to mock or real upstreams.
- **Test both 2xx and 4xx/5xx paths:** Probe normal SPA routes (`/`), hashed assets (`/assets/...`), API paths (`/api/...`), missing paths (`/does-not-exist`), and abnormal slash paths (`//login`, `/api//missing`) with `curl -sS -D - -o /dev/null`.
- **Verify `add_header` inheritance and `always`:** Check whether security headers (`Referrer-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `CSP`) survive on **both** `200` and `404` responses across every `location` block.

## 4. SPA Startup, Bundle Savings, and Browser Interactions

- **Bundle savings (gzipped bytes, not guesses):** Run the real production build on Arm A, Arm B, and Arm C; compare exact emitted entry chunk sizes (raw and `gzip -c | wc -c`) and inspect the real chunk import graph for circular imports rather than guessing from source files.
- **Startup failure & blocking resources:** Launch real headless Chromium (for example, Playwright) against the built SPA:
  - Stall or fail external stylesheet/font requests (`fonts.googleapis.com`) to measure real first-paint delay or hang duration.
  - Return `404` for the main CSS or JS asset and verify whether the inline recovery UI survives React mounting into `#root`.
- **Host-shell interactions:**
  - Open a modal/dialog with unsaved draft input and press global shell navigation keys (for example, `B`, `G`, `Escape`) and IME composition events (`compositionstart` / `keydown` with `isComposing: true` / `compositionend`) to verify drafts are not discarded.
  - Close a `keepMounted` dialog/drawer, trigger `visibilitychange` (`hidden` → `visible`), and record network requests to prove hidden views do not refetch.

## 5. Deploy Image Size, Lint Coverage, and Timing Benchmarks

- **Deploy bloat:** Run `pnpm deploy --prod <tmp-dir>` (or inspect the built runtime stage when Docker daemon is available) and measure real directory sizes (`du -sh`) for unexpected packages (old frameworks, native compilers, test runners). If Docker daemon is unavailable, mark container-image byte delta as `BLOCKED` while reporting the verified `pnpm deploy --prod` delta separately.
- **Lint rules:** Test lint configs against a real temporary file with an intentional violation (and against the full repository) rather than trusting config JSON structure alone.
- **Speedup / timing claims:** Run workloads **serially** (never concurrently on a shared machine), discard warm-up if appropriate, collect at least 5–7 alternating A/B repetitions (`A, B, A, B, ...`), and report median + min/max spread. If the difference falls inside run-to-run noise, classify the speedup claim as `REFUTED` or `OVERSTATED`.
