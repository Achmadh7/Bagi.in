'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getSupabaseBrowser } from '@/lib/supabase';
import { GoogleMark } from '@/components/GoogleMark';

function LoginContent() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const oauthErr = searchParams.get('error_description') ?? searchParams.get('error');
    if (oauthErr) {
      setStatus('error');
      setMessage(oauthErr);
    }
  }, [searchParams]);

  async function handleGoogleLogin() {
    setStatus('loading');
    setMessage('');
    try {
      const supabase = getSupabaseBrowser();
      const redirectTo = `${window.location.origin}/auth/callback`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) throw error;
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Gagal memulai login Google.');
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-4 py-6">
      <div className="coui-login-hero flex-1" aria-hidden="true">
        <div className="coui-ripple-layer">
          <span className="coui-ripple-ring" />
          <span className="coui-ripple-ring coui-ripple-r2" />
          <span className="coui-ripple-ring coui-ripple-r3" />
          <span className="coui-ripple-ring coui-ripple-r4" />
        </div>
        <div className="coui-gate-wrap">
          <div className="coui-gate-rig">
            <div className="coui-gate-core">B</div>
            <div className="coui-gate-door coui-gate-left">Rp</div>
            <div className="coui-gate-door coui-gate-right">&#x2713;</div>
          </div>
        </div>
      </div>

      <section className="coui-card relative z-10 p-6">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold"
            style={{ backgroundColor: 'var(--coui-primary-action)', color: 'var(--coui-on-primary)' }}
            aria-hidden="true"
          >
            B
          </span>
          <span className="text-sm font-bold" style={{ color: 'var(--coui-primary-text)' }}>
            Bagi.in
          </span>
        </div>

        <h1 className="mt-3 text-2xl font-bold leading-tight tracking-tight">
          Bagi tagihan tanpa selisih
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
          Masuk dengan Google untuk membuat grup, foto struk, dan pantau pembayaran.
        </p>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={status === 'loading'}
          className="coui-btn-secondary mt-5 flex min-h-12 w-full items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
          style={{ border: '1px solid var(--coui-divider)' }}
        >
          <GoogleMark />
          <span>{status === 'loading' ? 'Memproses...' : 'Lanjutkan dengan Google'}</span>
        </button>

        {message && (
          <p role="alert" className="coui-alert-error mt-4 p-3 text-sm">
            {message}
          </p>
        )}
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-md p-6 text-sm">Memuat halaman login...</main>}>
      <LoginContent />
    </Suspense>
  );
}
