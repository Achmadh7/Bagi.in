import { Inject, Injectable, Logger } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { importPKCS8, SignJWT } from 'jose';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';
import { deviceTokens } from '../../db/schema.js';

export const ANDROID_URGENT_CHANNEL_ID = 'bagiin_urgent';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_TIMEOUT_MS = 3500;

export interface FcmNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  data?: Record<string, string>;
}

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function readFcmConfig(env: NodeJS.ProcessEnv = process.env): FcmConfig | null {
  const projectId = env.FCM_PROJECT_ID?.trim();
  const clientEmail = env.FCM_CLIENT_EMAIL?.trim();
  const rawKey = env.FCM_PRIVATE_KEY?.trim();
  if (!projectId || !clientEmail || !rawKey) return null;
  // Vercel/dotenv often store PEM keys with literal "\n" escapes.
  const privateKey = rawKey.replace(/\\n/g, '\n');
  return { projectId, clientEmail, privateKey };
}

export function buildFcmMessage(token: string, payload: FcmNotificationPayload) {
  const data: Record<string, string> = {
    title: payload.title,
    body: payload.body,
    ...(payload.url ? { url: payload.url } : {}),
    ...(payload.tag ? { tag: payload.tag } : {}),
    ...(payload.data ?? {}),
  };

  return {
    message: {
      token,
      notification: {
        title: payload.title,
        body: payload.body,
      },
      data,
      android: {
        priority: 'HIGH',
        ttl: '3600s',
        notification: {
          channel_id: ANDROID_URGENT_CHANNEL_ID,
          sound: 'default',
          default_vibrate_timings: true,
          default_light_settings: true,
          visibility: 'PUBLIC',
          notification_priority: 'PRIORITY_MAX',
          ...(payload.tag ? { tag: payload.tag } : {}),
        },
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '3600',
        },
        notification: {
          title: payload.title,
          body: payload.body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          requireInteraction: true,
          vibrate: [200, 100, 200],
          renotify: Boolean(payload.tag),
          ...(payload.tag ? { tag: payload.tag } : {}),
        },
        ...(payload.url ? { fcm_options: { link: payload.url } } : {}),
      },
    },
  };
}

function isUnregisteredError(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  if (status !== 400 && status !== 410) return false;
  return bodyText.includes('UNREGISTERED') || bodyText.includes('INVALID_REGISTRATION');
}

@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);
  private cachedAccessToken: { token: string; expiresAtMs: number; clientEmail: string } | null = null;

  constructor(@Inject(DB_TOKEN) private readonly db: Database) {}

  private async getAccessToken(config: FcmConfig, fetchFn: typeof fetch): Promise<string> {
    if (
      this.cachedAccessToken &&
      this.cachedAccessToken.clientEmail === config.clientEmail &&
      this.cachedAccessToken.expiresAtMs > Date.now()
    ) {
      return this.cachedAccessToken.token;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const key = await importPKCS8(config.privateKey, 'RS256');
    const assertion = await new SignJWT({ scope: FCM_SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(config.clientEmail)
      .setSubject(config.clientEmail)
      .setAudience(GOOGLE_TOKEN_URL)
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 3600)
      .sign(key);

    const res = await fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`FCM OAuth token exchange failed: HTTP ${res.status}`);
    }
    const json = (await res.json()) as { access_token: string; expires_in?: number };
    const ttlSec = Math.max(60, (json.expires_in ?? 3600) - 60);
    this.cachedAccessToken = {
      token: json.access_token,
      expiresAtMs: Date.now() + ttlSec * 1000,
      clientEmail: config.clientEmail,
    };
    return json.access_token;
  }

  async notifyUsers(
    userIds: string[],
    payload: FcmNotificationPayload,
    options?: { config?: FcmConfig | null; fetchFn?: typeof fetch },
  ): Promise<{ sent: number; pruned: number; skipped: boolean }> {
    const uniqueIds = Array.from(new Set(userIds.filter((id) => id.length > 0)));
    if (uniqueIds.length === 0) return { sent: 0, pruned: 0, skipped: true };

    const config = options?.config === undefined ? readFcmConfig() : options.config;
    if (!config) return { sent: 0, pruned: 0, skipped: true };

    const fetchFn = options?.fetchFn ?? fetch;

    try {
      const rows = await this.db
        .select({ token: deviceTokens.token })
        .from(deviceTokens)
        .where(inArray(deviceTokens.userId, uniqueIds));

      if (rows.length === 0) return { sent: 0, pruned: 0, skipped: false };

      const accessToken = await this.getAccessToken(config, fetchFn);
      const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;
      const staleTokens: string[] = [];
      let sent = 0;

      // Bound wait inside the request lifecycle because serverless freezes unawaited background tasks.
      await Promise.allSettled(
        rows.map(async ({ token }) => {
          const res = await fetchFn(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(buildFcmMessage(token, payload)),
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          });
          if (res.ok) {
            sent += 1;
            return;
          }
          const errText = await res.text().catch(() => '');
          if (isUnregisteredError(res.status, errText)) {
            staleTokens.push(token);
          } else {
            this.logger.warn(`FCM send failed: HTTP ${res.status}`);
          }
        }),
      );

      if (staleTokens.length > 0) {
        await this.db.delete(deviceTokens).where(inArray(deviceTokens.token, staleTokens));
      }
      return { sent, pruned: staleTokens.length, skipped: false };
    } catch (err) {
      this.logger.warn(`FCM notify skipped: ${err instanceof Error ? err.message : 'unknown error'}`);
      return { sent: 0, pruned: 0, skipped: false };
    }
  }
}
