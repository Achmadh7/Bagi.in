# Backup, Restore & Rollback Guide — Bagi.in (Free Tier)

Supabase Free does **not** include automated daily backups or Point-in-Time Recovery (PITR).
Run periodic backups manually (or from a private encrypted CI job) before relying on production data.

## 1. Manual Backup (`pg_dump`)

Use the **Session Pooler** or direct DB connection URL from Supabase Dashboard -> **Project Settings -> Database** (not Transaction mode port `6543`, which is unsuitable for `pg_dump`).

```bash
export BACKUP_DATE=$(date +%Y%m%d_%H%M%S)
pg_dump --format=custom --no-owner --no-acl "$SUPABASE_DIRECT_DB_URL" \
  -f "bagiin_${BACKUP_DATE}.dump"
```

Store `.dump` files outside the git repository in encrypted private storage.

## 2. Restore Test (into a fresh staging database)

```bash
pg_restore --clean --if-exists --no-owner --no-acl \
  -d "$STAGING_DIRECT_DB_URL" "bagiin_${BACKUP_DATE}.dump"
```

Verify row counts on `groups`, `bills`, `bill_shares`, and `bill_audit_logs`.

## 3. Supabase Free Inactivity Pause

Projects on Supabase Free automatically pause after **7 days of inactivity**.
If requests fail because the database is paused:
1. Open the Supabase Dashboard -> select the **Bagi.in** project.
2. Click **Restore / Unpause project**.
3. Wait until status returns to **Active** and re-check `GET /health` on the API project.

## 4. Vercel Instant Rollback (2 Separate Projects)

- **API project (`bagiin-api`)**: Vercel Dashboard -> Deployments -> previous healthy deployment -> **Instant Rollback**.
- **Web PWA project (`bagiin-web`)**: rollback independently without affecting the API.
- Database migrations must follow **expand-and-contract** so an older Android APK or rolled-back API remains compatible.

## 5. Manual Trigger for 30-Day Media Cleanup

```bash
vercel schedules invoke cleanup-expired-media
```
