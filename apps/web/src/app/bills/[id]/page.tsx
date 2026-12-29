'use client';

import { FormEvent, Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { apiFetch, ApiError, createIdempotencyKey } from '@/lib/api';
import {
  BILL_CATEGORIES,
  buildBillSummaryText,
  CATEGORY_LABEL,
  formatBillDate,
  formatRupiah,
  parseRupiahInput,
  STATUS_LABEL,
} from '@/lib/format';
import { getAccessToken } from '@/lib/supabase';
import type { BillItemView, MemberItem, PayerPaymentMethod, ShareView } from '@/lib/types';
import { AppBottomNav } from '@/components/AppBottomNav';
import { ReceiptZoomViewer } from '@/components/ReceiptZoomViewer';

interface BillDetailResponse {
  bill: {
    id: string;
    groupId: string;
    title: string;
    billDate: string;
    category?: string | null;
    note?: string | null;
    splitMode: string;
    status: string;
    version: number;
    subtotalMinor: string;
    discountMinor: string;
    serviceBps: number;
    taxBps: number;
    taxIncludesService: boolean;
    discountBeforeTax: boolean;
    serviceChargeMinor: string;
    taxMinor: string;
    roundingMinor: string;
    grandTotalMinor: string;
    receiptUrl: string | null;
    receiptExpired: boolean;
    payerMemberId: string;
  };
  permissions: { isOwnerOrCreator: boolean; isPayer: boolean };
  members: MemberItem[];
  items: BillItemView[];
  shares: ShareView[];
  estimate: {
    unclaimedTotalMinor: string;
    unclaimedItems: { itemId: string; name: string; missingUnits: number; unclaimedMinor: string }[];
  } | null;
  auditLogs: { id: string; actorLabel: string; action: string; createdAt: string }[];
  payerPaymentMethods?: PayerPaymentMethod[];
}

function BillDetailContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const billId = params.id;

  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<BillDetailResponse | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(searchParams.get('newToken'));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [unclaimedAlert, setUnclaimedAlert] = useState(false);

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editDiscount, setEditDiscount] = useState('0');
  const [editServicePct, setEditServicePct] = useState('0');
  const [editTaxPct, setEditTaxPct] = useState('0');
  const [editTaxIncludesService, setEditTaxIncludesService] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadBill = useCallback(
    async (accessToken: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await apiFetch<BillDetailResponse>(`/bills/${billId}`, { token: accessToken });
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat detail bill.');
      } finally {
        setLoading(false);
      }
    },
    [billId],
  );

  useEffect(() => {
    (async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        router.replace('/login');
        return;
      }
      setToken(accessToken);
      await loadBill(accessToken);
    })();
  }, [loadBill, router]);

  function openEditForm() {
    if (!data) return;
    setEditTitle(data.bill.title);
    setEditDate(data.bill.billDate);
    setEditCategory(data.bill.category ?? '');
    setEditNote(data.bill.note ?? '');
    setEditDiscount(data.bill.discountMinor);
    setEditServicePct(String((data.bill.serviceBps ?? 0) / 100));
    setEditTaxPct(String((data.bill.taxBps ?? 0) / 100));
    setEditTaxIncludesService(data.bill.taxIncludesService);
    setEditing(true);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!token || !data) return;
    setSavingEdit(true);
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/bills/${billId}`, {
        method: 'PATCH',
        token,
        body: {
          expectedVersion: data.bill.version,
          title: editTitle.trim(),
          billDate: editDate,
          category: editCategory || null,
          note: editNote.trim() || null,
          discountMinor: parseRupiahInput(editDiscount),
          serviceBps: Math.round((Number(editServicePct) || 0) * 100),
          taxBps: Math.round((Number(editTaxPct) || 0) * 100),
          taxIncludesService: editTaxIncludesService,
        },
      });
      setEditing(false);
      setFeedback('Perubahan bill disimpan.');
      await loadBill(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan bill.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleCancelBill() {
    if (!token || !data) return;
    if (!window.confirm('Batalkan tagihan ini? Tautan publik akan langsung dicabut.')) return;
    setError('');
    try {
      await apiFetch(`/bills/${billId}/cancel`, { method: 'POST', token });
      setShareToken(null);
      setFeedback('Tagihan dibatalkan.');
      await loadBill(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membatalkan tagihan.');
    }
  }

  async function handleLock(resolution?: 'split_even' | 'assign_payer') {
    if (!token || !data) return;
    setError('');
    setFeedback('');
    setUnclaimedAlert(false);
    try {
      await apiFetch(`/bills/${billId}/lock-claims`, {
        method: 'POST',
        token,
        idempotencyKey: createIdempotencyKey(),
        body: {
          expectedVersion: data.bill.version,
          ...(resolution ? { unclaimedResolution: resolution } : {}),
        },
      });
      setFeedback('Tagihan dikunci dan siap dibayar.');
      await loadBill(token);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNCLAIMED_ITEMS_EXIST') {
        setUnclaimedAlert(true);
        setError('Masih ada item belum diklaim. Pilih cara membagi sisa item di bawah.');
      } else {
        setError(err instanceof Error ? err.message : 'Gagal mengunci klaim.');
      }
    }
  }

  async function handleShareAction(action: 'rotate' | 'revoke') {
    if (!token) return;
    setError('');
    try {
      if (action === 'rotate') {
        const res = await apiFetch<{ shareToken: string }>(`/bills/${billId}/share-link/rotate`, {
          method: 'POST',
          token,
          body: { allowGuestClaimItems: true, allowGuestClaimPayment: true },
        });
        setShareToken(res.shareToken);
        setFeedback('Tautan baru dibuat.');
      } else {
        await apiFetch(`/bills/${billId}/share-link`, { method: 'DELETE', token });
        setShareToken(null);
        setFeedback('Tautan publik dicabut.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui tautan.');
    }
  }

  async function handleShareSettlement(shareId: string, action: 'verify' | 'reject' | 'revert') {
    if (!token) return;
    setError('');
    try {
      if (action === 'reject') {
        const reason = window.prompt('Masukkan alasan penolakan (min. 3 karakter):');
        if (!reason || reason.trim().length < 3) return;
        await apiFetch(`/bills/${billId}/shares/${shareId}/reject`, {
          method: 'POST',
          token,
          body: { reason: reason.trim() },
        });
      } else {
        await apiFetch(`/bills/${billId}/shares/${shareId}/${action}`, {
          method: 'POST',
          token,
          idempotencyKey: action === 'verify' ? createIdempotencyKey() : undefined,
        });
      }
      await loadBill(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status pembayaran.');
    }
  }

  const memberName = (id: string) =>
    data?.members.find((m) => m.id === id)?.displayName ?? 'Peserta';
  const shareUrl =
    shareToken && typeof window !== 'undefined' ? `${window.location.origin}/b/${shareToken}` : null;
  const canEdit =
    Boolean(data?.permissions.isOwnerOrCreator) &&
    data?.bill.status !== 'settled' &&
    data?.bill.status !== 'cancelled';

  return (
    <div className="coui-has-bottom-nav mx-auto min-h-dvh max-w-2xl px-4 py-6">
      <header className="mb-5 flex items-center justify-between">
        <Link
          href={data ? `/groups/${data.bill.groupId}` : '/'}
          className="inline-flex min-h-11 items-center text-sm font-semibold"
          style={{ color: 'var(--coui-primary-text)' }}
        >
          Kembali ke Grup
        </Link>
        {data && (
          <span className="coui-badge px-3 py-1 text-xs font-semibold">
            {STATUS_LABEL[data.bill.status] ?? data.bill.status}
          </span>
        )}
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

        {loading || !data ? (
          <p className="coui-card p-6 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
            Memuat detail tagihan...
          </p>
        ) : (
          <>
            <section className="coui-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight">{data.bill.title}</h1>
                  <p className="text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
                    {formatBillDate(data.bill.billDate)} · Total{' '}
                    <strong style={{ color: 'var(--coui-label-primary)' }}>
                      {formatRupiah(data.bill.grandTotalMinor)}
                    </strong>
                  </p>
                </div>
                {canEdit && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => (editing ? setEditing(false) : openEditForm())}
                      className="coui-btn-secondary min-h-10 px-3 text-xs font-semibold"
                    >
                      {editing ? 'Tutup Edit' : 'Edit Bill'}
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelBill}
                      className="coui-btn-secondary min-h-10 px-3 text-xs font-semibold"
                      style={{ color: 'var(--coui-error)' }}
                    >
                      Batalkan
                    </button>
                  </div>
                )}
              </div>
              {BigInt(data.bill.roundingMinor) > 0n && (
                <p className="mt-1 text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                  Penyesuaian pembulatan Largest Remainder: {formatRupiah(data.bill.roundingMinor)}
                </p>
              )}

              {editing && (
                <form
                  onSubmit={handleSaveEdit}
                  className="mt-4 space-y-3 border-t pt-4"
                  style={{ borderColor: 'var(--coui-divider)' }}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="edit-title" className="block text-xs font-medium">
                        Judul
                      </label>
                      <input
                        id="edit-title"
                        type="text"
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-date" className="block text-xs font-medium">
                        Tanggal
                      </label>
                      <input
                        id="edit-date"
                        type="date"
                        required
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <label htmlFor="edit-category" className="block text-xs font-medium">
                        Kategori
                      </label>
                      <select
                        id="edit-category"
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
                      >
                        <option value="">Tanpa kategori</option>
                        {BILL_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {CATEGORY_LABEL[cat]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="edit-note" className="block text-xs font-medium">
                        Catatan
                      </label>
                      <input
                        id="edit-note"
                        type="text"
                        maxLength={300}
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="Catatan singkat"
                        className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label htmlFor="edit-discount" className="block text-xs font-medium">
                        Diskon (Rp)
                      </label>
                      <input
                        id="edit-discount"
                        type="text"
                        inputMode="numeric"
                        value={editDiscount}
                        onChange={(e) => setEditDiscount(parseRupiahInput(e.target.value))}
                        className="coui-input mt-1 min-h-11 w-full px-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-service" className="block text-xs font-medium">
                        Service (%)
                      </label>
                      <input
                        id="edit-service"
                        type="number"
                        step="0.5"
                        min={0}
                        max={100}
                        value={editServicePct}
                        onChange={(e) => setEditServicePct(e.target.value)}
                        className="coui-input mt-1 min-h-11 w-full px-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-tax" className="block text-xs font-medium">
                        Pajak (%)
                      </label>
                      <input
                        id="edit-tax"
                        type="number"
                        step="0.5"
                        min={0}
                        max={100}
                        value={editTaxPct}
                        onChange={(e) => setEditTaxPct(e.target.value)}
                        className="coui-input mt-1 min-h-11 w-full px-2 text-sm"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={editTaxIncludesService}
                      onChange={(e) => setEditTaxIncludesService(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Pajak dihitung setelah service charge
                  </label>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="coui-btn-primary min-h-11 px-4 text-xs font-semibold disabled:opacity-50"
                  >
                    {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </button>
                </form>
              )}
            </section>

            <ReceiptZoomViewer url={data.bill.receiptUrl} expired={data.bill.receiptExpired} />

            {data.permissions.isOwnerOrCreator && data.bill.status !== 'cancelled' && (() => {
              const memberNameMap = new Map(data.members.map((m) => [m.id, m.displayName]));
              const payerName = memberNameMap.get(data.bill.payerMemberId);
              const summaryInput = {
                title: data.bill.title,
                billDate: data.bill.billDate,
                category: data.bill.category,
                grandTotalMinor: data.bill.grandTotalMinor,
                status: data.bill.status,
                payerName,
                shareUrl,
                shares: data.shares.map((s) => ({
                  displayName: memberNameMap.get(s.groupMemberId) ?? 'Peserta',
                  amountMinor: s.amountMinor,
                  settlementStatus: s.settlementStatus,
                  isSelfPaid: s.isSelfPaid,
                })),
                paymentMethods: data.payerPaymentMethods,
              };
              const fullSummaryText = buildBillSummaryText(summaryInput, 'summary');
              const unpaidReminderText = buildBillSummaryText(summaryInput, 'unpaid');
              const hasUnpaid = data.shares.some(
                (s) => !s.isSelfPaid && s.settlementStatus === 'unpaid',
              );

              return (
                <section className="coui-card space-y-3 p-4">
                  <h2 className="text-sm font-semibold">Bagikan & Rekap WhatsApp</h2>
                  {data.bill.category && (
                    <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                      Kategori: <strong>{CATEGORY_LABEL[data.bill.category] ?? data.bill.category}</strong>
                      {data.bill.note ? ` · ${data.bill.note}` : ''}
                    </p>
                  )}
                  {!data.bill.category && data.bill.note && (
                    <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                      Catatan: {data.bill.note}
                    </p>
                  )}
                  {shareUrl ? (
                    <div className="coui-alert-info space-y-2 p-3">
                      <p className="break-all text-xs font-medium">{shareUrl}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(shareUrl);
                            setFeedback('Tautan disalin ke clipboard.');
                          }}
                          className="coui-btn-primary min-h-11 px-3 text-xs font-semibold"
                        >
                          Salin Tautan
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                      Token tautan publik hanya muncul saat dibuat/diperbarui. Kamu tetap bisa
                      menyalin atau mengirim rekap nominal di bawah.
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(fullSummaryText);
                        setFeedback('Rekap WhatsApp disalin.');
                      }}
                      className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                    >
                      Salin Rekap WA
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(fullSummaryText)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="coui-btn-primary inline-flex min-h-11 items-center px-3 text-xs font-semibold"
                    >
                      Kirim Rekap WA
                    </a>
                    {hasUnpaid && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(unpaidReminderText);
                            setFeedback('Rekap belum bayar disalin.');
                          }}
                          className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                        >
                          Salin Daftar Belum Bayar
                        </button>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(unpaidReminderText)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="coui-btn-secondary inline-flex min-h-11 items-center px-3 text-xs font-semibold"
                        >
                          Kirim Daftar Belum Bayar
                        </a>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleShareAction('rotate')}
                      className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                    >
                      Buat / Ganti Tautan
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShareAction('revoke')}
                      className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                      style={{ color: 'var(--coui-error)' }}
                    >
                      Cabut Tautan
                    </button>
                  </div>
                </section>
              );
            })()}

            {data.bill.status === 'claiming' && data.permissions.isOwnerOrCreator && (
              <section className="coui-alert-warning space-y-3 p-4">
                <h2 className="text-sm font-semibold">Fase Klaim Item Aktif</h2>
                {data.estimate && data.estimate.unclaimedItems.length > 0 ? (
                  <p className="text-xs">
                    Item belum diklaim: <strong>{data.estimate.unclaimedItems.length} item</strong> (
                    {formatRupiah(data.estimate.unclaimedTotalMinor)}).
                  </p>
                ) : (
                  <p className="text-xs">Semua item sudah diklaim. Siap dikunci.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleLock()}
                    className="coui-btn-primary min-h-11 px-4 text-sm font-semibold"
                  >
                    Kunci & Finalisasi Tagihan
                  </button>
                  {(unclaimedAlert || (data.estimate?.unclaimedItems.length ?? 0) > 0) && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleLock('split_even')}
                        className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                      >
                        Bagi Rata Sisa & Kunci
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLock('assign_payer')}
                        className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                      >
                        Bebankan Sisa ke Pembayar
                      </button>
                    </>
                  )}
                </div>
              </section>
            )}

            {data.shares.length > 0 && (
              <section className="coui-card space-y-3 p-4">
                <h2 className="text-sm font-semibold">Status Pembayaran Peserta</h2>
                <ul className="space-y-3">
                  {data.shares.map((s) => (
                    <li key={s.id} className="coui-card-muted p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold">
                            {memberName(s.groupMemberId)}
                            {s.isSelfPaid ? ' (Pembayar)' : ''}
                          </p>
                          <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                            {STATUS_LABEL[s.settlementStatus] ?? s.settlementStatus}
                          </p>
                        </div>
                        <p className="font-bold">{formatRupiah(s.amountMinor)}</p>
                      </div>
                      {s.rejectionReason && (
                        <p className="mt-1 text-xs" style={{ color: 'var(--coui-error)' }}>
                          Alasan tolak: {s.rejectionReason}
                        </p>
                      )}
                      {s.proofUrl && (
                        <a
                          href={s.proofUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-block text-xs font-semibold underline"
                          style={{ color: 'var(--coui-primary-text)' }}
                        >
                          Lihat Bukti Transfer
                        </a>
                      )}
                      {s.proofExpired && (
                        <p className="mt-1 text-xs" style={{ color: 'var(--coui-label-tertiary)' }}>
                          Bukti transfer sudah dibersihkan otomatis (retensi 30 hari).
                        </p>
                      )}
                      {(data.permissions.isOwnerOrCreator || data.permissions.isPayer) &&
                        !s.isSelfPaid && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {s.settlementStatus !== 'paid' && (
                              <button
                                type="button"
                                onClick={() => handleShareSettlement(s.id, 'verify')}
                                className="min-h-11 rounded-[20px] px-3 text-xs font-semibold text-white"
                                style={{ backgroundColor: '#007a0e' }}
                              >
                                Konfirmasi Lunas
                              </button>
                            )}
                            {s.settlementStatus === 'pending_verification' && (
                              <button
                                type="button"
                                onClick={() => handleShareSettlement(s.id, 'reject')}
                                className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                                style={{ color: 'var(--coui-error)' }}
                              >
                                Tolak
                              </button>
                            )}
                            {s.settlementStatus === 'paid' && (
                              <button
                                type="button"
                                onClick={() => handleShareSettlement(s.id, 'revert')}
                                className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                              >
                                Batalkan Lunas
                              </button>
                            )}
                          </div>
                        )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="coui-card p-4">
              <h2 className="text-sm font-semibold">Riwayat Perubahan</h2>
              <ul className="mt-2 space-y-1.5 text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                {data.auditLogs.map((log) => (
                  <li key={log.id}>
                    <strong style={{ color: 'var(--coui-label-primary)' }}>{log.actorLabel}</strong>{' '}
                    · {log.action} ·{' '}
                    {new Intl.DateTimeFormat('id-ID', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    }).format(new Date(log.createdAt))}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
      <AppBottomNav groupId={data?.bill.groupId} />
    </div>
  );
}

export default function BillDetailPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-2xl p-6 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
          Memuat bill...
        </main>
      }
    >
      <BillDetailContent />
    </Suspense>
  );
}
