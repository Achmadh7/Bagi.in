'use client';

import { FormEvent, Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { getSupabaseBrowser } from '@/lib/supabase';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.8-2.1-6.8-5H1.2v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.2 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.2a12 12 0 0 0 0 10.8l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A11.9 11.9 0 0 0 12 0 12 12 0 0 0 1.2 6.6l4 3.1c1-2.9 3.6-4.9 6.8-4.9Z"
      />
    </svg>
  );
}

function LoginContent() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'sent' | 'error'>('idle');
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

  async function handleEmailOtp(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) {
      setStatus('error');
      setMessage('Masukkan alamat email terlebih dahulu.');
      return;
    }
    setStatus('loading');
    setMessage('');
    try {
      const supabase = getSupabaseBrowser();
      const emailRedirectTo = `${window.location.origin}/auth/callback`;
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo },
      });
      if (error) throw error;
      setStatus('sent');
      setMessage('Tautan masuk sudah dikirim ke email Anda. Periksa kotak masuk atau folder spam.');
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Gagal mengirim tautan masuk.');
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
          <span>Lanjutkan dengan Google</span>
        </button>

        <div
          className="my-5 flex items-center gap-3 text-xs"
          style={{ color: 'var(--coui-label-tertiary)' }}
        >
          <span className="h-px flex-1" style={{ backgroundColor: 'var(--coui-divider)' }} />
          <span>atau email</span>
          <span className="h-px flex-1" style={{ backgroundColor: 'var(--coui-divider)' }} />
        </div>

        <form onSubmit={handleEmailOtp} className="space-y-3">
          <div>
            <label htmlFor="email" className="block text-sm font-medium">
              Alamat Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
              className="coui-input mt-1 min-h-11 w-full px-3 py-2 text-base"
            />
          </div>
          <button
            type="submit"
            disabled={status === 'loading'}
            className="coui-btn-primary min-h-11 w-full px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
          >
            {status === 'loading' ? 'Memproses...' : 'Kirim Tautan Masuk'}
          </button>
        </form>

        {message && (
          <p
            role={status === 'error' ? 'alert' : 'status'}
            className={`mt-4 p-3 text-sm ${
              status === 'error' ? 'coui-alert-error' : 'coui-alert-info'
            }`}
          >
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
