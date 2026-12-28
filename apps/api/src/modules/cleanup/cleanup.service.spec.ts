import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../db/client.js';
import type { SupabaseStorageService } from '../storage/supabase-storage.service.js';
import { runExpiredMediaCleanup } from './cleanup.service.js';

function createMockDb(options: {
  executionAlreadyRan?: boolean;
  expiredBills?: { id: string; receiptStoragePath: string | null }[];
  proofs?: { id: string; proofStoragePath: string | null }[];
}) {
  const updates: unknown[] = [];

  const db = {
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        onConflictDoNothing: vi.fn(() => ({
          returning: vi.fn(async () =>
            options.executionAlreadyRan ? [] : [{ executionId: 'exec-1' }],
          ),
        })),
      })),
    })),
    select: vi.fn()
      .mockImplementationOnce(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => options.expiredBills ?? []),
        })),
      }))
      .mockImplementationOnce(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => options.proofs ?? []),
        })),
      })),
    update: vi.fn((table) => ({
      set: vi.fn((payload) => {
        updates.push({ table, payload });
        return {
          where: vi.fn(async () => []),
        };
      }),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: 'idem-1' }]),
      })),
    })),
  };

  return { db: db as unknown as Database, updates };
}

describe('runExpiredMediaCleanup', () => {
  it('skips duplicate executionId runs idempotently', async () => {
    const { db } = createMockDb({ executionAlreadyRan: true });
    const removeObjects = vi.fn();
    const storage = { removeObjects } as unknown as SupabaseStorageService;

    const summary = await runExpiredMediaCleanup(db, storage, 'exec-1');
    expect(summary.skipped).toBe(true);
    expect(removeObjects).not.toHaveBeenCalled();
  });

  it('deletes expired receipt & proof files from Storage and clears paths only', async () => {
    const { db, updates } = createMockDb({
      expiredBills: [{ id: 'b1', receiptStoragePath: 'users/u1/r1.jpg' }],
      proofs: [{ id: 's1', proofStoragePath: 'bills/b1/p1.png' }],
    });
    const removeObjects = vi.fn(async (_bucket: string, paths: string[]) => ({
      removed: paths,
      failed: [],
    }));
    const storage = { removeObjects } as unknown as SupabaseStorageService;

    const summary = await runExpiredMediaCleanup(db, storage, 'exec-2', new Date('2026-12-28T00:00:00Z'));
    expect(summary).toEqual({
      skipped: false,
      receiptsDeleted: 1,
      proofsDeleted: 1,
      idempotencyRowsPurged: 1,
      failedPathsCount: 0,
    });
    expect(removeObjects).toHaveBeenCalledWith('receipts', ['users/u1/r1.jpg']);
    expect(removeObjects).toHaveBeenCalledWith('payment-proofs', ['bills/b1/p1.png']);
    expect(updates.length).toBeGreaterThanOrEqual(2);
  });
});
