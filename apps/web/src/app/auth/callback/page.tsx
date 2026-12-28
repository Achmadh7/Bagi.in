'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { getSupabaseBrowser } from '@/lib/supabase';

function consumePostAuthPath(): string {
  try {
    const next = window.sessionStorage.getItem('bagiin_auth_next');
    window.sessionStorage.removeItem('bagiin_auth_next');
    if (next && next.startsWith('/') && !next.startsWith('//')) {
      return next;
    }
  } catch {
    // Ignore storage access errors and fall back home.
  }
  return '/';
}

function AuthCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState('');
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    let active = true;
    (async () => {
      const oauthError = searchParams.get('error_description') ?? searchParams.get('error');
      if (oauthError) {
        if (active) setError(oauthError);
        return;
      }

      const supabase = getSupabaseBrowser();
      try {
        const code = searchParams.get('code');
        if (code) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
          if (exchangeError) throw exchangeError;
        } else {
          await supabase.auth.getSession();
        }
        if (active) router.replace(consumePostAuthPath());
      } catch (err) {
        // If another tab or prior attempt already hydrated a valid session, continue home.
        const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        if (data.session) {
          if (active) router.replace(consumePostAuthPath());
          return;
        }
        if (active) {
          setError(err instanceof Error ? err.message : 'Gagal menyelesaikan login Google.');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [router, searchParams]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <div className="coui-card p-6 text-center">
        {error ? (
          <>
            <p role="alert" className="coui-alert-error p-3 text-sm">
              {error}
            </p>
            <Link
              href="/login"
              className="coui-btn-primary mt-4 inline-flex min-h-11 items-center justify-center px-5 text-sm font-semibold"
            >
              Kembali ke Login
            </Link>
          </>
        ) : (
          <p className="text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
            Menyelesaikan proses masuk dengan Google...
          </p>
        )}
      </div>
    </main>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex min-h-dvh max-w-md items-center justify-center px-4 text-sm">
          Memproses sesi...
        </main>
      }
    >
      <AuthCallbackContent />
    </Suspense>
  );
}
