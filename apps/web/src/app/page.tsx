'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { apiFetch, ApiError } from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';
import { IosHints } from '@/components/IosHints';

interface GroupSummary {
  id: string;
  name: string;
  description: string | null;
  role: string;
  createdAt: string;
}

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [userLabel, setUserLabel] = useState<string>('');
  const [authChecked, setAuthChecked] = useState(false);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [creating, setCreating] = useState(false);
  const [joinToken, setJoinToken] = useState('');
  const [joinStatus, setJoinStatus] = useState('');
  const lastLoadedUserIdRef = useRef<string | null>(null);

  const loadGroups = useCallback(async (accessToken: string) => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<{ groups: GroupSummary[] }>('/groups', { token: accessToken });
      setGroups(data.groups);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memuat daftar grup.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | null = null;
    try {
      const supabase = getSupabaseBrowser();
      supabase.auth
        .getSession()
        .then(async ({ data }) => {
          if (!active) return;
          const session = data.session;
          const accessToken = session?.access_token ?? null;
          const userId = session?.user?.id ?? null;
          setToken(accessToken);
          setUserLabel(
            (session?.user?.user_metadata?.full_name as string | undefined) ??
              (session?.user?.user_metadata?.name as string | undefined) ??
              session?.user?.email ??
              '',
          );
          if (accessToken && userId && userId !== lastLoadedUserIdRef.current) {
            lastLoadedUserIdRef.current = userId;
            await loadGroups(accessToken);
          }
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : 'Konfigurasi belum lengkap.');
        })
        .finally(() => {
          if (active) setAuthChecked(true);
        });

      const sub = supabase.auth.onAuthStateChange((event, session) => {
        if (!active) return;
        const accessToken = session?.access_token ?? null;
        const userId = session?.user?.id ?? null;
        setToken(accessToken);
        setUserLabel(
          (session?.user?.user_metadata?.full_name as string | undefined) ??
            (session?.user?.user_metadata?.name as string | undefined) ??
            session?.user?.email ??
            '',
        );
        if (!accessToken || !userId) {
          lastLoadedUserIdRef.current = null;
          setGroups([]);
          return;
        }
        // Skip duplicate INITIAL_SESSION / background TOKEN_REFRESHED reloads for the same user.
        if (event === 'TOKEN_REFRESHED' || userId === lastLoadedUserIdRef.current) {
          return;
        }
        lastLoadedUserIdRef.current = userId;
        void loadGroups(accessToken);
      });
      subscription = sub.data.subscription;
    } catch (err) {
      if (active) {
        setError(err instanceof Error ? err.message : 'Konfigurasi belum lengkap.');
        setAuthChecked(true);
      }
    }
    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, [loadGroups]);

  async function handleCreateGroup(e: FormEvent) {
    e.preventDefault();
    if (!token || !newGroupName.trim()) return;
    setCreating(true);
    setError('');
    try {
      await apiFetch('/groups', {
        method: 'POST',
        token,
        body: { name: newGroupName.trim() },
      });
      setNewGroupName('');
      await loadGroups(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat grup.');
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinGroup(e: FormEvent) {
    e.preventDefault();
    if (!token || !joinToken.trim()) return;
    setJoinStatus('Bergabung...');
    try {
      await apiFetch('/groups/join', {
        method: 'POST',
        token,
        body: { joinToken: joinToken.trim() },
      });
      setJoinToken('');
      setJoinStatus('Berhasil bergabung ke grup.');
      await loadGroups(token);
    } catch (err) {
      setJoinStatus(err instanceof Error ? err.message : 'Token undangan tidak valid.');
    }
  }

  async function handleLogout() {
    await getSupabaseBrowser().auth.signOut();
    lastLoadedUserIdRef.current = null;
    setToken(null);
    setGroups([]);
  }

  return (
    <div className="mx-auto min-h-dvh max-w-2xl px-4 py-6">
      <header className="mb-6 flex items-center justify-between gap-3">
        <div>
          <span
            className="text-xl font-bold tracking-tight"
            style={{ color: 'var(--coui-primary-text)' }}
          >
            Bagi.in
          </span>
          {userLabel && (
            <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
              {userLabel}
            </p>
          )}
        </div>
        <nav aria-label="Navigasi utama" className="flex items-center gap-2">
          {token ? (
            <>
              <Link
                href="/profile"
                className="coui-btn-secondary flex min-h-11 items-center px-3.5 text-sm font-medium"
              >
                Profil
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="coui-btn-secondary min-h-11 px-3.5 text-sm font-medium"
              >
                Keluar
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="coui-btn-primary flex min-h-11 items-center px-4 text-sm font-semibold"
            >
              Masuk
            </Link>
          )}
        </nav>
      </header>

      <IosHints />

      <main>
        {!authChecked ? (
          <p className="coui-card p-6 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
            Memeriksa sesi...
          </p>
        ) : !token ? (
          <section className="coui-card p-6">
            <h1 className="text-2xl font-bold tracking-tight">
              Bagi tagihan makan bareng tanpa selisih rupiah
            </h1>
            <p
              className="mt-3 text-sm leading-relaxed"
              style={{ color: 'var(--coui-label-secondary)' }}
            >
              Foto struk sebagai acuan saat mengisi item, bagikan tautan ke grup WhatsApp agar teman
              di iPhone atau Android dapat menambahkan namanya sendiri dan mengklaim pesanannya,
              lalu pantau status bayar sampai lunas.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/login"
                className="coui-btn-primary flex min-h-11 items-center px-5 text-sm font-semibold"
              >
                Masuk dengan Google / Email
              </Link>
            </div>
            <p className="mt-5 text-xs" style={{ color: 'var(--coui-label-tertiary)' }}>
              Foto struk dan bukti transfer dibersihkan otomatis 30 hari setelah tagihan lunas atau
              dibatalkan. Catatan angka tetap tersimpan.
            </p>
          </section>
        ) : (
          <div className="space-y-5">
            <section className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold tracking-tight">Grup Pengeluaran</h1>
                <p className="text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
                  Pilih grup untuk melihat atau membuat tagihan.
                </p>
              </div>
              <Link
                href="/bills/new"
                className="coui-btn-primary flex min-h-11 items-center px-4 text-sm font-semibold"
              >
                + Buat Bill
              </Link>
            </section>

            {error && (
              <div role="alert" className="coui-alert-error p-3 text-sm">
                {error}
              </div>
            )}

            <section className="coui-card p-4">
              <h2 className="text-sm font-semibold">Buat Grup Baru</h2>
              <form onSubmit={handleCreateGroup} className="mt-3 flex flex-col gap-2 sm:flex-row">
                <label htmlFor="new-group-name" className="sr-only">
                  Nama grup baru
                </label>
                <input
                  id="new-group-name"
                  type="text"
                  required
                  maxLength={80}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Contoh: Makan Kantor, Trip Bandung"
                  className="coui-input min-h-11 flex-1 px-3 text-base"
                />
                <button
                  type="submit"
                  disabled={creating}
                  className="coui-btn-primary min-h-11 px-4 text-sm font-semibold disabled:opacity-50"
                >
                  {creating ? 'Menyimpan...' : 'Buat Grup'}
                </button>
              </form>
            </section>

            <section aria-label="Daftar grup">
              {loading ? (
                <div
                  className="coui-card p-6 text-sm"
                  style={{ color: 'var(--coui-label-secondary)' }}
                >
                  Memuat daftar grup...
                </div>
              ) : groups.length === 0 ? (
                <div
                  className="coui-card p-6 text-center"
                  style={{ borderStyle: 'dashed' }}
                >
                  <p className="text-sm font-medium">Belum ada grup</p>
                  <p className="mt-1 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
                    Buat grup pertama di atas atau gabung lewat kode undangan teman.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {groups.map((group) => (
                    <li key={group.id}>
                      <Link
                        href={`/groups/${group.id}`}
                        className="coui-card coui-press flex min-h-16 items-center justify-between px-4 py-3"
                      >
                        <div>
                          <p className="font-semibold">{group.name}</p>
                          <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                            Peran: {group.role === 'owner' ? 'Pemilik' : 'Anggota'}
                          </p>
                        </div>
                        <span
                          className="text-sm font-semibold"
                          style={{ color: 'var(--coui-primary-text)' }}
                        >
                          Buka
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="coui-card p-4">
              <h2 className="text-sm font-semibold">Gabung dengan Token Undangan</h2>
              <form onSubmit={handleJoinGroup} className="mt-3 flex flex-col gap-2 sm:flex-row">
                <label htmlFor="join-token" className="sr-only">
                  Token undangan grup
                </label>
                <input
                  id="join-token"
                  type="text"
                  value={joinToken}
                  onChange={(e) => setJoinToken(e.target.value)}
                  placeholder="Tempel kode undangan grup"
                  className="coui-input min-h-11 flex-1 px-3 text-base"
                />
                <button
                  type="submit"
                  className="coui-btn-secondary min-h-11 px-4 text-sm font-semibold"
                >
                  Gabung
                </button>
              </form>
              {joinStatus && (
                <p className="mt-2 text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                  {joinStatus}
                </p>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
