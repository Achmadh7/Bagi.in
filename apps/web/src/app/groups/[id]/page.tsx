'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch, getApiBaseUrl } from '@/lib/api';
import {
  BILL_CATEGORIES,
  CATEGORY_LABEL,
  formatBillDate,
  formatRupiah,
  STATUS_LABEL,
} from '@/lib/format';
import { getAccessToken } from '@/lib/supabase';
import { AppBottomNav } from '@/components/AppBottomNav';
import type { MemberItem } from '@/lib/types';

interface GroupDetail {
  group: { id: string; name: string; description: string | null; ownerId: string };
  members: MemberItem[];
  bills: {
    id: string;
    title: string;
    billDate: string;
    category?: string | null;
    note?: string | null;
    splitMode: string;
    status: string;
    grandTotalMinor: string;
    hasReceipt: boolean;
    receiptExpired: boolean;
  }[];
}

interface BalancesResponse {
  currentMemberId?: string;
  isOwner?: boolean;
  balances: { memberId: string; displayName: string; netMinor: string }[];
  simplifiedTransfers: {
    fromMemberId: string;
    fromDisplayName: string;
    toMemberId: string;
    toDisplayName: string;
    amountMinor: string;
    directSettleableMinor?: string;
    canSettleDirect?: boolean;
  }[];
}

