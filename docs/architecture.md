# Bagi.in architecture

Bagi.in separates presentation clients from a single NestJS API deployed as a serverless Vercel project. All database access, authorization, storage URL signing, bill math, and push delivery go through the API. Clients never talk to PostgreSQL or PostgREST directly.

## System overview

```mermaid
flowchart LR
  subgraph Clients
    Web["Web PWA (apps/web, Next.js 16)"]
    Android["Android App (apps/android, Compose)"]
    Guest["Guest Browser (/b/:token)"]
  end

  subgraph VercelAPI["Vercel Project 1: bagiin-api"]
    API["NestJS 12 API (/api/index)"]
    Cleanup["Vercel Schedule: cleanup-media (03:00 WIB)"]
  end

  subgraph Supabase["Supabase (ap-southeast-1)"]
    Auth["Auth + JWKS"]
    DB["PostgreSQL via Supavisor (:6543)"]
    Storage["Private Storage (receipts, payment-proofs, qris-codes)"]
  end

  FCM["FCM HTTP v1 API"]

  Web -->|"Bearer JWT / HTTPS"| API
  Android -->|"Bearer JWT / HTTPS"| API
  Guest -->|"Share token / HTTPS"| API
  Web -->|"Google OAuth PKCE"| Auth
  Android -->|"Credential Manager ID token"| Auth
  Web -.->|"Signed upload/read URLs"| Storage
  Android -.->|"Signed upload/read URLs"| Storage
  Guest -.->|"Signed proof upload URL"| Storage
  API -->|"Verify JWT via JWKS"| Auth
  API -->|"Drizzle ORM (postgres)"| DB
  API -->|"Mint signed URLs / delete"| Storage
  API -->|"RS256 OAuth + send (3.5s timeout)"| FCM
  FCM --> Android
  FCM --> Web
  Cleanup -->|"Delete expired media"| Storage
  Cleanup -->|"Null paths, purge keys"| DB
```

## Components

| Component | Stack | Responsibilities |
| --- | --- | --- |
| `apps/api` | NestJS 12, Express 5, Drizzle ORM, `postgres`, `jose`, `zod`, `@vercel/schedules` | JWT verification, ownership checks, integer bill calculation, group debt simplification, idempotency, signed storage URLs, FCM HTTP v1 delivery, OpenAPI export, and scheduled media cleanup. |
| `apps/web` | Next.js 16 App Router, React 19, Tailwind CSS 4, `@supabase/supabase-js` | Authenticated bill and group UI, `/b/[token]` guest claiming flow, Google OAuth PKCE callback (`/auth/callback`), camera capture (`capture="environment"`), receipt zoom viewer, service worker push handling (`public/sw.js`), and iOS Safari installation hints. |
| `apps/android` | Kotlin, Jetpack Compose, `io.github.suqi8.coui.kmp:coui-ui:2.3.0`, OkHttp, kotlinx.serialization | Native UI using the same `docs/openapi.json` contract, Google Credential Manager sign-in (`grant_type=id_token`), Keystore AES-256-GCM session storage (`SecurePrefs.kt`), `FileProvider` camera capture, client-side image compression and split preview, and FCM heads-up notifications. |
| `supabase/migrations` | PostgreSQL SQL | 13 tables across migrations `0001` through `0004`, default-deny RLS policies, `REVOKE ALL` for `anon`/`authenticated`, and 3 private Storage buckets. |

Both `apps/api` and `apps/web` deploy as separate Vercel Hobby projects so web updates and rollbacks do not affect the API. The API entry point `apps/api/api/index.ts` wraps NestJS on Express and caches the initialization promise across warm invocations. In non-production mode, `apps/api/src/main.ts` also mounts Swagger UI at `/docs`.

## Data model

All monetary values are stored as `BIGINT` minor units (no floating-point columns). Percentage, discount, service, and tax rates use basis points (`0` to `10000`, where `10000` equals 100%).

### Tables

| Table | Migration | Purpose |
| --- | --- | --- |
| `profiles` | `0001` | User display name, email, avatar URL, and soft-delete timestamp (`deleted_at`). |
| `payment_methods` | `0001` | Saved payout destinations (`bank`, `ewallet`, `qris`) with optional `qris_storage_path`. |
| `groups` | `0001` | Bill groups, owner reference, default currency (`IDR`), and unique `join_token_hash`. |
| `group_members` | `0001` | Group roster entries (`owner` or `member`). `user_id` is nullable so guests or unlinked people can participate. |
| `bills` | `0001` | Bill header, split mode, tax/service/discount flags and amounts, lifecycle status, version, receipt path, and cleanup timestamps. |
| `bill_items` | `0001` | Line items for `itemized` bills with `quantity`, unit/total price in minor units, and `claim_mode` (`shared` or `per_unit`). |
| `bill_item_assignments` | `0001` | Maps items to members with `shares_count` and `source` (`owner`, `member`, `guest`). Unique on `(bill_item_id, group_member_id)`. |
| `bill_shares` | `0001` | Computed owed amount per member, settlement status, proof storage path, claim/verification timestamps, and rejection reason. Unique on `(bill_id, group_member_id)`. |
| `bill_share_links` | `0001` | Public share link records storing only SHA-256 `token_hash`, guest permissions, expiry, and revocation time. |
| `bill_audit_logs` | `0001` | Append-only action history per bill with `actor_label` and JSON `payload_diff`. |
| `idempotency_keys` | `0001` | Cached responses keyed by `(scope_key, endpoint)` with SHA-256 `request_hash` and 24-hour expiry. |
| `schedule_runs` | `0001` | Deduplication ledger keyed by Vercel Schedules `execution_id`, tracking deleted count and status. |
| `device_tokens` | `0004` | Registered FCM tokens per user with `platform` (`android`, `web`, `ios_web`) and optional `device_label`. |

