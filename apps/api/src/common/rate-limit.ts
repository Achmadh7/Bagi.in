import { HttpException, HttpStatus } from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

// Per-instance best-effort limiter for public endpoints.
// Pair with Vercel Firewall WAF rate limiting in production because serverless instances do not share memory.
const buckets = new Map<string, Bucket>();

export function enforceRateLimit(key: string, maxRequests: number, windowMs: number): void {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || now >= current.resetAt) {
    if (buckets.size > 5_000) {
      for (const [k, v] of buckets) {
        if (now >= v.resetAt) buckets.delete(k);
      }
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  if (current.count >= maxRequests) {
    throw new HttpException(
      {
        code: 'RATE_LIMITED',
        message: 'Terlalu banyak permintaan. Coba beberapa saat lagi.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  current.count += 1;
}
