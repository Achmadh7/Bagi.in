import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ANDROID_URGENT_CHANNEL_ID,
  buildFcmMessage,
  FcmService,
  readFcmConfig,
} from './fcm.service.js';

function makeTestPrivateKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

function makeFakeDb(initialTokens: string[]) {
  const state = { tokens: [...initialTokens], deleted: [] as string[] };
  const db = {
    select: () => ({
      from: () => ({
        where: async () => state.tokens.map((token) => ({ token })),
      }),
    }),
    delete: () => ({
      where: async () => {
        state.deleted.push('deleted');
      },
    }),
  };
  return { db: db as never, state };
}

describe('FcmService', () => {
  it('normalizes escaped newlines in FCM_PRIVATE_KEY', () => {
    const cfg = readFcmConfig({
      FCM_PROJECT_ID: 'proj-1',
      FCM_CLIENT_EMAIL: 'svc@proj-1.iam.gserviceaccount.com',
      FCM_PRIVATE_KEY: 'line1\\nline2',
    });
    expect(cfg?.privateKey).toBe('line1\nline2');
  });

  it('returns null config when any FCM env var is missing', () => {
    expect(readFcmConfig({ FCM_PROJECT_ID: 'proj-1' })).toBeNull();
  });

  it('builds high-priority anti-delay heads-up Android and WebPush payload', () => {
    const msg = buildFcmMessage('tok-123', {
      title: 'Klaim baru',
      body: 'Dimas mengklaim Ramen',
      tag: 'bill-abc',
      url: '/bills/abc',
      data: { billId: 'abc' },
    });
    expect(msg.message.android.priority).toBe('HIGH');
    expect(msg.message.android.notification.channel_id).toBe(ANDROID_URGENT_CHANNEL_ID);
    expect(msg.message.android.notification.notification_priority).toBe('PRIORITY_MAX');
    expect(msg.message.android.notification.default_vibrate_timings).toBe(true);
    expect(msg.message.webpush.headers.Urgency).toBe('high');
    expect(msg.message.data.billId).toBe('abc');
  });

  it('skips cleanly without HTTP calls when FCM is unconfigured', async () => {
    const { db } = makeFakeDb(['tok-1']);
    const service = new FcmService(db);
    const fetchFn = vi.fn();
    const res = await service.notifyUsers(
      ['user-1'],
      { title: 'Test', body: 'Body' },
      { config: null, fetchFn: fetchFn as unknown as typeof fetch },
    );
    expect(res).toEqual({ sent: 0, pruned: 0, skipped: true });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sends messages and prunes UNREGISTERED tokens', async () => {
    const { db, state } = makeFakeDb(['good-tok', 'stale-tok']);
    const service = new FcmService(db);
    const privateKey = makeTestPrivateKey();
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2.googleapis.com')) {
        return new Response(JSON.stringify({ access_token: 'access-1', expires_in: 3600 }), {
          status: 200,
        });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}'));
      if (parsed.message.token === 'stale-tok') {
        return new Response(
          JSON.stringify({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify({ name: 'projects/p/messages/1' }), { status: 200 });
    });

    const res = await service.notifyUsers(
      ['user-1'],
      { title: 'Tagihan', body: 'Sudah dikunci' },
      {
        config: {
          projectId: 'proj-1',
          clientEmail: 'svc@proj-1.iam.gserviceaccount.com',
          privateKey,
        },
        fetchFn: fetchFn as unknown as typeof fetch,
      },
    );

    expect(res).toEqual({ sent: 1, pruned: 1, skipped: false });
    expect(state.deleted.length).toBe(1);
  });
});
