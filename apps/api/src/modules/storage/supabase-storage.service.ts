import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

export type MediaBucket = 'receipts' | 'payment-proofs' | 'qris-codes';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const SIGNED_READ_TTL_SEC = 15 * 60;

let cachedAdminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedAdminClient) return cachedAdminClient;
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  }
  cachedAdminClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedAdminClient;
}

@Injectable()
export class SupabaseStorageService {
  validateFileSpec(mimeType: string, sizeBytes?: number): string {
    const ext = MIME_TO_EXT[mimeType];
    if (!ext) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_FILE_TYPE',
        message: 'Format file harus JPG, PNG, atau WebP.',
      });
    }
    if (sizeBytes !== undefined && (sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES)) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: 'Ukuran file maksimal 5 MB.',
      });
    }
    return ext;
  }

  assertOwnedPath(bucket: MediaBucket, path: string, expectedOwnerPrefix: string): void {
    const normalized = path.trim();
    if (
      normalized.includes('..') ||
      normalized.startsWith('/') ||
      !normalized.startsWith(`${expectedOwnerPrefix}/`)
    ) {
      throw new ForbiddenException({
        code: 'STORAGE_PATH_FORBIDDEN',
        message: `Akses ke file pada bucket ${bucket} tidak diizinkan.`,
      });
    }
  }

  async createSignedUploadUrl(
    bucket: MediaBucket,
    ownerPrefix: string,
    mimeType: string,
    sizeBytes?: number,
  ): Promise<{ storagePath: string; signedUrl: string; token: string }> {
    const ext = this.validateFileSpec(mimeType, sizeBytes);
    const storagePath = `${ownerPrefix}/${randomUUID()}.${ext}`;
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(storagePath);
    if (error || !data) {
      throw new BadRequestException({
        code: 'SIGNED_UPLOAD_FAILED',
        message: error?.message ?? 'Gagal membuat URL unggah file.',
      });
    }
    return {
      storagePath,
      signedUrl: data.signedUrl,
      token: data.token,
    };
  }

  async createSignedReadUrl(bucket: MediaBucket, storagePath: string): Promise<string | null> {
    if (!storagePath) return null;
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(storagePath, SIGNED_READ_TTL_SEC);
    if (error || !data?.signedUrl) {
      return null;
    }
    return data.signedUrl;
  }

  async createSignedReadUrls(
    bucket: MediaBucket,
    storagePaths: string[],
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    const uniquePaths = Array.from(new Set(storagePaths.filter(Boolean)));
    if (uniquePaths.length === 0) return result;
    if (uniquePaths.length === 1) {
      result.set(uniquePaths[0], await this.createSignedReadUrl(bucket, uniquePaths[0]));
      return result;
    }
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrls(uniquePaths, SIGNED_READ_TTL_SEC);
    if (error || !data) {
      for (const path of uniquePaths) result.set(path, null);
      return result;
    }
    for (const item of data) {
      if (item.path) {
        result.set(item.path, item.error || !item.signedUrl ? null : item.signedUrl);
      }
    }
    for (const path of uniquePaths) {
      if (!result.has(path)) result.set(path, null);
    }
    return result;
  }

  async removeObjects(bucket: MediaBucket, paths: string[]): Promise<{ removed: string[]; failed: string[] }> {
    if (paths.length === 0) return { removed: [], failed: [] };
    const supabase = getSupabaseAdmin();
    const removed: string[] = [];
    const failed: string[] = [];

    for (let i = 0; i < paths.length; i += 100) {
      const batch = paths.slice(i, i + 100);
      const { data, error } = await supabase.storage.from(bucket).remove(batch);
      if (error) {
        failed.push(...batch);
      } else {
        const deletedSet = new Set((data ?? []).map((item) => item.name));
        for (const path of batch) {
          if (deletedSet.has(path)) {
            removed.push(path);
          } else {
            // Treat already-absent object as cleaned so stale DB references get cleared.
            removed.push(path);
          }
        }
      }
    }
    return { removed, failed };
  }
}