export default function GroupDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const groupId = params.id;

  const [token, setToken] = useState<string | null>(null);
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [balances, setBalances] = useState<BalancesResponse | null>(null);
  const [tab, setTab] = useState<'bills' | 'balances' | 'members'>('bills');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [newMemberName, setNewMemberName] = useState('');
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editingMemberName, setEditingMemberName] = useState('');
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [inviteToken, setInviteToken] = useState('');
  const [exportingCsv, setExportingCsv] = useState(false);
  const [settlingKey, setSettlingKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const loadData = useCallback(
    async (accessToken: string) => {
      setLoading(true);
      setError('');
      try {
        const [groupData, balanceData] = await Promise.all([
          apiFetch<GroupDetail>(`/groups/${groupId}`, { token: accessToken }),
          apiFetch<BalancesResponse>(`/groups/${groupId}/balances`, { token: accessToken }),
        ]);
        setDetail(groupData);
        setBalances(balanceData);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat detail grup.');
      } finally {
        setLoading(false);
      }
    },
    [groupId],
  );

  useEffect(() => {
    (async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        router.replace('/login');
        return;
      }
      setToken(accessToken);
      await loadData(accessToken);
    })();
  }, [loadData, router]);

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!token || !newMemberName.trim()) return;
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/groups/${groupId}/members`, {
        method: 'POST',
        token,
        body: { displayName: newMemberName.trim() },
      });
      setNewMemberName('');
      setFeedback('Peserta baru ditambahkan.');
      await loadData(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah peserta.');
    }
  }

  async function handleRenameMember(e: FormEvent, memberId: string) {
    e.preventDefault();
    if (!token || !editingMemberName.trim()) return;
    setMemberBusyId(memberId);
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/groups/${groupId}/members/${memberId}`, {
        method: 'PATCH',
        token,
        body: { displayName: editingMemberName.trim() },
      });
      setEditingMemberId(null);
      setEditingMemberName('');
      setFeedback('Nama anggota diperbarui.');
      await loadData(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah nama anggota.');
    } finally {
      setMemberBusyId(null);
    }
  }

  async function handleRemoveMember(memberId: string, displayName: string) {
    if (!token) return;
    if (!window.confirm(`Keluarkan "${displayName}" dari grup ini?`)) return;
    setMemberBusyId(memberId);
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/groups/${groupId}/members/${memberId}`, {
        method: 'DELETE',
        token,
      });
      setFeedback(`${displayName} dikeluarkan dari grup.`);
      await loadData(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengeluarkan anggota.');
    } finally {
      setMemberBusyId(null);
    }
  }

  async function handleLeaveGroup() {
    if (!token || !detail) return;
    if (!window.confirm(`Keluar dari grup "${detail.group.name}"?`)) return;
    setMemberBusyId('leave');
    setError('');
    try {
      await apiFetch(`/groups/${groupId}/leave`, { method: 'POST', token });
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal keluar dari grup.');
      setMemberBusyId(null);
    }
  }

  async function handleRotateInvite() {
    if (!token) return;
    setError('');
    try {
      const res = await apiFetch<{ joinToken: string }>(`/groups/${groupId}/join-link/rotate`, {
        method: 'POST',
        token,
      });
      setInviteToken(res.joinToken);
      setFeedback('Token undangan baru dibuat.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat token undangan.');
    }
  }

  async function handleExportCsv() {
    if (!token || !detail) return;
    setExportingCsv(true);
    setError('');
    try {
      const res = await fetch(`${getApiBaseUrl()}/groups/${groupId}/export.csv`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error('Gagal mengekspor CSV riwayat grup.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `bagiin-${detail.group.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'grup'}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setFeedback('File CSV berhasil diunduh.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengekspor CSV.');
    } finally {
      setExportingCsv(false);
    }
  }

  async function handleSettleDirect(
    fromMemberId: string,
    toMemberId: string,
    fromName: string,
    toName: string,
    amountMinor: string,
  ) {
    if (!token) return;
    if (
      !window.confirm(
        `Tandai seluruh tagihan langsung dari ${fromName} ke ${toName} (${formatRupiah(amountMinor)}) sebagai lunas?`,
      )
    ) {
      return;
    }
    const key = `${fromMemberId}:${toMemberId}`;
    setSettlingKey(key);
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch<{
        settledSharesCount: number;
        settledBillsCount: number;
        totalSettledMinor: string;
      }>(`/groups/${groupId}/settle-up`, {
        method: 'POST',
        token,
        body: { fromMemberId, toMemberId },
      });
      setFeedback(
        `${res.settledSharesCount} bagian tagihan (${formatRupiah(res.totalSettledMinor)}) ditandai lunas.`,
      );
      await loadData(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menandai lunas.');
    } finally {
      setSettlingKey(null);
    }
  }

  const filteredBills =
    detail?.bills.filter((b) => {
      const matchStatus = statusFilter === 'all' ? true : b.status === statusFilter;
      const matchCategory =
        categoryFilter === 'all' ? true : (b.category ?? '') === categoryFilter;
      return matchStatus && matchCategory;
    }) ?? [];

  return (
    <div className="coui-has-bottom-nav mx-auto min-h-dvh max-w-2xl px-4 py-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center text-sm font-semibold"
          style={{ color: 'var(--coui-primary-text)' }}
        >
          Kembali ke Grup
        </Link>
        <div className="flex items-center gap-2">
          {detail && (
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={exportingCsv}
              className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold disabled:opacity-50"
            >
              {exportingCsv ? 'Mengekspor...' : 'Ekspor CSV'}
            </button>
          )}
          <Link
            href={`/bills/new?groupId=${groupId}`}
            className="coui-btn-primary flex min-h-11 items-center px-4 text-sm font-semibold"
          >
            + Buat Bill
          </Link>
        </div>
      </header>

      <main className="space-y-4">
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

        {loading || !detail ? (
          <p className="coui-card p-6 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
            Memuat data grup...
          </p>
        ) : (
          <>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">{detail.group.name}</h1>
              <p className="text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
                {detail.members.length} peserta aktif
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Bagian grup"
              className="flex gap-2 border-b pb-2"
              style={{ borderColor: 'var(--coui-divider)' }}
            >
              {(
                [
                  ['bills', 'Tagihan'],
                  ['balances', 'Ringkasan Utang'],
                  ['members', 'Anggota'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={
                    tab === key
                      ? 'coui-btn-primary min-h-11 px-4 text-sm font-semibold'
                      : 'coui-btn-secondary min-h-11 px-4 text-sm font-semibold'
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'bills' && (
              <section className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {[
                    ['all', 'Semua'],
                    ['claiming', 'Menunggu Klaim'],
                    ['published', 'Belum Lunas'],
                    ['settled', 'Lunas'],
                    ['draft', 'Draf'],
                    ['cancelled', 'Dibatalkan'],
                  ].map(([code, label]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setStatusFilter(code)}
                      className={
                        statusFilter === code
                          ? 'coui-btn-primary min-h-11 px-3 text-xs font-semibold'
                          : 'coui-btn-secondary min-h-11 px-3 text-xs font-medium'
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="group-category-filter" className="text-xs font-medium" style={{ color: 'var(--coui-label-secondary)' }}>
                    Kategori:
                  </label>
                  <select
                    id="group-category-filter"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="coui-input min-h-11 px-3 text-xs"
                  >
                    <option value="all">Semua kategori</option>
                    {BILL_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABEL[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                {filteredBills.length === 0 ? (
                  <div
                    className="coui-card p-6 text-center text-sm"
                    style={{ borderStyle: 'dashed', color: 'var(--coui-label-secondary)' }}
                  >
                    Belum ada tagihan pada filter ini.
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {filteredBills.map((bill) => (
                      <li key={bill.id}>
                        <Link
                          href={`/bills/${bill.id}`}
                          className="coui-card coui-press flex min-h-16 items-center justify-between gap-3 p-4"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold">{bill.title}</p>
                            <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                              {formatBillDate(bill.billDate)} ·{' '}
                              {STATUS_LABEL[bill.status] ?? bill.status}
                              {bill.category
                                ? ` · ${CATEGORY_LABEL[bill.category] ?? bill.category}`
                                : ''}
                            </p>
                            {bill.note && (
                              <p
                                className="mt-0.5 truncate text-xs"
                                style={{ color: 'var(--coui-label-tertiary)' }}
                              >
                                {bill.note}
                              </p>
                            )}
                          </div>
                          <p className="shrink-0 text-sm font-bold">
                            {formatRupiah(bill.grandTotalMinor)}
                          </p>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {tab === 'balances' && balances && (
              <section className="space-y-4">
                <div className="coui-card p-4">
                  <h2 className="text-sm font-semibold">Rekomendasi Transfer Minimum</h2>
                  <p className="mt-1 text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                    Dihitung hanya dari tagihan berstatus Belum Lunas. Tagihan yang masih menunggu
                    klaim belum masuk hitungan saldo.
                  </p>
                  {balances.simplifiedTransfers.length === 0 ? (
                    <p className="mt-3 text-sm" style={{ color: 'var(--coui-success)' }}>
                      Semua saldo grup sudah impas.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {balances.simplifiedTransfers.map((t, idx) => {
                        const rowKey = `${t.fromMemberId}:${t.toMemberId}`;
                        return (
                          <li
                            key={`${rowKey}-${idx}`}
                            className="coui-card-muted flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
                          >
                            <span>
                              <strong>{t.fromDisplayName}</strong> bayar ke{' '}
                              <strong>{t.toDisplayName}</strong>
                            </span>
                            <div className="flex items-center gap-2">
                              <span
                                className="font-bold"
                                style={{ color: 'var(--coui-primary-text)' }}
                              >
                                {formatRupiah(t.amountMinor)}
                              </span>
                              {t.canSettleDirect && (
                                <button
                                  type="button"
                                  disabled={settlingKey === rowKey}
                                  onClick={() =>
                                    void handleSettleDirect(
                                      t.fromMemberId,
                                      t.toMemberId,
                                      t.fromDisplayName,
                                      t.toDisplayName,
                                      t.directSettleableMinor ?? t.amountMinor,
                                    )
                                  }
                                  className="coui-btn-primary min-h-11 px-3 text-xs font-semibold disabled:opacity-50"
                                >
                                  {settlingKey === rowKey ? 'Menyimpan...' : 'Tandai Lunas'}
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="coui-card p-4">
                  <h2 className="text-sm font-semibold">Saldo Bersih per Anggota</h2>
                  <ul className="mt-3 divide-y" style={{ borderColor: 'var(--coui-divider)' }}>
                    {balances.balances.map((b) => {
                      const val = BigInt(b.netMinor);
                      return (
                        <li
                          key={b.memberId}
                          className="flex items-center justify-between py-2.5 text-sm"
                          style={{ borderColor: 'var(--coui-divider)' }}
                        >
                          <span>{b.displayName}</span>
                          <span
                            className="font-semibold"
                            style={{
                              color:
                                val > 0n
                                  ? 'var(--coui-success)'
                                  : val < 0n
                                    ? 'var(--coui-error)'
                                    : 'var(--coui-label-secondary)',
                            }}
                          >
                            {val > 0n ? `+${formatRupiah(val)}` : formatRupiah(val)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </section>
            )}

            {tab === 'members' && (
              <section className="space-y-4">
                <div className="coui-card p-4">
                  <h2 className="text-sm font-semibold">Daftar Peserta</h2>
                  <ul className="mt-3 divide-y" style={{ borderColor: 'var(--coui-divider)' }}>
                    {detail.members.map((m) => {
                      const isEditing = editingMemberId === m.id;
                      const canManage = Boolean(balances?.isOwner) && m.role !== 'owner';
                      return (
                        <li
                          key={m.id}
                          className="space-y-2 py-2.5 text-sm"
                          style={{ borderColor: 'var(--coui-divider)' }}
                        >
                          {isEditing ? (
                            <form
                              onSubmit={(e) => void handleRenameMember(e, m.id)}
                              className="flex flex-wrap items-center gap-2"
                            >
                              <label htmlFor={`edit-member-${m.id}`} className="sr-only">
                                Nama baru anggota
                              </label>
                              <input
                                id={`edit-member-${m.id}`}
                                type="text"
                                required
                                minLength={2}
                                maxLength={40}
                                value={editingMemberName}
                                onChange={(e) => setEditingMemberName(e.target.value)}
                                className="coui-input min-h-10 min-w-[140px] flex-1 px-3 text-sm"
                              />
                              <button
                                type="submit"
                                disabled={memberBusyId === m.id}
                                className="coui-btn-primary min-h-10 px-3 text-xs font-semibold disabled:opacity-50"
                              >
                                Simpan
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMemberId(null);
                                  setEditingMemberName('');
                                }}
                                className="coui-btn-secondary min-h-10 px-3 text-xs font-semibold"
                              >
                                Batal
                              </button>
                            </form>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-medium">{m.displayName}</p>
                                <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                                  {m.userId
                                    ? m.role === 'owner'
                                      ? 'Pemilik (akun)'
                                      : 'Terdaftar'
                                    : 'Tanpa akun'}
                                </p>
                              </div>
                              {canManage && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={memberBusyId !== null}
                                    onClick={() => {
                                      setEditingMemberId(m.id);
                                      setEditingMemberName(m.displayName);
                                    }}
                                    className="coui-btn-secondary min-h-10 px-3 text-xs font-semibold disabled:opacity-50"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={memberBusyId !== null}
                                    onClick={() => void handleRemoveMember(m.id, m.displayName)}
                                    className="coui-btn-secondary min-h-10 px-3 text-xs font-semibold disabled:opacity-50"
                                    style={{ color: 'var(--coui-error)' }}
                                  >
                                    {memberBusyId === m.id ? '...' : 'Hapus'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {balances && !balances.isOwner && (
                    <button
                      type="button"
                      disabled={memberBusyId !== null}
                      onClick={() => void handleLeaveGroup()}
                      className="coui-btn-secondary mt-4 min-h-11 w-full px-4 text-sm font-semibold disabled:opacity-50"
                      style={{ color: 'var(--coui-error)' }}
                    >
                      {memberBusyId === 'leave' ? 'Keluar...' : 'Keluar dari Grup'}
                    </button>
                  )}
                </div>

                <form onSubmit={handleAddMember} className="coui-card space-y-2 p-4">
                  <label htmlFor="placeholder-name" className="block text-sm font-semibold">
                    Tambah Peserta Tanpa Akun
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="placeholder-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={40}
                      value={newMemberName}
                      onChange={(e) => setNewMemberName(e.target.value)}
                      placeholder="Nama panggilan teman"
                      className="coui-input min-h-11 flex-1 px-3 text-base"
                    />
                    <button
                      type="submit"
                      className="coui-btn-primary min-h-11 px-4 text-sm font-semibold"
                    >
                      Tambah
                    </button>
                  </div>
                </form>

                <div className="coui-card p-4">
                  <h2 className="text-sm font-semibold">Kode Undangan Grup</h2>
                  <p className="mt-1 text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                    Berikan kode ini ke teman yang punya akun Bagi.in agar bisa bergabung.
                  </p>
                  <button
                    type="button"
                    onClick={handleRotateInvite}
                    className="coui-btn-secondary mt-3 min-h-11 px-4 text-sm font-semibold"
                  >
                    Buat Kode Undangan Baru
                  </button>
                  {inviteToken && (
                    <div className="coui-alert-info mt-3 p-3">
                      <p className="break-all font-mono text-xs">{inviteToken}</p>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(inviteToken)}
                        className="coui-btn-primary mt-2 min-h-11 px-3 text-xs font-semibold"
                      >
                        Salin Kode
                      </button>
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>
      <AppBottomNav groupId={groupId} />
    </div>
  );
}
