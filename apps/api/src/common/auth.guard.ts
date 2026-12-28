import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface AuthUser {
  id: string;
  email?: string;
  displayName?: string;
  avatarUrl?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let cachedIssuer: string | null = null;

function getJwks() {
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL environment variable is required');
  }
  const issuer = `${supabaseUrl}/auth/v1`;
  if (!cachedJwks || cachedIssuer !== issuer) {
    cachedIssuer = issuer;
    cachedJwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  }
  return { jwks: cachedJwks, issuer };
}

@Injectable()
export class SupabaseJwksGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException({
        code: 'MISSING_BEARER_TOKEN',
        message: 'Token login tidak ditemukan.',
      });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException({
        code: 'EMPTY_BEARER_TOKEN',
        message: 'Token login kosong.',
      });
    }

    try {
      const { jwks, issuer } = getJwks();
      const { payload } = await jwtVerify(token, jwks, {
        issuer,
        audience: 'authenticated',
      });

      if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new Error('Missing sub claim');
      }

      const userMeta =
        payload.user_metadata && typeof payload.user_metadata === 'object'
          ? (payload.user_metadata as Record<string, unknown>)
          : undefined;

      req.user = {
        id: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : undefined,
        displayName:
          typeof userMeta?.full_name === 'string'
            ? userMeta.full_name
            : typeof userMeta?.name === 'string'
              ? userMeta.name
              : undefined,
        avatarUrl:
          typeof userMeta?.avatar_url === 'string'
            ? userMeta.avatar_url
            : typeof userMeta?.picture === 'string'
              ? userMeta.picture
              : undefined,
      };
      return true;
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_JWT',
        message: 'Sesi tidak valid atau sudah berakhir. Silakan masuk ulang.',
      });
    }
  }
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!req.user) {
    throw new UnauthorizedException({
      code: 'UNAUTHENTICATED',
      message: 'Autentikasi diperlukan.',
    });
  }
  return req.user;
});
