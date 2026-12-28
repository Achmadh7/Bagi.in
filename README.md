<div align="center">

# Bagi.in

### Cross-platform bill splitting for groups, guests, and mobile

[![Version](https://img.shields.io/badge/version-0.1.0-1456D9.svg)](#)
[![Platform](https://img.shields.io/badge/platform-Web%20PWA%20%7C%20Android-4C5A70.svg)](#tech-stack)
[![Node](https://img.shields.io/badge/node-%3E%3D22-0B7A50.svg)](#tech-stack)
[![Android](https://img.shields.io/badge/Android-8.0%2B-3DDC84.svg?logo=android&logoColor=white)](#tech-stack)

[Overview](#overview) · [Features](#features) · [Tech stack](#tech-stack) · [Repository layout](#repository-layout) · [Data and privacy](#data-and-privacy) · [Documentation](#documentation) · [Credits](#credits)

</div>

## Overview

Bagi.in is a bill-splitting app built for shared meals, office runs, and group trips without AI features. One shared NestJS REST API on Vercel serves both a Next.js Web PWA (tuned for iOS Safari) and a native Android app written in Kotlin and Jetpack Compose, backed by Supabase Postgres, Auth, and private Storage.

All money math uses integer `BIGINT` minor units and deterministic largest-remainder rounding so split totals always add up to the exact rupiah.

## Features

### Bill splitting and lifecycle

- Four split modes: `equal`, `exact`, `percentage` (basis points), and `itemized` (`shared` or `per_unit` claim modes).
- Configurable discount, service charge, and tax calculation order (`taxIncludesService`, `discountBeforeTax`).
- Optional bill category (`makan`, `transport`, `akomodasi`, `belanja`, `lainnya`) and short note (up to 300 characters), with category and status filters in each group.
- Full bill workflow: create drafts, open self-claiming, lock claims, publish shares, edit or cancel bills, verify, reject, or revert payments, and record actions in `bill_audit_logs`.

### Guest claiming and WhatsApp summaries

- Public share link at `/b/[token]` lets friends add their name, claim items, view receipt photos with zoom, and upload transfer proofs without creating an account.
- Share tokens are stored only as SHA-256 hashes and support expiry and revocation.
- Formatted WhatsApp summary copy and share actions for both full bill breakdowns and unpaid participant lists, including the payer's bank or e-wallet details when available.

### Groups, balances, and exports

- Group member rosters supporting both registered accounts and unlinked guest participants.
- Net balance tracking and simplified transfer suggestions from `GET /groups/:id/balances`.
- One-tap direct settle-up (`POST /groups/:id/settle-up`) restricted to the group owner or the payee, updating matching shares in a transaction and marking fully paid bills as `settled`.
- Authenticated CSV history export (`GET /groups/:id/export.csv`) with UTF-8 BOM, RFC-4180 quoting, and spreadsheet formula neutralization.

### Notifications and admin monitor

- Direct FCM HTTP v1 push notifications signed with `jose` (no `firebase-admin` dependency), high-priority Android channel `bagiin_urgent` (`IMPORTANCE_HIGH`), Web Push service worker handling, and automatic pruning of stale device tokens.
- Separate desktop web monitoring view at `/admin` (Harbor Light palette with collapsible floating left sidebar) gated by `ADMIN_USER_IDS`. Shows active and settled bill totals across five statuses, registered users, guests, push token distribution by platform, search, sort, and reconciled subtotals.
- Mobile browsers and installed PWAs keep the ColorOS 17 (`--coui-*`) token layer so iOS PWA and Android stay visually aligned.

## Tech stack

| Category | Technology |
| --- | --- |
| Backend API | NestJS 12, Express 5, Node.js >= 22, Drizzle ORM, `postgres`, `jose`, `zod`, `@vercel/schedules` |
| Web PWA and monitor | Next.js 16 (App Router), React 19, Tailwind CSS 4, `@supabase/supabase-js`, `Public Sans` (`/admin`) |
| Android app | Kotlin, Jetpack Compose, `io.github.suqi8.coui.kmp:coui-ui:2.3.0`, Credential Manager, Keystore AES-256-GCM, OkHttp |
| Database and storage | Supabase PostgreSQL (Supavisor `:6543`), Supabase Auth (JWKS), private Storage buckets (`receipts`, `payment-proofs`, `qris-codes`) |
| Push notifications | Firebase Cloud Messaging HTTP v1 (Android and Web Push) |
| Testing and contracts | Vitest, JUnit, OpenAPI 3 (`docs/openapi.json`) |
| Hosting | Two separate Vercel Hobby projects (`bagiin-api` and `bagiin-web`) |

## Repository layout

| Path | Description |
| --- | --- |
| `apps/api` | NestJS REST API, Swagger in non-production, FCM HTTP v1 sender, and daily Vercel Schedules cleanup function (`api/cleanup-media.ts`). |
| `apps/web` | Next.js Web PWA (ColorOS 17 tokens on mobile and standalone PWA) and desktop `/admin` monitor (Harbor Light theme). |
| `apps/android` | Native Android client consuming the same OpenAPI contract as `apps/web`. |
| `supabase/migrations` | Ordered SQL migrations `0001` through `0005` (`init_schema`, `rls_default_deny`, `storage_buckets`, `device_tokens`, `bill_category_note`). |
| `docs/architecture.md` | System diagram, ERD, bill state machine, security boundaries, and calculation engine details. |
| `docs/openapi.json` | Single OpenAPI contract exported from `apps/api`. |
| `docs/backup-restore.md` | Manual `pg_dump` steps, Supabase Free 7-day pause recovery, and Vercel rollback procedure. |

## Deployment

- `bagiin-api` deploys `apps/api` on Vercel Fluid Compute with the `cleanup-expired-media` schedule (`0 3 * * *`, `Asia/Jakarta`) targeting `api/cleanup-media.ts`. Set `DATABASE_URL` to the Supabase Transaction Pooler URL (`:6543`) and optionally set `ADMIN_USER_IDS` (comma-separated Supabase Auth UUIDs) to enable `/admin`.
- `bagiin-web` deploys `apps/web` as an independent Vercel project so web updates and rollbacks do not affect the API.

## Data and privacy

- All 13 PostgreSQL tables enforce default-deny Row Level Security with `REVOKE ALL` from `anon` and `authenticated`; every query runs through `apps/api` after explicit guard and ownership checks.
- Receipts, payment proofs, and QRIS images live in private buckets (5 MB limit, JPG/PNG/WebP only) served via 15-minute signed URLs.
- A daily cleanup job deletes receipt and payment-proof files 30 days after a bill reaches `settled` or `cancelled`, while keeping numerical records and audit history.
- `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `FCM_PRIVATE_KEY` stay strictly on the server in `apps/api`.

## Documentation

- [Architecture overview](docs/architecture.md)
- [OpenAPI specification](docs/openapi.json)
- [Backup, restore, and rollback guide](docs/backup-restore.md)
- [Android client notes](apps/android/README.md)

## FAQ

<details>
<summary>Do friends need an account to claim items?</summary>

No. Anyone with a valid `/b/[token]` share link can add their name, claim items, inspect the receipt photo, and upload proof of payment without signing in.
</details>

<details>
<summary>Why is there no OCR or AI receipt parsing?</summary>

Bagi.in keeps totals deterministic using manual integer entry with the zoomed receipt photo side by side, avoiding parsing mistakes, API costs, and third-party data sharing.
</details>

<details>
<summary>What happens to uploaded photos after a bill is finished?</summary>

The daily `cleanup-expired-media` schedule removes receipt and payment-proof objects 30 days after a bill is `settled` or `cancelled`. Amounts and audit logs remain intact.
</details>

<details>
<summary>Who can open the /admin dashboard?</summary>

Only Supabase Auth users whose UUID is listed in `ADMIN_USER_IDS` on `apps/api`. If `ADMIN_USER_IDS` is empty, `/admin` denies all requests.
</details>

## Credits

Created and maintained by [Achmad Hidayaullah](https://github.com/Achmadh7).

Open-source projects and platforms used by Bagi.in:

- [suqi8/coui](https://github.com/suqi8/coui) for ColorOS 17 UI components (`coui-ui:2.3.0`) and mobile design tokens.
- [NestJS](https://nestjs.com), [Next.js](https://nextjs.org), [Drizzle ORM](https://orm.drizzle.team), [Supabase](https://supabase.com), and [Firebase Cloud Messaging](https://firebase.google.com/docs/cloud-messaging).
- [Vitest](https://vitest.dev), [Tailwind CSS](https://tailwindcss.com), and [jose](https://github.com/panva/jose).
- README layout inspired by [Dompetku](https://github.com/Achmadh7/Dompetku).