### Core entity relationships

```mermaid
erDiagram
  PROFILES ||--o{ PAYMENT_METHODS : owns
  PROFILES ||--o{ DEVICE_TOKENS : registers
  PROFILES ||--o{ GROUPS : owns
  GROUPS ||--o{ GROUP_MEMBERS : has
  PROFILES |o--o{ GROUP_MEMBERS : links
  GROUPS ||--o{ BILLS : contains
  GROUP_MEMBERS ||--o{ BILLS : pays
  BILLS ||--o{ BILL_ITEMS : lists
  BILL_ITEMS ||--o{ BILL_ITEM_ASSIGNMENTS : assigns
  GROUP_MEMBERS ||--o{ BILL_ITEM_ASSIGNMENTS : claims
  BILLS ||--o{ BILL_SHARES : splits_into
  GROUP_MEMBERS ||--o{ BILL_SHARES : owes
  BILLS ||--o{ BILL_SHARE_LINKS : shares_via
  BILLS ||--o{ BILL_AUDIT_LOGS : logs
```

### Bill and settlement lifecycles

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> claiming : open-claiming
  draft --> published : publish directly
  claiming --> published : lock-claims
  claiming --> settled : lock-claims (all self-paid)
  published --> claiming : reopen-claiming
  published --> settled : all shares paid
  draft --> cancelled : cancel
  claiming --> cancelled : cancel
  published --> cancelled : cancel
  settled --> [*]
  cancelled --> [*]
```

Each row in `bill_shares` moves across three settlement states: `unpaid`, `pending_verification` (after a member or guest claims payment and optionally uploads proof), and `paid` (after verification). Rejecting a claim or reverting a paid share returns it to `unpaid`.

## Authentication and security

- Token verification: `SupabaseJwksGuard` (`apps/api/src/common/auth.guard.ts`) verifies `Authorization: Bearer <token>` against `<SUPABASE_URL>/auth/v1/.well-known/jwks.json` using `jose`, enforcing the issuer URL and `audience: 'authenticated'`.
- Client auth flows: Web uses Supabase Google OAuth PKCE with `/auth/callback`. Android exchanges a Google Credential Manager ID token via Supabase Auth `grant_type=id_token` and encrypts the stored session using Android Keystore AES-256-GCM (`SecurePrefs.kt`).
- Database isolation: Migrations `0002_rls_default_deny.sql` and `0004_device_tokens.sql` enable Row Level Security with zero `anon`/`authenticated` policies and revoke table grants from both roles. Every query runs through `apps/api` using explicit guard and ownership checks.
- Secrets handling: `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `FCM_PRIVATE_KEY` exist only in `apps/api`. `apps/web` uses only `NEXT_PUBLIC_*` values.
- CORS: `getAllowedOrigins()` (`apps/api/src/common/env.ts`) parses comma-separated origins from `WEB_APP_ORIGINS` and drops wildcard `*`.
- Public share links: raw tokens are never persisted; `bill_share_links` and `groups` store SHA-256 hashes only. Links support expiry and revocation.
- Idempotency: `IdempotencyService` checks `(scope_key, endpoint)` against `idempotency_keys` for 24 hours. Reusing a key with a different payload hash returns `409 Conflict` (`IDEMPOTENCY_KEY_REUSED`).
- Rate limiting: `enforceRateLimit()` (`apps/api/src/common/rate-limit.ts`) applies an in-memory per-instance limit to public endpoints.

## Split calculation engine

`apps/api/src/modules/calculator/calculator.service.ts` implements all bill math with `bigint` arithmetic:

- `halfUpDiv(numerator, denominator)` handles half-up rounding without floating-point errors.
- `allocateLargestRemainder(total, weights)` distributes leftover minor units to the largest exact remainders and breaks ties lexicographically by ID so outputs stay deterministic.
- Four split modes are supported: `equal`, `exact`, `percentage` (in basis points), and `itemized` (`shared` or `per_unit` claim modes).
- `taxIncludesService` and `discountBeforeTax` control the order of discount, service charge, and tax calculation.
- When locking an itemized bill with unclaimed items, `unclaimedResolution` can resolve the remainder as `split_even` or `assign_payer` (or fail if `requireFullyClaimed` is true).
- `simplifyGroupDebts()` turns zero-sum member net balances into a reduced list of transfers.

