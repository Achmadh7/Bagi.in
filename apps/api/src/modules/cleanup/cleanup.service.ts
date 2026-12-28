import { and, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { bills, billShares, idempotencyKeys, scheduleRuns } from '../../db/schema.js';
import { SupabaseStorageService } from '../storage/supabase-storage.service.js';

const RETENTION_DAYS = 30;
const JOB_NAME = 'cleanup-expired-media';

export interface CleanupSummary {
  skipped: boolean;
  receiptsDeleted: number;
  proofsDeleted: number;
  idempotencyRowsPurged: number;
  failedPathsCount: number;
}

export async function runExpiredMediaCleanup(
  db: Database,
  storage: SupabaseStorageService,
  executionId: string,
  now: Date = new Date(),
): Promise<CleanupSummary> {
  const inserted = await db
    .insert(scheduleRuns)
    .values({
      executionId,
      jobName: JOB_NAME,
      status: 'running',
      deletedCount: 0,
    })
    .onConflictDoNothing({ target: scheduleRuns.executionId })
    .returning({ executionId: scheduleRuns.executionId });

  if (inserted.length === 0) {
    return {
      skipped: true,
      receiptsDeleted: 0,
      proofsDeleted: 0,
      idempotencyRowsPurged: 0,
      failedPathsCount: 0,
    };
  }

  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);

  const expiredBills = await db
    .select({
      id: bills.id,
      receiptStoragePath: bills.receiptStoragePath,
    })
    .from(bills)
    .where(
      or(
        and(eq(bills.status, 'settled'), lt(bills.settledAt, cutoff)),
        and(eq(bills.status, 'cancelled'), lt(bills.cancelledAt, cutoff)),
      ),
    );

  const billIds = expiredBills.map((b) => b.id);
  const receiptRows = expiredBills.filter((b) => Boolean(b.receiptStoragePath));
  const receiptPaths = receiptRows.map((b) => b.receiptStoragePath as string);

  let proofRows: { id: string; proofStoragePath: string | null }[] = [];
  if (billIds.length > 0) {
    proofRows = await db
      .select({
        id: billShares.id,
        proofStoragePath: billShares.proofStoragePath,
      })
      .from(billShares)
      .where(and(inArray(billShares.billId, billIds), isNotNull(billShares.proofStoragePath)));
  }
  const proofPaths = proofRows.map((p) => p.proofStoragePath as string);

  const receiptRes = await storage.removeObjects('receipts', receiptPaths);
  const proofRes = await storage.removeObjects('payment-proofs', proofPaths);

  const removedReceiptSet = new Set(receiptRes.removed);
  const removedProofSet = new Set(proofRes.removed);

  const receiptBillIdsToNull = receiptRows
    .filter((r) => removedReceiptSet.has(r.receiptStoragePath as string))
    .map((r) => r.id);
  if (receiptBillIdsToNull.length > 0) {
    await db
      .update(bills)
      .set({
        receiptStoragePath: null,
        receiptDeletedAt: now,
        updatedAt: now,
      })
      .where(inArray(bills.id, receiptBillIdsToNull));
  }

  const proofShareIdsToNull = proofRows
    .filter((p) => removedProofSet.has(p.proofStoragePath as string))
    .map((p) => p.id);
  if (proofShareIdsToNull.length > 0) {
    await db
      .update(billShares)
      .set({
        proofStoragePath: null,
        proofDeletedAt: now,
      })
      .where(inArray(billShares.id, proofShareIdsToNull));
  }

  const purgedKeys = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.expiresAt, now))
    .returning({ id: idempotencyKeys.id });

  const totalDeleted = receiptBillIdsToNull.length + proofShareIdsToNull.length;
  const totalFailed = receiptRes.failed.length + proofRes.failed.length;

  await db
    .update(scheduleRuns)
    .set({
      deletedCount: totalDeleted,
      status: totalFailed > 0 ? 'partial_failure' : 'succeeded',
      ranAt: sql`NOW()`,
    })
    .where(sql`${scheduleRuns.executionId} = ${executionId}`);

  return {
    skipped: false,
    receiptsDeleted: receiptBillIdsToNull.length,
    proofsDeleted: proofShareIdsToNull.length,
    idempotencyRowsPurged: purgedKeys.length,
    failedPathsCount: totalFailed,
  };
}
