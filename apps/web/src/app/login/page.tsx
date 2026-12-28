'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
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
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <div className="coui-card p-6">
        <p className="text-sm font-semibold" style={{ color: 'var(--coui-primary-text)' }}>
          Bagi.in
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Masuk ke akun Anda</h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
          Teman yang hanya membuka tautan tagihan tidak perlu masuk. Masuk hanya diperlukan untuk
          membuat grup, membuat bill, dan mengonfirmasi pembayaran.
        </p>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={status === 'loading'}
          className="coui-btn-secondary mt-6 flex min-h-12 w-full items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          <GoogleMark />
          <span>{status === 'loading' ? 'Memproses...' : 'Lanjutkan dengan Google'}</span>
        </button>

        {message && (
          <p role="alert" className="coui-alert-error mt-4 p-3 text-sm">
            {message}
          </p>
        )}

        <p className="mt-6 text-center text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
          <Link
            href="/"
            className="font-medium underline underline-offset-2"
            style={{ color: 'var(--coui-primary-text)' }}
          >
            Kembali ke Beranda
          </Link>
        </p>
      </div>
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
