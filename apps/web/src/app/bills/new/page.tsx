'use client';

import { FormEvent, Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiFetch, createIdempotencyKey, uploadBlobToSignedUrl } from '@/lib/api';
import { BILL_CATEGORIES, CATEGORY_LABEL, formatRupiah, parseRupiahInput } from '@/lib/format';
import { compressReceiptImage } from '@/lib/image-compress';
import { parseIndonesianReceipt } from '@/lib/receipt-parser';
import { getAccessToken } from '@/lib/supabase';
import type { MemberItem } from '@/lib/types';
import { AppBottomNav } from '@/components/AppBottomNav';
import { ReceiptZoomViewer } from '@/components/ReceiptZoomViewer';

type SplitMode = 'itemized' | 'equal' | 'exact' | 'percentage';

interface GroupOption {
  id: string;
  name: string;
}

interface DraftItemRow {
  localId: string;
  name: string;
  quantity: number;
  unitPrice: string;
  claimMode: 'shared' | 'per_unit';
}

function NewBillContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectedGroupId = searchParams.get('groupId') ?? '';

  const [token, setToken] = useState<string | null>(null);
  const [groups, setGroups] = useState<GroupOption[]>([]);
  const [groupId, setGroupId] = useState(preselectedGroupId);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [payerMemberId, setPayerMemberId] = useState('');

  const [title, setTitle] = useState('');
  const [billDate, setBillDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [splitMode, setSplitMode] = useState<SplitMode>('itemized');
  const [allowSelfClaim, setAllowSelfClaim] = useState(true);
  const [allowGuestJoin, setAllowGuestJoin] = useState(true);

  const [subtotalInput, setSubtotalInput] = useState('');
  const [discountInput, setDiscountInput] = useState('0');
  const [servicePercent, setServicePercent] = useState('0');
  const [taxPercent, setTaxPercent] = useState('0');
  const [taxIncludesService, setTaxIncludesService] = useState(true);

  const [exactInputs, setExactInputs] = useState<Record<string, string>>({});
  const [percentInputs, setPercentInputs] = useState<Record<string, string>>({});

  const [items, setItems] = useState<DraftItemRow[]>([
    { localId: 'row-1', name: '', quantity: 1, unitPrice: '', claimMode: 'shared' },
  ]);

  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [receiptStoragePath, setReceiptStoragePath] = useState<string | undefined>();
  const [receiptBlob, setReceiptBlob] = useState<Blob | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [scanningReceipt, setScanningReceipt] = useState(false);
  const [scanStatus, setScanStatus] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        router.replace('/login');
        return;
      }
      setToken(accessToken);
      const data = await apiFetch<{ groups: GroupOption[] }>('/groups', { token: accessToken });
      setGroups(data.groups);
      if (!preselectedGroupId && data.groups.length > 0) {
        setGroupId(data.groups[0].id);
      }
    })().catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat grup.'));
  }, [preselectedGroupId, router]);

  useEffect(() => {
    if (!token || !groupId) return;
    apiFetch<{ members: MemberItem[] }>(`/groups/${groupId}`, { token })
      .then((res) => {
        setMembers(res.members);
        setSelectedParticipants(res.members.map((m) => m.id));
        if (res.members.length > 0) setPayerMemberId(res.members[0].id);
        setExactInputs({});
        setPercentInputs({});
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat anggota grup.'));
  }, [token, groupId]);

  useEffect(() => {
    return () => {
      if (receiptPreviewUrl) URL.revokeObjectURL(receiptPreviewUrl);
    };
  }, [receiptPreviewUrl]);

  async function handleReceiptChange(file: File | null) {
    if (!file || !token) return;
    setUploadingReceipt(true);
    setError('');
    try {
      const compressed = await compressReceiptImage(file);
      setReceiptBlob(compressed.blob);
      setScanStatus('');
      const preview = URL.createObjectURL(compressed.blob);
      setReceiptPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return preview;
      });
      const signed = await apiFetch<{ storagePath: string; signedUrl: string }>(
        '/storage/signed-upload-url',
        {
          method: 'POST',
          token,
          body: {
            bucket: 'receipts',
            mimeType: compressed.mimeType,
            sizeBytes: compressed.sizeBytes,
          },
        },
      );
      await uploadBlobToSignedUrl(signed.signedUrl, compressed.blob, compressed.mimeType);
      setReceiptStoragePath(signed.storagePath);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal mengunggah foto struk. Anda tetap dapat menyimpan bill.',
      );
    } finally {
      setUploadingReceipt(false);
    }
  }

  async function handleScanReceipt() {
    if (!receiptBlob) return;
    setScanningReceipt(true);
    setScanStatus('Menyiapkan pemindai...');
    setError('');
    try {
      // Lazy-load Tesseract.js only when user triggers OCR so initial page load stays light.
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng', 1, {
        logger: (m) => {
          if (m.status === 'recognizing text') {
            setScanStatus(`Memindai struk ${Math.round((m.progress ?? 0) * 100)}%...`);
          }
        },
      });
      let text = '';
      try {
        const result = await worker.recognize(receiptBlob);
        text = result.data.text ?? '';
      } finally {
        await worker.terminate();
      }

      const parsed = parseIndonesianReceipt(text);
      if (parsed.items.length === 0 && !parsed.discountMinor && !parsed.servicePercent && !parsed.taxPercent) {
        setScanStatus('Teks belum terbaca jelas. Coba foto lebih dekat/terang atau isi manual.');
        return;
      }

      if (parsed.items.length > 0) {
        setSplitMode('itemized');
        setItems(
          parsed.items.map((item, idx) => ({
            localId: `ocr-${Date.now()}-${idx}`,
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPriceMinor,
            claimMode: 'shared',
          })),
        );
      }
      if (parsed.discountMinor) setDiscountInput(parsed.discountMinor);
      if (parsed.servicePercent) setServicePercent(parsed.servicePercent);
      if (parsed.taxPercent) setTaxPercent(parsed.taxPercent);
      setScanStatus(
        `${parsed.items.length} item terbaca. Periksa kembali angka sebelum menyimpan.`,
      );
    } catch (err) {
      setScanStatus('');
      setError(err instanceof Error ? err.message : 'Gagal memindai teks struk.');
    } finally {
      setScanningReceipt(false);
    }
  }

  function toggleParticipant(id: string) {
    setSelectedParticipants((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  const previewSubtotal = useMemo(() => {
    if (splitMode !== 'itemized') {
      return BigInt(parseRupiahInput(subtotalInput));
    }
    return items.reduce((acc, row) => {
      const qty = BigInt(Math.max(1, row.quantity || 1));
      const unit = BigInt(parseRupiahInput(row.unitPrice));
      return acc + qty * unit;
    }, 0n);
  }, [items, splitMode, subtotalInput]);

  const serviceBps = Math.round((Number(servicePercent) || 0) * 100);
  const taxBps = Math.round((Number(taxPercent) || 0) * 100);
  const discountMinor = BigInt(parseRupiahInput(discountInput));
  const baseForCharges = previewSubtotal > discountMinor ? previewSubtotal - discountMinor : 0n;
  const serviceMinor = (baseForCharges * BigInt(serviceBps) + 5_000n) / 10_000n;
  const taxBase = taxIncludesService ? baseForCharges + serviceMinor : baseForCharges;
  const taxMinor = (taxBase * BigInt(taxBps) + 5_000n) / 10_000n;
  const estimatedGrandTotal = baseForCharges + serviceMinor + taxMinor;

  const exactSum = useMemo(() => {
    return selectedParticipants.reduce(
      (acc, id) => acc + BigInt(parseRupiahInput(exactInputs[id] ?? '0')),
      0n,
    );
  }, [exactInputs, selectedParticipants]);

  const percentBpsSum = useMemo(() => {
    return selectedParticipants.reduce(
      (acc, id) => acc + Math.round((Number(percentInputs[id]) || 0) * 100),
      0,
    );
  }, [percentInputs, selectedParticipants]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token || !groupId || !payerMemberId) {
      setError('Pilih grup dan pembayar terlebih dahulu.');
      return;
    }
    if (selectedParticipants.length === 0) {
      setError('Pilih minimal satu peserta.');
      return;
    }
    if (splitMode === 'exact' && exactSum !== estimatedGrandTotal) {
      setError(
        `Total nominal pasti (${formatRupiah(exactSum)}) harus sama dengan total akhir (${formatRupiah(estimatedGrandTotal)}).`,
      );
      return;
    }
    if (splitMode === 'percentage' && percentBpsSum !== 10_000) {
      setError(
        `Total persentase (${(percentBpsSum / 100).toFixed(2)}%) harus tepat 100%.`,
      );
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const preparedItems =
        splitMode === 'itemized'
          ? items
              .filter((r) => r.name.trim().length > 0)
              .map((r) => {
                const qty = Math.max(1, Number(r.quantity) || 1);
                const unit = BigInt(parseRupiahInput(r.unitPrice));
                return {
                  name: r.name.trim(),
                  quantity: qty,
                  unitPriceMinor: unit.toString(10),
                  totalPriceMinor: (unit * BigInt(qty)).toString(10),
                  claimMode: r.claimMode,
                };
              })
          : undefined;

      if (splitMode === 'itemized' && (!preparedItems || preparedItems.length === 0)) {
        throw new Error('Tambahkan minimal satu item pesanan.');
      }

      const exactShares =
        splitMode === 'exact'
          ? selectedParticipants.map((id) => ({
              groupMemberId: id,
              amountMinor: parseRupiahInput(exactInputs[id] ?? '0'),
            }))
          : undefined;

      const percentageShares =
        splitMode === 'percentage'
          ? selectedParticipants.map((id) => ({
              groupMemberId: id,
              bps: Math.round((Number(percentInputs[id]) || 0) * 100),
            }))
          : undefined;

      const res = await apiFetch<{ bill: { id: string }; shareToken: string | null }>('/bills', {
        method: 'POST',
        token,
        idempotencyKey: createIdempotencyKey(),
        body: {
          groupId,
          payerMemberId,
          title: title.trim(),
          billDate,
          category: category || undefined,
          note: note.trim() || undefined,
          splitMode,
          participantMemberIds: selectedParticipants,
          allowSelfClaim: splitMode === 'itemized' ? allowSelfClaim : false,
          allowGuestJoin,
          publishImmediately: splitMode !== 'itemized' || !allowSelfClaim,
          subtotalMinor: splitMode !== 'itemized' ? parseRupiahInput(subtotalInput) : undefined,
          discountMinor: parseRupiahInput(discountInput),
          serviceBps,
          taxBps,
          taxIncludesService,
          discountBeforeTax: true,
          receiptStoragePath,
          items: preparedItems,
          exactShares,
          percentageShares,
        },
      });

      const query = res.shareToken ? `?newToken=${encodeURIComponent(res.shareToken)}` : '';
      router.push(`/bills/${res.bill.id}${query}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan bill.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="coui-has-bottom-nav mx-auto min-h-dvh max-w-4xl px-4 py-6">
      <header className="mb-5 flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center text-sm font-semibold"
          style={{ color: 'var(--coui-primary-text)' }}
        >
          Kembali
        </Link>
        <h1 className="text-base font-bold">Buat Bill Baru</h1>
      </header>

      {error && (
        <div role="alert" className="coui-alert-error mb-4 p-3 text-sm">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="coui-card p-4">
            <label htmlFor="receipt-upload" className="block text-sm font-semibold">
              Foto Struk (opsional, untuk acuan input manual)
            </label>
            <p className="mt-1 text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
              Di iPhone atau Android Anda dapat langsung membuka kamera. Foto dikompresi otomatis
              dan dihapus 30 hari setelah tagihan lunas.
            </p>
            <input
              id="receipt-upload"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleReceiptChange(e.target.files?.[0] ?? null)}
              className="mt-3 block w-full text-sm"
            />
            {uploadingReceipt && (
              <p className="mt-2 text-xs" style={{ color: 'var(--coui-primary-text)' }}>
                Mengompresi & mengunggah...
              </p>
            )}
            {receiptStoragePath && !uploadingReceipt && (
              <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--coui-success)' }}>
                Foto struk terunggah.
              </p>
            )}
            {receiptBlob && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleScanReceipt()}
                  disabled={scanningReceipt || uploadingReceipt}
                  className="coui-btn-secondary min-h-11 px-4 text-xs font-semibold disabled:opacity-50"
                >
                  {scanningReceipt ? 'Memindai...' : 'Scan Struk (Otomatis)'}
                </button>
                {scanStatus && (
                  <p className="text-xs" style={{ color: 'var(--coui-label-secondary)' }}>
                    {scanStatus}
                  </p>
                )}
              </div>
            )}
          </div>

          <ReceiptZoomViewer url={receiptPreviewUrl} label="Pratinjau Foto Struk" />
        </div>

        <form onSubmit={handleSubmit} className="coui-card space-y-4 p-4">
          <div>
            <label htmlFor="bill-group" className="block text-sm font-medium">
              Grup
            </label>
            <select
              id="bill-group"
              required
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="bill-title" className="block text-sm font-medium">
                Judul Tagihan
              </label>
              <input
                id="bill-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Makan Malam Ramen"
                className="coui-input mt-1 min-h-11 w-full px-3 text-base"
              />
            </div>
            <div>
              <label htmlFor="bill-date" className="block text-sm font-medium">
                Tanggal
              </label>
              <input
                id="bill-date"
                type="date"
                required
                value={billDate}
                onChange={(e) => setBillDate(e.target.value)}
                className="coui-input mt-1 min-h-11 w-full px-3 text-base"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="bill-category" className="block text-sm font-medium">
                Kategori (opsional)
              </label>
              <select
                id="bill-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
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
              <label htmlFor="bill-note" className="block text-sm font-medium">
                Catatan (opsional)
              </label>
              <input
                id="bill-note"
                type="text"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Mis. patungan ultah Sari"
                className="coui-input mt-1 min-h-11 w-full px-3 text-base"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="bill-payer" className="block text-sm font-medium">
                Dibayari Oleh (Payer)
              </label>
              <select
                id="bill-payer"
                required
                value={payerMemberId}
                onChange={(e) => setPayerMemberId(e.target.value)}
                className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bill-mode" className="block text-sm font-medium">
                Mode Pembagian
              </label>
              <select
                id="bill-mode"
                value={splitMode}
                onChange={(e) => setSplitMode(e.target.value as SplitMode)}
                className="coui-input mt-1 min-h-11 w-full px-3 text-sm"
              >
                <option value="itemized">Per Item (teman bisa klaim)</option>
                <option value="equal">Bagi Rata</option>
                <option value="exact">Nominal Pasti (Exact)</option>
                <option value="percentage">Persentase (%)</option>
              </select>
            </div>
          </div>

          {splitMode !== 'itemized' && members.length > 0 && (
            <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--coui-divider)' }}>
              <p className="text-xs font-semibold">Peserta yang Ikut</p>
              <div className="flex flex-wrap gap-2">
                {members.map((m) => {
                  const active = selectedParticipants.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleParticipant(m.id)}
                      className={
                        active
                          ? 'coui-btn-primary min-h-10 px-3 text-xs font-semibold'
                          : 'coui-btn-secondary min-h-10 px-3 text-xs font-medium'
                      }
                    >
                      {m.displayName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {splitMode === 'itemized' ? (
            <div className="space-y-3 border-t pt-3" style={{ borderColor: 'var(--coui-divider)' }}>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Daftar Item Struk</h2>
                <button
                  type="button"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        localId: `row-${Date.now()}-${prev.length}`,
                        name: '',
                        quantity: 1,
                        unitPrice: '',
                        claimMode: 'shared',
                      },
                    ])
                  }
                  className="coui-btn-secondary min-h-11 px-3 text-xs font-semibold"
                  style={{ color: 'var(--coui-primary-text)' }}
                >
                  + Tambah Item
                </button>
              </div>
              {items.map((row, idx) => (
                <div key={row.localId} className="coui-card-muted space-y-2 p-3">
                  <div className="flex items-center gap-2">
                    <label htmlFor={`item-name-${idx}`} className="sr-only">
                      Nama item {idx + 1}
                    </label>
                    <input
                      id={`item-name-${idx}`}
                      type="text"
                      placeholder="Nama menu / barang"
                      value={row.name}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((r) =>
                            r.localId === row.localId ? { ...r, name: e.target.value } : r,
                          ),
                        )
                      }
                      className="coui-input min-h-11 flex-1 px-3 text-sm"
                    />
                    {items.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Hapus item ${idx + 1}`}
                        onClick={() => setItems((prev) => prev.filter((r) => r.localId !== row.localId))}
                        className="coui-btn-secondary min-h-11 min-w-11 px-2 text-xs font-semibold"
                        style={{ color: 'var(--coui-error)' }}
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label
                        htmlFor={`item-qty-${idx}`}
                        className="block text-xs"
                        style={{ color: 'var(--coui-label-secondary)' }}
                      >
                        Qty
                      </label>
                      <input
                        id={`item-qty-${idx}`}
                        type="number"
                        min={1}
                        value={row.quantity}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((r) =>
                              r.localId === row.localId
                                ? { ...r, quantity: Math.max(1, Number(e.target.value) || 1) }
                                : r,
                            ),
                          )
                        }
                        className="coui-input min-h-11 w-full px-2 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`item-price-${idx}`}
                        className="block text-xs"
                        style={{ color: 'var(--coui-label-secondary)' }}
                      >
                        Harga Satuan
                      </label>
                      <input
                        id={`item-price-${idx}`}
                        type="text"
                        inputMode="numeric"
                        placeholder="0"
                        value={row.unitPrice}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((r) =>
                              r.localId === row.localId
                                ? { ...r, unitPrice: parseRupiahInput(e.target.value) }
                                : r,
                            ),
                          )
                        }
                        className="coui-input min-h-11 w-full px-2 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`item-claim-${idx}`}
                        className="block text-xs"
                        style={{ color: 'var(--coui-label-secondary)' }}
                      >
                        Jenis Klaim
                      </label>
                      <select
                        id={`item-claim-${idx}`}
                        value={row.claimMode}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((r) =>
                              r.localId === row.localId
                                ? { ...r, claimMode: e.target.value as 'shared' | 'per_unit' }
                                : r,
                            ),
                          )
                        }
                        className="coui-input min-h-11 w-full px-1 text-xs"
                      >
                        <option value="shared">Patungan</option>
                        <option value="per_unit">Per Unit</option>
                      </select>
                    </div>
                  </div>
                </div>
              ))}

              <label className="flex items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={allowSelfClaim}
                  onChange={(e) => setAllowSelfClaim(e.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  Buka untuk <strong>klaim mandiri</strong> lewat tautan WhatsApp sebelum tagihan
                  dikunci.
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={allowGuestJoin}
                  onChange={(e) => setAllowGuestJoin(e.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  Izinkan teman yang belum masuk daftar untuk <strong>menambahkan namanya sendiri</strong>.
                </span>
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label htmlFor="bill-subtotal" className="block text-sm font-medium">
                  Subtotal (Rp)
                </label>
                <input
                  id="bill-subtotal"
                  type="text"
                  inputMode="numeric"
                  required
                  value={subtotalInput}
                  onChange={(e) => setSubtotalInput(parseRupiahInput(e.target.value))}
                  placeholder="100000"
                  className="coui-input mt-1 min-h-11 w-full px-3 text-base"
                />
              </div>

              {splitMode === 'exact' && (
                <div className="coui-card-muted space-y-2 p-3">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>Nominal per Peserta (dari Total Akhir)</span>
                    <span
                      style={{
                        color:
                          exactSum === estimatedGrandTotal
                            ? 'var(--coui-success)'
                            : 'var(--coui-error)',
                      }}
                    >
                      Selisih: {formatRupiah(estimatedGrandTotal - exactSum)}
                    </span>
                  </div>
                  {selectedParticipants.map((id) => {
                    const name = members.find((m) => m.id === id)?.displayName ?? 'Peserta';
                    return (
                      <div key={id} className="flex items-center justify-between gap-2">
                        <label htmlFor={`exact-${id}`} className="text-sm">
                          {name}
                        </label>
                        <input
                          id={`exact-${id}`}
                          type="text"
                          inputMode="numeric"
                          placeholder="0"
                          value={exactInputs[id] ?? ''}
                          onChange={(e) =>
                            setExactInputs((prev) => ({
                              ...prev,
                              [id]: parseRupiahInput(e.target.value),
                            }))
                          }
                          className="coui-input min-h-10 w-36 px-2.5 text-right text-sm"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {splitMode === 'percentage' && (
                <div className="coui-card-muted space-y-2 p-3">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>Persentase per Peserta</span>
                    <span
                      style={{
                        color:
                          percentBpsSum === 10_000
                            ? 'var(--coui-success)'
                            : 'var(--coui-error)',
                      }}
                    >
                      Total: {(percentBpsSum / 100).toFixed(2)}%
                    </span>
                  </div>
                  {selectedParticipants.map((id) => {
                    const name = members.find((m) => m.id === id)?.displayName ?? 'Peserta';
                    return (
                      <div key={id} className="flex items-center justify-between gap-2">
                        <label htmlFor={`pct-${id}`} className="text-sm">
                          {name}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={`pct-${id}`}
                            type="number"
                            step="0.01"
                            min={0}
                            max={100}
                            placeholder="0"
                            value={percentInputs[id] ?? ''}
                            onChange={(e) =>
                              setPercentInputs((prev) => ({ ...prev, [id]: e.target.value }))
                            }
                            className="coui-input min-h-10 w-24 px-2.5 text-right text-sm"
                          />
                          <span className="text-xs">%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div
            className="grid grid-cols-3 gap-2 border-t pt-3"
            style={{ borderColor: 'var(--coui-divider)' }}
          >
            <div>
              <label
                htmlFor="bill-discount"
                className="block text-xs font-medium"
                style={{ color: 'var(--coui-label-secondary)' }}
              >
                Diskon (Rp)
              </label>
              <input
                id="bill-discount"
                type="text"
                inputMode="numeric"
                value={discountInput}
                onChange={(e) => setDiscountInput(parseRupiahInput(e.target.value))}
                className="coui-input mt-1 min-h-11 w-full px-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="bill-service"
                className="block text-xs font-medium"
                style={{ color: 'var(--coui-label-secondary)' }}
              >
                Service (%)
              </label>
              <input
                id="bill-service"
                type="number"
                step="0.5"
                min={0}
                max={100}
                value={servicePercent}
                onChange={(e) => setServicePercent(e.target.value)}
                className="coui-input mt-1 min-h-11 w-full px-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="bill-tax"
                className="block text-xs font-medium"
                style={{ color: 'var(--coui-label-secondary)' }}
              >
                Pajak / PB1 (%)
              </label>
              <input
                id="bill-tax"
                type="number"
                step="0.5"
                min={0}
                max={100}
                value={taxPercent}
                onChange={(e) => setTaxPercent(e.target.value)}
                className="coui-input mt-1 min-h-11 w-full px-2 text-sm"
              />
            </div>
          </div>

          <label
            className="flex items-center gap-2 text-xs"
            style={{ color: 'var(--coui-label-secondary)' }}
          >
            <input
              type="checkbox"
              checked={taxIncludesService}
              onChange={(e) => setTaxIncludesService(e.target.checked)}
              className="h-4 w-4"
            />
            Pajak dihitung setelah service charge (standar PB1 restoran di Indonesia)
          </label>

          <div className="coui-card-muted p-3 text-sm">
            <div className="flex justify-between" style={{ color: 'var(--coui-label-secondary)' }}>
              <span>Subtotal</span>
              <span>{formatRupiah(previewSubtotal)}</span>
            </div>
            <div className="mt-1 flex justify-between font-bold">
              <span>Total Akhir</span>
              <span>{formatRupiah(estimatedGrandTotal)}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || uploadingReceipt}
            className="coui-btn-primary min-h-12 w-full px-4 text-sm font-semibold disabled:opacity-50"
          >
            {submitting
              ? 'Menyimpan...'
              : splitMode === 'itemized' && allowSelfClaim
                ? 'Buat & Buka untuk Klaim'
                : 'Simpan & Terbitkan Bill'}
          </button>
        </form>
      </div>
      <AppBottomNav groupId={groupId || undefined} />
    </div>
  );
}

export default function NewBillPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-2xl p-6 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
          Memuat formulir...
        </main>
      }
    >
      <NewBillContent />
    </Suspense>
  );
}
