import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../db/client.js';
import type { SupabaseStorageService } from '../storage/supabase-storage.service.js';
import { ProfileController } from './profile.controller.js';

function selectChain(rows: unknown[]) {
  return {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue(rows),
    }),
  };
}

function deleteChain(returned: unknown[]) {
  return {
    where: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue(returned),
    }),
  };
}

describe('ProfileController deleteMyData', () => {
  it('deletes solo groups, drafts, payment methods, and tokens while keeping shared groups', async () => {
    const select = vi
      .fn()
      // methods
      .mockReturnValueOnce(selectChain([{ id: 'pm-1', qrisStoragePath: 'users/u1/q.png' }]))
      // ownedGroups
      .mockReturnValueOnce(selectChain([{ id: 'g-solo' }, { id: 'g-shared' }]))
      // draftBills
      .mockReturnValueOnce(
        selectChain([
          { id: 'b-draft-solo', groupId: 'g-solo', receiptStoragePath: 'users/u1/r1.jpg' },
          { id: 'b-draft-shared', groupId: 'g-shared', receiptStoragePath: 'users/u1/r2.jpg' },
        ]),
      )
      // members of ownedGroups
      .mockReturnValueOnce(
        selectChain([
          { groupId: 'g-solo', userId: 'u1' },
          { groupId: 'g-shared', userId: 'u1' },
          { groupId: 'g-shared', userId: 'u2' },
        ]),
      )
      // soloBills
      .mockReturnValueOnce(selectChain([{ id: 'b-solo-1', receiptStoragePath: null }]))
      // soloProofRows
      .mockReturnValueOnce(selectChain([{ proofStoragePath: 'bills/b-solo-1/p1.jpg' }]));

    const txDelete = vi
      .fn()
      .mockReturnValueOnce(deleteChain([{ id: 'pm-1' }])) // paymentMethods
      .mockReturnValueOnce(deleteChain([{ id: 'dt-1' }])) // deviceTokens
      .mockReturnValueOnce(deleteChain([{ id: 'b-draft-shared' }])) // extraDraftBills
      .mockReturnValueOnce(deleteChain([{ id: 'b-solo-1' }])) // soloBills
      .mockReturnValueOnce(deleteChain([{ id: 'g-solo' }])); // soloGroups

    const transaction = vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({ delete: txDelete }),
    );
    const removeObjects = vi.fn().mockResolvedValue({ removed: [], failed: [] });

    const controller = new ProfileController(
      { select, transaction } as unknown as Database,
      { removeObjects } as unknown as SupabaseStorageService,
    );

    const res = await controller.deleteMyData({ id: 'u1' });

    expect(res).toEqual({
      ok: true,
      deletedPaymentMethods: 1,
      deletedDeviceTokens: 1,
      deletedDraftBills: 1,
      deletedSoloBills: 1,
      deletedSoloGroups: 1,
      keptSharedGroups: 1,
    });
    expect(removeObjects).toHaveBeenCalledWith('qris-codes', ['users/u1/q.png']);
    expect(removeObjects).toHaveBeenCalledWith('receipts', ['users/u1/r2.jpg']);
    expect(removeObjects).toHaveBeenCalledWith('payment-proofs', ['bills/b-solo-1/p1.jpg']);
  });
});
