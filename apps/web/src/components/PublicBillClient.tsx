'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch, createIdempotencyKey, uploadBlobToSignedUrl } from '@/lib/api';
import { formatBillDate, formatRupiah, STATUS_LABEL } from '@/lib/format';
import { compressReceiptImage } from '@/lib/image-compress';
import type { PublicBillResponse } from '@/lib/types';
import { IosHints } from '@/components/IosHints';
import { ReceiptZoomViewer } from '@/components/ReceiptZoomViewer';

interface PublicBillClientProps {
  token: string;
}

export function PublicBillClient({ token }: PublicBillClientProps) {
  const [data, setData] = useState<PublicBillResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [newGuestName, setNewGuestName] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [submittingPay, setSubmittingPay] = useState(false);
  const [proofFile, setProofFile] = useState<File | null>(null);

  const loadBill = useCallback(async () => {
    setError('');
    try {
      const res = await apiFetch<PublicBillResponse>(`/public/bills/${encodeURIComponent(token)}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tautan tagihan tidak valid.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadBill();
  }, [loadBill]);

  async function handleGuestJoin(e: FormEvent) {
    e.preventDefault();
    if (!newGuestName.trim()) return;
    setAddingGuest(true);
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch<{ member: { id: string; displayName: string } }>(
        `/public/bills/${encodeURIComponent(token)}/guest-join`,
        {
          method: 'POST',
          body: { displayName: newGuestName.trim() },
        },
      );
      setNewGuestName('');
      setSelectedMemberId(res.member.id);
      setFeedback(`Namamu "${res.member.displayName}" ditambahkan. Sekarang pilih item pesananmu.`);
      await loadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan nama.');
    } finally {
      setAddingGuest(false);
    }
  }

  async function handleClaimItem(itemId: string, sharesCount: number) {
    if (!selectedMemberId) {
      setError('Pilih atau tambahkan namamu terlebih dahulu sebelum mengklaim item.');
      return;
    }
    setBusyItemId(itemId);
    setError('');
    try {
      await apiFetch(`/public/bills/${encodeURIComponent(token)}/items/${itemId}/claim`, {
        method: 'PUT',
        body: { groupMemberId: selectedMemberId, sharesCount },
      });
      await loadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui klaim item.');
      await loadBill();
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleClaimPayment(shareId: string, displayName: string) {
    setSubmittingPay(true);
    setError('');
    setFeedback('');
    try {
      let proofStoragePath: string | undefined;
      if (proofFile) {
        const compressed = await compressReceiptImage(proofFile);
        const signed = await apiFetch<{ storagePath: string; signedUrl: string }>(
          `/public/bills/${encodeURIComponent(token)}/proof-upload-url`,
          {
            method: 'POST',
            body: { mimeType: compressed.mimeType, sizeBytes: compressed.sizeBytes },
          },
        );
        await uploadBlobToSignedUrl(signed.signedUrl, compressed.blob, compressed.mimeType);
        proofStoragePath = signed.storagePath;
      }

      await apiFetch(`/public/bills/${encodeURIComponent(token)}/shares/${shareId}/claim-payment`, {
        method: 'POST',
        idempotencyKey: createIdempotencyKey(),
        body: {
          proofStoragePath,
          claimedByLabel: displayName,
        },
      });
      setProofFile(null);
      setFeedback('Status berhasil diubah menjadi Menunggu Konfirmasi pembayar.');
      await loadBill();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim konfirmasi bayar.');
    } finally {
      setSubmittingPay(false);
    }
  }

  const memberName = (id: string) =>
    data?.members.find((m) => m.id === id)?.displayName ?? 'Peserta';
  const myShare = data?.shares.find((s) => s.groupMemberId === selectedMemberId);
  const myEstimate = data?.estimate?.shares.find((s) => s.groupMemberId === selectedMemberId);

  if (loading) {
    return (
      <main
        className="mx-auto max-w-lg px-4 py-10 text-sm"
        style={{ color: 'var(--coui-label-secondary)' }}
      >
        Memuat rincian tagihan...
      </main>
    );
  }

  if (!data) {
    return (
      <main className="mx-auto max-w-lg px-4 py-10">
        <div role="alert" className="coui-alert-error p-6 text-sm">
          {error || 'Tautan tagihan tidak ditemukan atau sudah dicabut.'}
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-dvh max-w-lg space-y-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <span className="text-sm font-bold" style={{ color: 'var(--coui-primary-text)' }}>
          Bagi.in
        </span>
        <span className="coui-badge px-3 py-1 text-xs font-semibold">
          {STATUS_LABEL[data.bill.status] ?? data.bill.status}
        </span>
      </div>

      <IosHints />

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

      <section className="coui-card p-4">
        <h1 className="text-2xl font-bold tracking-tight">{data.bill.title}</h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
          {formatBillDate(data.bill.billDate)} · Total{' '}
          <strong style={{ color: 'var(--coui-label-primary)' }}>
            {formatRupiah(data.bill.grandTotalMinor)}
          </strong>
        </p>
        {data.bill.status === 'claiming' && (
          <p className="coui-alert-warning mt-2 p-2.5 text-xs">
            Angka saat ini masih <strong>estimasi sementara</strong>. Info rekening baru muncul
            setelah pembuat tagihan mengunci klaim.
          </p>
        )}
      </section>

      <ReceiptZoomViewer url={data.bill.receiptUrl} expired={data.bill.receiptExpired} />

      <section className="coui-card space-y-3 p-4">
        <label htmlFor="guest-member-select" className="block text-sm font-semibold">
          Siapa namamu?
        </label>
        <select
          id="guest-member-select"
          value={selectedMemberId}
          onChange={(e) => setSelectedMemberId(e.target.value)}
          className="coui-input min-h-11 w-full px-3 text-base"
        >
          <option value="">Pilih namamu...</option>
          {data.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </select>

        {data.bill.status === 'claiming' && data.bill.allowGuestJoin && (
          <form
            onSubmit={handleGuestJoin}
            className="space-y-2 border-t pt-3"
            style={{ borderColor: 'var(--coui-divider)' }}
          >
            <label
              htmlFor="add-guest-name"
              className="block text-xs font-medium"
              style={{ color: 'var(--coui-label-secondary)' }}
            >
              Namamu belum ada di daftar? Tambahkan di sini:
            </label>
            <div className="flex gap-2">
              <input
                id="add-guest-name"
                type="text"
                minLength={2}
                maxLength={40}
                value={newGuestName}
                onChange={(e) => setNewGuestName(e.target.value)}
                placeholder="Tulis nama panggilanmu"
                className="coui-input min-h-11 flex-1 px-3 text-base"
              />
              <button
                type="submit"
                disabled={addingGuest}
                className="coui-btn-primary min-h-11 px-4 text-xs font-semibold disabled:opacity-50"
              >
                {addingGuest ? '...' : '+ Tambah'}
              </button>
            </div>
          </form>
        )}
      </section>

      {data.bill.status === 'claiming' && data.items.length > 0 && (
        <section className="coui-card space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Pilih Item Pesananmu</h2>
            {data.estimate && (
              <span className="text-xs font-semibold" style={{ color: 'var(--coui-warning)' }}>
                {data.estimate.unclaimedItems.length} item belum diklaim
              </span>
            )}
          </div>
          <ul className="space-y-3">
            {data.items.map((item) => {
              const myClaim = item.assignments.find((a) => a.groupMemberId === selectedMemberId);
              const myCount = myClaim?.sharesCount ?? 0;
              const claimedUnits = item.assignments.reduce((acc, a) => acc + a.sharesCount, 0);
              const remainingUnits = Math.max(0, item.quantity - claimedUnits);

              return (
                <li key={item.id} className="coui-card-muted p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">
                        {item.quantity}x {item.name}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                        {item.claimMode === 'per_unit'
                          ? `Per unit · tersisa ${remainingUnits}`
                          : 'Patungan (dibagi ke semua pengklaim)'}
                      </p>
                      {item.assignments.length > 0 && (
                        <p
                          className="mt-1 text-xs font-medium"
                          style={{ color: 'var(--coui-primary-text)' }}
                        >
                          Diklaim:{' '}
                          {item.assignments
                            .map((a) =>
                              item.claimMode === 'per_unit'
                                ? `${memberName(a.groupMemberId)} (${a.sharesCount})`
                                : memberName(a.groupMemberId),
                            )
                            .join(', ')}
                        </p>
                      )}
                    </div>
                    <p className="text-sm font-bold">{formatRupiah(item.totalPriceMinor)}</p>
                  </div>

                  {data.bill.allowGuestClaimItems && (
                    <div className="mt-3 flex items-center gap-2">
                      {item.claimMode === 'shared' ? (
                        <button
                          type="button"
                          disabled={busyItemId === item.id || !selectedMemberId}
                          onClick={() => handleClaimItem(item.id, myCount > 0 ? 0 : 1)}
                          className={
                            myCount > 0
                              ? 'coui-btn-secondary min-h-11 px-4 text-xs font-semibold disabled:opacity-40'
                              : 'coui-btn-primary min-h-11 px-4 text-xs font-semibold disabled:opacity-40'
                          }
                          style={myCount > 0 ? { color: 'var(--coui-primary-text)' } : undefined}
                        >
                          {myCount > 0 ? 'Batal Klaim' : 'Klaim Item Ini'}
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-label={`Kurangi klaim ${item.name}`}
                            disabled={busyItemId === item.id || !selectedMemberId || myCount <= 0}
                            onClick={() => handleClaimItem(item.id, myCount - 1)}
                            className="coui-btn-secondary min-h-11 min-w-11 text-base font-bold disabled:opacity-40"
                          >
                            -
                          </button>
                          <span className="min-w-8 text-center text-sm font-semibold">{myCount}</span>
                          <button
                            type="button"
                            aria-label={`Tambah klaim ${item.name}`}
                            disabled={
                              busyItemId === item.id || !selectedMemberId || remainingUnits <= 0
                            }
                            onClick={() => handleClaimItem(item.id, myCount + 1)}
                            className="coui-btn-primary min-h-11 min-w-11 text-base font-bold disabled:opacity-40"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {data.bill.status === 'claiming' && myEstimate && (
        <section className="coui-alert-info p-4">
          <p className="text-xs font-medium">Estimasi sementara {memberName(selectedMemberId)}</p>
          <p className="mt-1 text-2xl font-bold">{formatRupiah(myEstimate.amountMinor)}</p>
        </section>
      )}

      {data.bill.status === 'published' && myShare && (
        <section className="coui-card space-y-4 p-4">
          <div>
            <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
              Tagihan final {memberName(selectedMemberId)}
            </p>
            <p className="mt-1 text-3xl font-bold">{formatRupiah(myShare.amountMinor)}</p>
            <p
              className="mt-1 text-xs font-semibold"
              style={{ color: 'var(--coui-primary-text)' }}
            >
              Status: {STATUS_LABEL[myShare.settlementStatus] ?? myShare.settlementStatus}
            </p>
            {myShare.rejectionReason && (
              <p className="mt-1 text-xs" style={{ color: 'var(--coui-error)' }}>
                Alasan tolak: {myShare.rejectionReason}
              </p>
            )}
          </div>

          {data.payerPaymentMethods.length > 0 && !myShare.isSelfPaid && (
            <div
              className="space-y-2 border-t pt-3"
              style={{ borderColor: 'var(--coui-divider)' }}
            >
              <h2 className="text-sm font-semibold">Transfer ke Pembayar</h2>
              {data.payerPaymentMethods.map((m) => (
                <div key={m.id} className="coui-card-muted p-3 text-sm">
                  <p className="font-semibold">
                    {m.providerName} · a.n. {m.accountHolder}
                  </p>
                  {m.accountNumber && (
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="font-mono text-sm">{m.accountNumber}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(m.accountNumber ?? '');
                          setFeedback('Nomor rekening disalin.');
                        }}
                        className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                      >
                        Salin
                      </button>
                    </div>
                  )}
                  {m.qrisUrl && (
                    <img
                      src={m.qrisUrl}
                      alt={`QRIS ${m.providerName}`}
                      width={320}
                      height={320}
                      className="mt-2 h-auto w-56 rounded-2xl border"
                      style={{ borderColor: 'var(--coui-divider)' }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}

          {data.bill.allowGuestClaimPayment &&
            !myShare.isSelfPaid &&
            myShare.settlementStatus !== 'paid' && (
              <div
                className="space-y-3 border-t pt-3"
                style={{ borderColor: 'var(--coui-divider)' }}
              >
                <div>
                  <label
                    htmlFor="proof-upload"
                    className="block text-xs font-medium"
                    style={{ color: 'var(--coui-label-secondary)' }}
                  >
                    Foto Bukti Transfer (opsional)
                  </label>
                  <input
                    id="proof-upload"
                    type="file"
                    accept="image/*"
                    onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={submittingPay}
                  onClick={() => handleClaimPayment(myShare.id, memberName(selectedMemberId))}
                  className="coui-btn-primary min-h-12 w-full px-4 text-sm font-semibold disabled:opacity-50"
                >
                  {submittingPay ? 'Mengirim...' : 'Tandai Sudah Bayar'}
                </button>
              </div>
            )}
        </section>
      )}
    </main>
  );
}
