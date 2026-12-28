import { describe, expect, it } from 'vitest';
import { SupabaseStorageService } from './supabase-storage.service.js';

describe('SupabaseStorageService guards', () => {
  const storage = new SupabaseStorageService();

  it('accepts valid image MIME types within 5 MB', () => {
    expect(storage.validateFileSpec('image/jpeg', 1024)).toBe('jpg');
    expect(storage.validateFileSpec('image/png', 5_242_880)).toBe('png');
    expect(storage.validateFileSpec('image/webp', 2048)).toBe('webp');
  });

  it('rejects unsupported MIME types and oversized files', () => {
    expect(() => storage.validateFileSpec('application/pdf', 1024)).toThrow(/JPG, PNG, atau WebP/);
    expect(() => storage.validateFileSpec('image/jpeg', 5_242_881)).toThrow(/maksimal 5 MB/);
    expect(() => storage.validateFileSpec('image/jpeg', 0)).toThrow(/maksimal 5 MB/);
  });

  it('blocks path traversal and cross-owner storage paths (anti-IDOR)', () => {
    expect(() =>
      storage.assertOwnedPath('receipts', 'users/user-a/abc.jpg', 'users/user-a'),
    ).not.toThrow();

    expect(() =>
      storage.assertOwnedPath('receipts', 'users/user-b/abc.jpg', 'users/user-a'),
    ).toThrow(/tidak diizinkan/);

    expect(() =>
      storage.assertOwnedPath('receipts', 'users/user-a/../user-b/abc.jpg', 'users/user-a'),
    ).toThrow(/tidak diizinkan/);

    expect(() =>
      storage.assertOwnedPath('payment-proofs', '/bills/other/x.png', 'bills/b1'),
    ).toThrow(/tidak diizinkan/);
  });

  it('returns empty map for empty batch signed URL requests', async () => {
    const map = await storage.createSignedReadUrls('qris-codes', []);
    expect(map.size).toBe(0);
  });
});
