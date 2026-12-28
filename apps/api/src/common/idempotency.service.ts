import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import { DB_TOKEN } from '../db/client.js';
import type { Database } from '../db/client.js';
import { idempotencyKeys } from '../db/schema.js';
import { sha256Hex } from './crypto.js';

const TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class IdempotencyService {
  constructor(@Inject(DB_TOKEN) private readonly db: Database) {}

  async execute<T>(
    idempotencyKey: string | undefined,
    scope: string,
    endpoint: string,
    payload: unknown,
    handler: () => Promise<{ status: number; body: T }>,
  ): Promise<T> {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      const result = await handler();
      return result.body;
    }

    const scopeKey = `${scope}:${idempotencyKey.trim()}`;
    const requestHash = sha256Hex(JSON.stringify(payload ?? null));
    const now = new Date();

    const [existing] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.scopeKey, scopeKey),
          eq(idempotencyKeys.endpoint, endpoint),
          gt(idempotencyKeys.expiresAt, now),
        ),
      )
      .limit(1);

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'Idempotency-Key sudah dipakai untuk payload berbeda.',
        });
      }
      return existing.responseBody as T;
    }

    const result = await handler();
    await this.db
      .insert(idempotencyKeys)
      .values({
        scopeKey,
        endpoint,
        requestHash,
        responseStatus: result.status,
        responseBody: result.body as Record<string, unknown>,
        expiresAt: new Date(now.getTime() + TTL_MS),
      })
      .onConflictDoNothing();

    return result.body;
  }
}
