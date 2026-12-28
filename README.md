# Bagi.in

Bagi.in is a cross-platform bill-splitting app with no AI features. It runs a shared NestJS REST API on Vercel backed by Supabase Postgres, Auth, and private Storage, with clients for Web PWA (iOS Safari friendly) and native Android.

## Repository layout

| Path | Description |
| --- | --- |
| `apps/api` | NestJS 12 REST API (Node.js >= 22, Drizzle ORM, Supavisor `:6543`), FCM HTTP v1 push sender, and a daily Vercel Schedules media cleanup function. |
| `apps/web` | Next.js 16 App Router PWA styled with ColorOS 17 (`suqi8/coui`) tokens, Google OAuth PKCE login, camera receipt capture, zoom viewer, and service worker push handling. |
| `apps/android` | Native Kotlin app (Jetpack Compose, `io.github.suqi8.coui.kmp:coui-ui:2.3.0`) with Google Credential Manager login, Keystore AES-256-GCM session storage, and FCM heads-up notifications. |
| `supabase/migrations` | Ordered SQL migrations for the PostgreSQL schema, default-deny RLS policies, private storage buckets, and FCM device tokens. |
| `docs/architecture.md` | System architecture, data model, security boundaries, calculation rules, and operational tradeoffs. |
| `docs/openapi.json` | Single OpenAPI contract exported from `apps/api`. |
| `docs/backup-restore.md` | Manual `pg_dump` backup steps, Supabase inactivity pause recovery, Vercel rollback, and manual cleanup invocation. |

## Core features

- Split modes: `equal`, `exact`, `percentage`, and `itemized` (`shared` or `per_unit` claim modes), computed with integer `BIGINT` minor units and deterministic largest-remainder rounding.
- Bill lifecycle: create drafts, open self-claiming via share link, lock claims, publish final shares, edit or cancel bills, and track verification through settlement.
- Guest access: `/b/[token]` lets people claim items, add their name, and upload transfer proofs without signing in.
- Group balances: tracks net member positions and computes simplified transfer suggestions.
- Private media: receipts, payment proofs, and QRIS codes live in private Supabase Storage buckets accessed via short-lived signed URLs, with automatic deletion 30 days after a bill is `settled` or `cancelled`.
- Push notifications: direct FCM HTTP v1 delivery for Android (`IMPORTANCE_HIGH` channel) and Web Push without `firebase-admin`.

## Prerequisites

- Node.js 22 or newer
- A Supabase project (Free tier, `ap-southeast-1`)
- Google OAuth Web client credentials for Supabase Auth
- Android Studio and a Firebase project with `google-services.json` if building `apps/android`

## Local setup

1. Run the SQL migrations in your Supabase project in order:
   1. `supabase/migrations/0001_init_schema.sql`
   2. `supabase/migrations/0002_rls_default_deny.sql`
   3. `supabase/migrations/0003_storage_buckets.sql`
   4. `supabase/migrations/0004_device_tokens.sql`
2. Enable the Google provider in Supabase under Auth -> Providers -> Google. Add your Web OAuth Client ID and Secret, then allow `<WEB_APP_URL>/auth/callback` as a redirect URL.
3. Copy environment templates:
   - `apps/api/.env.example` to `apps/api/.env`
   - `apps/web/.env.example` to `apps/web/.env.local`
   - Leave `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, and `FCM_PRIVATE_KEY` blank in `apps/api/.env` if you do not need push delivery locally. Never place `SUPABASE_SERVICE_ROLE_KEY` in `apps/web` or `apps/android`.
4. Start the API:
   ```bash
   npm run dev:api
   ```
   Swagger UI is available in non-production environments at `http://localhost:3001/docs`.
5. Start the Web PWA:
   ```bash
   npm run dev:web
   ```
   The app runs at `http://localhost:3000`.
6. For Android, open `apps/android` in Android Studio, fill in the `buildConfigField` values in `app/build.gradle.kts`, and place `google-services.json` in `apps/android/app/` to enable FCM. See [apps/android/README.md](apps/android/README.md) for SHA-1 and Firebase details.

## Workspace scripts

Run these from the repository root:

| Command | Action |
| --- | --- |
| `npm run dev:api` | Start `apps/api` in watch mode with `tsx`. |
| `npm run dev:web` | Start the Next.js development server. |
| `npm run build:api` | Compile `apps/api` TypeScript output to `dist/`. |
| `npm run build:web` | Build the production Next.js bundle. |
| `npm run test:api` | Run Vitest unit tests in `apps/api`. |
| `npm run openapi:export` | Compile `apps/api` and regenerate `docs/openapi.json`. |

## Deployment

The monorepo deploys as two separate Vercel Hobby projects:

- API project (`bagiin-api`): deploys `apps/api` with Vercel Fluid Compute (`vercel.json`), routing non-`/api/` paths to `/api/index` and registering the daily `cleanup-expired-media` schedule (`0 3 * * *`, `Asia/Jakarta`) targeting `api/cleanup-media.ts`.
- Web project (`bagiin-web`): deploys `apps/web` independently so rollbacks do not affect the API.

Use the Supabase Transaction Pooler URL (port `6543`) for `DATABASE_URL` at runtime. Use the Session Pooler or direct connection URL for `pg_dump` backups.

## Documentation

- [Architecture overview](docs/architecture.md)
- [OpenAPI specification](docs/openapi.json)
- [Backup, restore, and rollback guide](docs/backup-restore.md)
- [Android client notes](apps/android/README.md)
