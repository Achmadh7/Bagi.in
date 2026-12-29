export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
}

interface FetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  idempotencyKey?: string;
  cache?: RequestCache;
}

const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const inFlightGets = new Map<string, Promise<unknown>>();

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof ApiError) return RETRYABLE_STATUSES.has(err.status);
  return err instanceof TypeError;
}

async function performFetch<T>(url: string, method: string, options: FetchOptions): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: options.cache ?? 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ApiError(504, 'REQUEST_TIMEOUT', 'Server terlalu lama merespons. Coba muat ulang.');
    }
    throw err;
  }

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    const errObj = data?.error;
    throw new ApiError(
      res.status,
      errObj?.code ?? 'HTTP_ERROR',
      errObj?.message ?? 'Permintaan gagal diproses.',
      errObj?.details,
    );
  }

  return data as T;
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const url = `${getApiBaseUrl()}${path}`;

  if (method !== 'GET') {
    return performFetch<T>(url, method, options);
  }

  const dedupeKey = `${url}::${options.token ? options.token.slice(-16) : 'anon'}`;
  const existing = inFlightGets.get(dedupeKey);
  if (existing) {
    return existing as Promise<T>;
  }

  // Deduplicate simultaneous GET calls and retry once on flaky mobile network/5xx gateway errors.
  const requestPromise = (async () => {
    try {
      return await performFetch<T>(url, method, options);
    } catch (err) {
      if (!isTransientNetworkError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 350));
      return performFetch<T>(url, method, options);
    }
  })().finally(() => {
    inFlightGets.delete(dedupeKey);
  });

  inFlightGets.set(dedupeKey, requestPromise);
  return requestPromise;
}

export async function uploadBlobToSignedUrl(
  signedUrl: string,
  blob: Blob,
  mimeType: string,
): Promise<void> {
  const res = await fetch(signedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: blob,
  });
  if (!res.ok) {
    throw new Error('Gagal mengunggah file gambar. Periksa koneksi lalu coba lagi.');
  }
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
