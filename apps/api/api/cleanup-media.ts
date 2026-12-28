import { handleSchedule } from '@vercel/schedules';
import { getDb } from '../src/db/client.js';
import { runExpiredMediaCleanup } from '../src/modules/cleanup/cleanup.service.js';
import { SupabaseStorageService } from '../src/modules/storage/supabase-storage.service.js';
import { logJson } from '../src/common/logger.js';

// Private Vercel Schedules target (no public URL, no CRON_SECRET required).
export const POST = handleSchedule(async (metadata) => {
  const db = getDb();
  const storage = new SupabaseStorageService();
  const summary = await runExpiredMediaCleanup(db, storage, metadata.executionId);

  logJson('info', 'cleanup_expired_media_finished', {
    executionId: metadata.executionId,
    scheduledAt: metadata.scheduledAt.toISOString(),
    ...summary,
  });
});
