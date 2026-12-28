'use client';

import { useEffect, useState } from 'react';
import { detectDeviceContext, DeviceContext } from '@/lib/device';

export function IosHints() {
  const [ctx, setCtx] = useState<DeviceContext | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setCtx(detectDeviceContext());
  }, []);

  if (!ctx || dismissed || !ctx.isIos || ctx.isStandalone) return null;

  if (ctx.isInAppBrowser) {
    return (
      <div
        role="status"
        className="coui-alert-warning mb-4 p-3 text-sm"
      >
        <p className="font-semibold">Dibuka dari browser dalam aplikasi</p>
        <p className="mt-1">
          Untuk upload bukti, simpan QRIS, atau pasang ke layar utama iPhone, ketuk ikon menu lalu
          pilih <strong>Buka di Safari</strong>.
        </p>
      </div>
    );
  }

  if (!ctx.isSafari) return null;

  return (
    <div
      role="status"
      className="coui-alert-info mb-4 flex items-start justify-between gap-3 p-3 text-sm"
    >
      <div>
        <p className="font-semibold">Pasang Bagi.in di iPhone</p>
        <p className="mt-0.5">
          Ketuk tombol <strong>Bagikan (Share)</strong> di Safari, lalu pilih{' '}
          <strong>Tambah ke Layar Utama</strong> agar akses tagihan lebih cepat.
        </p>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Tutup petunjuk pasang di iPhone"
        className="coui-btn-secondary min-h-11 min-w-11 shrink-0 px-2 text-xs font-medium"
      >
        Tutup
      </button>
    </div>
  );
}