Android mirrors preview math in `apps/android/app/src/main/java/com/bagiin/data/Calculator.kt` (`SplitPreviewCalculator`), but the API remains the source of truth when saving or locking a bill.

## Media storage and scheduled cleanup

`SupabaseStorageService` (`apps/api/src/modules/storage/supabase-storage.service.ts`) manages three private buckets defined in `0003_storage_buckets.sql`:

- `receipts`
- `payment-proofs`
- `qris-codes`

Each bucket enforces `public = FALSE`, a 5 MB upload limit, and `image/jpeg`, `image/png`, or `image/webp` MIME types. Before issuing a signed upload URL, the API validates the MIME type and size, generates a UUID filename under the owner prefix, and checks prefix ownership (`assertOwnedPath`) to block path traversal. Signed read URLs expire after 15 minutes (`SIGNED_READ_TTL_SEC`).

`apps/api/api/cleanup-media.ts` runs as a private Vercel Schedules target (no public URL, no `CRON_SECRET`) configured in `apps/api/vercel.json` for `0 3 * * *` (`Asia/Jakarta`). Each run:

1. Inserts `metadata.executionId` into `schedule_runs` with `ON CONFLICT DO NOTHING`. Duplicate deliveries exit immediately.
2. Finds bills whose status is `settled` (by `settled_at`) or `cancelled` (by `cancelled_at`) and older than 30 days.
3. Deletes matching objects from `receipts` and `payment-proofs` in batches of 100.
4. Clears `receipt_storage_path` and `proof_storage_path` and records `receipt_deleted_at` / `proof_deleted_at` only for paths successfully handled.
5. Purges expired rows from `idempotency_keys`.
6. Updates `schedule_runs` with `deleted_count` and status (`succeeded` or `partial_failure`).

## Push notifications

`FcmService` (`apps/api/src/modules/notifications/fcm.service.ts`) sends directly to the FCM HTTP v1 endpoint without `firebase-admin`:

- Reads `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, and `FCM_PRIVATE_KEY` (converting literal `\n` escapes to newlines). If any variable is missing, push delivery is skipped without failing API requests.
- Signs an RS256 JWT assertion with `jose`, exchanges it at `https://oauth2.googleapis.com/token`, and caches the access token in memory until 60 seconds before expiry.
- Sends Android payloads with `priority: "HIGH"`, `channel_id: "bagiin_urgent"`, `notification_priority: "PRIORITY_MAX"`, and `visibility: "PUBLIC"`, and Web Push payloads with `Urgency: "high"` and `TTL: "3600"`.
- Awaits sends inside the request lifecycle with a 3.5-second `AbortSignal.timeout` so serverless freeze does not drop in-flight requests.
- Deletes tokens from `device_tokens` when FCM responds with `404` or `400`/`410` containing `UNREGISTERED` or `INVALID_REGISTRATION`.

## API surface

Full request and response schemas live in [docs/openapi.json](openapi.json). Controller prefixes and routes:

| Controller | Prefix | Endpoints |
| --- | --- | --- |
| `HealthController` | `/health` | `GET /` |
| `ProfileController` | `/me` | `GET /`, `PATCH /`, `DELETE /`, `POST /payment-methods`, `DELETE /payment-methods/:id`, `POST /device-tokens`, `POST /device-tokens/unregister` |
| `GroupsController` | `/groups` | `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `POST /:id/members`, `POST /:id/join-link/rotate`, `POST /join`, `GET /:id/balances` |
| `BillsController` | `/bills` | `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `POST /:id/open-claiming`, `POST /:id/lock-claims`, `POST /:id/reopen-claiming`, `POST /:id/cancel`, `POST /:id/share-link/rotate`, `DELETE /:id/share-link`, `POST /:id/shares/:shareId/verify`, `POST /:id/shares/:shareId/reject`, `POST /:id/shares/:shareId/revert` |
| `PublicShareController` | `/public/bills` | `GET /:token`, `POST /:token/guest-join`, `PUT /:token/items/:itemId/claim`, `POST /:token/proof-upload-url`, `POST /:token/shares/:shareId/claim-payment` |
| `StorageController` | `/storage` | `POST /signed-upload-url` |

## Operational limits and tradeoffs

- Per-instance rate limiting: `enforceRateLimit()` keeps buckets in local process memory, which Vercel serverless instances do not share. Pair it with Vercel Firewall WAF rate-limit rules for strict enforcement in production.
- Supabase Free tier: databases pause after 7 days of inactivity and lack automated daily backups or Point-in-Time Recovery. Follow [docs/backup-restore.md](backup-restore.md) for manual `pg_dump` runs and recovery steps.
- Connection pooling: runtime traffic uses Supavisor Transaction mode (`:6543`) for IPv4 compatibility and serverless connection reuse. Backups and migrations that need session state require the Session Pooler or direct connection URL.
- Migrations and rollbacks: because `apps/api`, `apps/web`, and installed Android APKs can be on different versions, schema changes should use expand-and-contract migrations.
