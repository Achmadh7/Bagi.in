import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { getAllowedOrigins } from './env.js';

export function buildCorsOptions(): CorsOptions {
  const allowlist = new Set(getAllowedOrigins());
  return {
    origin(origin, callback) {
      // Allow server-to-server / native mobile clients with no Origin header.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowlist.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin not allowed by CORS: ${origin}`), false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    maxAge: 7200,
    credentials: false,
  };
}
