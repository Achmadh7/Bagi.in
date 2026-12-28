# Bagi.in

Aplikasi *split bill* lintas platform tanpa AI:
- **`apps/api`** (Vercel Hobby Project 1): REST API **NestJS** (Node.js >= 22, Drizzle ORM, Supavisor `:6543`) + **FCM HTTP v1** high-priority push notifications (tanpa `firebase-admin`) + private **Vercel Schedules** job untuk pembersihan otomatis foto struk & bukti transfer 30 hari setelah bill `settled`/`cancelled`.
- **`apps/web`** (Vercel Hobby Project 2): **Next.js App Router PWA** bertema **ColorOS 17 (`suqi8/coui` tokens)** ramah iOS Safari (Google OAuth PKCE `/auth/callback` & Email OTP, mode `itemized`/`equal`/`exact`/`percentage`, edit & batalkan bill, klaim item mandiri & tambah nama di `/b/[token]`, `<input capture="environment">`, viewer zoom foto struk, Service Worker push handler, petunjuk *Add to Home Screen* & *in-app browser* WhatsApp).
- **`apps/android`**: **Android Native Kotlin** (Jetpack Compose + **`io.github.suqi8.coui.kmp:coui-ui:2.3.0`**) dengan Login Google (Credential Manager → Supabase Auth ID token), Keystore AES-256-GCM session storage, dan FCM heads-up pop-up channel `IMPORTANCE_HIGH`.
- **`supabase/migrations`**: skema PostgreSQL (`BIGINT`), `device_tokens` FCM, RLS *default-deny*, dan bucket Storage private (`receipts`, `payment-proofs`, `qris-codes`).
- **`docs/openapi.json`**: kontrak OpenAPI tunggal.
- **`docs/backup-restore.md`**: panduan `pg_dump` manual, penanganan *auto-pause* 7 hari, dan *rollback* Vercel.

## Quick Start (Lokal)

1. Jalankan migrasi SQL di project Supabase Free (`ap-southeast-1`) berurutan: `0001_init_schema.sql` → `0002_rls_default_deny.sql` → `0003_storage_buckets.sql` → `0004_device_tokens.sql`.
2. Aktifkan Google provider di Supabase Auth → Providers → Google (masukkan Client ID & Secret Web OAuth, tambah redirect URL `<WEB_APP_URL>/auth/callback`).
3. Salin `.env.example` menjadi `.env` di `apps/api` (opsional isi `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` untuk push notif) dan `apps/web/.env.local`.
4. Jalankan backend: `npm run dev:api` (Swagger lokal di `http://localhost:3001/docs`).
5. Jalankan Web PWA: `npm run dev:web` (`http://localhost:3000`).
6. Buka `apps/android` di Android Studio, lengkapi nilai `buildConfigField` di `app/build.gradle.kts`, lalu taruh `google-services.json` di `apps/android/app/` untuk mengaktifkan FCM.
