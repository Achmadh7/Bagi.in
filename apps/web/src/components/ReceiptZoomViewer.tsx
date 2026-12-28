'use client';

import { useState } from 'react';

interface ReceiptZoomViewerProps {
  url: string | null;
  expired?: boolean;
  label?: string;
}

export function ReceiptZoomViewer({
  url,
  expired = false,
  label = 'Foto Struk',
}: ReceiptZoomViewerProps) {
  const [zoom, setZoom] = useState(1);

  if (expired) {
    return (
      <div className="coui-card-muted p-4 text-sm" style={{ color: 'var(--coui-label-secondary)' }}>
        {label} sudah dibersihkan otomatis (retensi 30 hari setelah tagihan selesai). Angka tagihan
        tetap tersimpan.
      </div>
    );
  }

  if (!url) return null;

  return (
    <section
      aria-label={label}
      className="coui-card p-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
            aria-label="Perkecil gambar"
            disabled={zoom <= 1}
            className="coui-btn-secondary min-h-11 min-w-11 text-sm font-semibold disabled:opacity-40"
          >
            -
          </button>
          <span className="w-12 text-center text-xs font-medium" style={{ color: 'var(--coui-label-secondary)' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
            aria-label="Perbesar gambar"
            disabled={zoom >= 3}
            className="coui-btn-secondary min-h-11 min-w-11 text-sm font-semibold disabled:opacity-40"
          >
            +
          </button>
        </div>
      </div>
      <div className="max-h-96 overflow-auto rounded-2xl" style={{ backgroundColor: 'var(--coui-container-4)' }}>
        <img
          src={url}
          alt={label}
          width={800}
          height={1000}
          style={{ width: `${zoom * 100}%`, maxWidth: 'none', height: 'auto' }}
          className="block origin-top-left"
        />
      </div>
    </section>
  );
}
