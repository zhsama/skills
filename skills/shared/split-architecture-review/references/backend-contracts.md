# Standalone Backend Production Contracts

Full-stack frameworks hide several runtime guarantees (request parsing, process lifecycle, error translation). When extracting a standalone API server (Hono, Express, Fastify, Node HTTP, Bun), verify all six contracts explicitly.

## 1. Request Body Limits and Streaming Compatibility

- **Dual-layer limits:** Enforce payload size limits at both the reverse proxy / ingress (for example, `client_max_body_size`) and the application layer, with route-specific overrides for uploads or streaming endpoints.
- **Chunked and streaming negative control:** Never assume a `bodyLimit` middleware only checks `Content-Length`. Verify—ideally live via `empirical-ab-verify`—that:
  - Oversized payloads are rejected with `413 Payload Too Large` before buffering unbounded memory.
  - Small `Transfer-Encoding: chunked` requests (without `Content-Length`), SSE/streaming routes, and downstream JSON/form parsers still succeed without stream-already-consumed `500` errors.

## 2. Graceful Shutdown Closure

A standalone server that only calls `server.close()` is incomplete. Verify the full shutdown chain on `SIGTERM` and `SIGINT`:
1. Stop accepting new connections and drain in-flight HTTP requests with a bounded timeout.
2. Close database connection pools (`pool.end()`, `sql.end()`, `prisma.$disconnect()`) and cache/queue clients.
3. Flush telemetry, logs, and metrics buffers before exiting.
4. Guard against duplicate signals so a second `SIGTERM` does not double-close or hang shutdown.

## 3. Fail-Closed Configuration Before Writes

- **Validate required environment variables before mutating state:** Never insert a database row or charge a quota and then throw while reading a missing secret/URL/key afterward, leaving orphan records behind.
- **Startup vs per-request failure:** Fail fast at startup for globally required config; for optional integration configs, validate completely before starting a transaction or external call.

## 4. Expected Dirty-Input 4xx Guards Before SQL

- Validate untrusted route params, query strings, headers, and bodies **before** passing them into database queries:
  - UUIDs / numeric IDs (avoid PostgreSQL `22P02` invalid input syntax leaking as HTTP `500`).
  - Dates, timestamps, and calendar ranges (including year `0000`, invalid month/day, inverted ranges that trigger PostgreSQL `22008` datetime field overflow).
  - Enum values, pagination bounds (`limit`/`offset` caps), and sort columns.
- Verify error handlers map validation errors to structured `400`/`422` responses without leaking SQL text or internal stack traces.

## 5. Single Source of Truth for Authz, Visibility, and Allowlists

- **Centralized scope query builder:** Tenant isolation (`organizationId`, `workspaceId`), soft-delete (`deletedAt IS NULL`), and visibility flags (`enabled`, `directoryVisible`) must come from one shared query builder or scope helper—never hand-written separately in every route (otherwise auxiliary routes such as `/options`, `/export`, or `/search` silently leak cross-tenant or hidden rows).
- **Fail-closed allowlists over denylists:** For client-exposed auth/SDK subpaths, CORS origins, redirect targets, and outbound response/log payloads, allowlist permitted items explicitly rather than stripping known-bad fields.

## 6. Concurrency Invariants and DB-Commit-Before-External-Side-Effects

- **Write invariants:** For multi-writer resources (balances, allowances, drafts, jobs), document and enforce monotonic version checks, lock acquisition order (accounting for foreign-key `FOR KEY SHARE` locks), and conflict resolution (`409` or atomic upsert/CAS).
- **External deletion / side-effect ordering:** Never delete an external object (S3 file, webhook, provider key) before the database transaction commits. Inside the DB transaction, atomically revoke logical access and enqueue a durable cleanup record; execute the external deletion only after commit, with idempotent retry on failure.
