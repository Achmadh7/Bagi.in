'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch, uploadBlobToSignedUrl } from '@/lib/api';
import { compressReceiptImage } from '@/lib/image-compress';
import { getAccessToken, getSupabaseBrowser } from '@/lib/supabase';
import { AppBottomNav } from '@/components/AppBottomNav';
import type { PayerPaymentMethod } from '@/lib/types';

interface MeResponse {
  profile: { id: string; displayName: string; email: string | null; avatarUrl?: string | null };
  paymentMethods: PayerPaymentMethod[];
}

export default function ProfilePage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [methods, setMethods] = useState<PayerPaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [type, setType] = useState<'bank' | 'ewallet' | 'qris'>('bank');
  const [providerName, setProviderName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [qrisFile, setQrisFile] = useState<File | null>(null);
  const [savingMethod, setSavingMethod] = useState(false);

  const loadMe = useCallback(async (accessToken: string) => {
    setLoading(true);
    try {
      const data = await apiFetch<MeResponse>('/me', { token: accessToken });
      setProfileName(data.profile.displayName);
      setAvatarUrl(data.profile.avatarUrl ?? null);
      setMethods(data.paymentMethods);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat profil.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        router.replace('/login');
        return;
      }
      setToken(accessToken);
      await loadMe(accessToken);
    })();
  }, [loadMe, router]);

  async function handleSaveName(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setFeedback('');
    setError('');
    try {
      await apiFetch('/me', {
        method: 'PATCH',
        token,
        body: { displayName: profileName },
      });
      setFeedback('Nama profil disimpan.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan nama.');
    }
  }

  async function handleAddMethod(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingMethod(true);
    setFeedback('');
    setError('');
    try {
      let qrisStoragePath: string | undefined;
      if (qrisFile) {
        const compressed = await compressReceiptImage(qrisFile);
        const signed = await apiFetch<{ storagePath: string; signedUrl: string }>(
          '/storage/signed-upload-url',
          {
            method: 'POST',
            token,
            body: {
              bucket: 'qris-codes',
              mimeType: compressed.mimeType,
              sizeBytes: compressed.sizeBytes,
            },
          },
        );
        await uploadBlobToSignedUrl(signed.signedUrl, compressed.blob, compressed.mimeType);
        qrisStoragePath = signed.storagePath;
      }

      await apiFetch('/me/payment-methods', {
        method: 'POST',
        token,
        body: {
          type,
          providerName,
          accountNumber: type === 'qris' ? undefined : accountNumber || undefined,
          accountHolder,
          qrisStoragePath,
          isDefault: methods.length === 0,
        },
      });
      setProviderName('');
      setAccountNumber('');
      setAccountHolder('');
      setQrisFile(null);
      setFeedback('Metode pembayaran ditambahkan.');
      await loadMe(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah metode pembayaran.');
    } finally {
      setSavingMethod(false);
    }
  }

  async function handleDeleteMethod(id: string) {
    if (!token) return;
    try {
      await apiFetch(`/me/payment-methods/${id}`, { method: 'DELETE', token });
      await loadMe(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus metode pembayaran.');
    }
  }

  async function handleDeleteAccount() {
    if (!token) return;
    const confirmed = window.confirm(
      'Hapus akun Anda? Data profil dan info rekening akan dianonimkan/dihapus. Riwayat nominal tagihan bersama tetap utuh.',
    );
    if (!confirmed) return;
    try {
      await apiFetch('/me', { method: 'DELETE', token });
      await getSupabaseBrowser().auth.signOut();
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus akun.');
    }
  }

  return (
    <div className="coui-has-bottom-nav mx-auto min-h-dvh max-w-2xl px-4 py-6">
      <header className="mb-6 flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center text-sm font-semibold"
          style={{ color: 'var(--coui-primary-text)' }}
        >
          Kembali ke Beranda
        </Link>
        <span className="text-sm font-bold">Profil</span>
      </header>

      <main className="space-y-5">
        <div className="flex items-center gap-3">
          {avatarUrl && (
            <img
              src={avatarUrl}
              alt="Foto profil"
              width={48}
              height={48}
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-full object-cover"
            />
          )}
          <h1 className="text-2xl font-bold tracking-tight">Profil & Rekening</h1>
        </div>

        {error && (
          <div role="alert" className="coui-alert-error p-3 text-sm">
            {error}
          </div>
        )}
        {feedback && (
          <div role="status" className="coui-alert-info p-3 text-sm">
            {feedback}
          </div>
        )}

        {loading ? (
          <p className="coui-card p-6 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
            Memuat profil...
          </p>
        ) : (
          <>
            <form onSubmit={handleSaveName} className="coui-card space-y-3 p-4">
              <label htmlFor="profile-name" className="block text-sm font-semibold">
                Nama Tampilan
              </label>
              <input
                id="profile-name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="coui-input min-h-11 w-full px-3 text-base"
              />
              <button
                type="submit"
                className="coui-btn-primary min-h-11 px-4 text-sm font-semibold"
              >
                Simpan Nama
              </button>
            </form>

            <section className="coui-card space-y-4 p-4">
              <div>
                <h2 className="text-base font-semibold">Info Pembayaran (Rekening / QRIS)</h2>
                <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                  Hanya ditampilkan kepada peserta ketika tagihan yang Anda bayari sudah dikunci
                  (status Belum Lunas).
                </p>
              </div>

              {methods.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
                  Belum ada rekening atau QRIS tersimpan.
                </p>
              ) : (
                <ul className="space-y-2">
                  {methods.map((m) => (
                    <li
                      key={m.id}
                      className="coui-card-muted flex flex-wrap items-center justify-between gap-2 p-3"
                    >
                      <div>
                        <p className="text-sm font-semibold">
                          {m.providerName} ({m.type.toUpperCase()})
                        </p>
                        <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                          {m.accountNumber ? `${m.accountNumber} a.n. ` : 'a.n. '}
                          {m.accountHolder}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteMethod(m.id)}
                        className="coui-btn-secondary min-h-11 px-3 text-xs font-medium"
                        style={{ color: 'var(--coui-error)' }}
                      >
                        Hapus
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form
                onSubmit={handleAddMethod}
                className="space-y-3 border-t pt-4"
                style={{ borderColor: 'var(--coui-divider)' }}
              >
                <h3 className="text-sm font-semibold">Tambah Metode Baru</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="pm-type"
                      className="block text-xs font-medium"
                      style={{ color: 'var(--coui-label-secondary)' }}
                    >
                      Jenis
                    </label>
                    <select
                      id="pm-type"
                      value={type}
                      onChange={(e) => setType(e.target.value as 'bank' | 'ewallet' | 'qris')}
                      className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
                    >
                      <option value="bank">Transfer Bank</option>
                      <option value="ewallet">E-Wallet</option>
                      <option value="qris">QRIS Statis</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="pm-provider"
                      className="block text-xs font-medium"
                      style={{ color: 'var(--coui-label-secondary)' }}
                    >
                      Nama Bank / Penyedia
                    </label>
                    <input
                      id="pm-provider"
                      type="text"
                      required
                      value={providerName}
                      onChange={(e) => setProviderName(e.target.value)}
                      placeholder="Contoh: BCA, GoPay, QRIS"
                      className="coui-input mt-1 min-h-11 w-full px-3 text-base"
                    />
                  </div>
                </div>
                {type !== 'qris' && (
                  <div>
                    <label
                      htmlFor="pm-number"
                      className="block text-xs font-medium"
                      style={{ color: 'var(--coui-label-secondary)' }}
                    >
                      Nomor Rekening / HP
                    </label>
                    <input
                      id="pm-number"
                      type="text"
                      inputMode="numeric"
                      required
                      value={accountNumber}
                      onChange={(e) => setAccountNumber(e.target.value)}
                      className="coui-input mt-1 min-h-11 w-full px-3 text-base"
                    />
                  </div>
                )}
                <div>
                  <label
                    htmlFor="pm-holder"
                    className="block text-xs font-medium"
                    style={{ color: 'var(--coui-label-secondary)' }}
                  >
                    Nama Pemilik Rekening
                  </label>
                  <input
                    id="pm-holder"
                    type="text"
                    required
                    value={accountHolder}
                    onChange={(e) => setAccountHolder(e.target.value)}
                    className="coui-input mt-1 min-h-11 w-full px-3 text-base"
                  />
                </div>
                <div>
                  <label
                    htmlFor="pm-qris"
                    className="block text-xs font-medium"
                    style={{ color: 'var(--coui-label-secondary)' }}
                  >
                    Foto QRIS Statis (opsional, JPG/PNG/WebP maks. 5 MB)
                  </label>
                  <input
                    id="pm-qris"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => setQrisFile(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingMethod}
                  className="coui-btn-primary min-h-11 px-4 text-sm font-semibold disabled:opacity-50"
                >
                  {savingMethod ? 'Menyimpan...' : 'Simpan Metode Pembayaran'}
                </button>
              </form>
            </section>

            <section className="coui-alert-error p-4">
              <h2 className="text-sm font-semibold">Hapus Akun</h2>
              <p className="mt-1 text-xs">
                Menghapus data pribadi dan info rekening Anda secara permanen. Riwayat nominal pada
                tagihan bersama tetap dijaga agar perhitungan teman tidak rusak.
              </p>
              <button
                type="button"
                onClick={handleDeleteAccount}
                className="coui-btn-secondary mt-3 min-h-11 px-4 text-sm font-semibold"
                style={{ color: 'var(--coui-error)' }}
              >
                Hapus Akun Saya
              </button>
            </section>
          </>
        )}
      </main>
      <AppBottomNav />
    </div>
  );
}
