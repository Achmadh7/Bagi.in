'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { detectDeviceContext } from '@/lib/device';

type GateState = 'checking' | 'granted' | 'default' | 'denied' | 'ios_install_required';

export function NotificationGate() {
  const pathname = usePathname();
  const [state, setState] = useState<GateState>('checking');
  const [requesting, setRequesting] = useState(false);

  const evaluate = useCallback(() => {
    if (pathname === '/auth/callback') {
      setState('granted');
      return;
    }

    const ctx = detectDeviceContext();
    // Keep shared WhatsApp links usable in regular mobile browser tabs (especially iOS Safari).
    if (pathname.startsWith('/b/') && !ctx.isStandalone) {
      setState('granted');
      return;
    }

    if (typeof window === 'undefined') return;

    if (!('Notification' in window)) {
      setState(ctx.isIos && !ctx.isStandalone ? 'ios_install_required' : 'granted');
      return;
    }

    setState(Notification.permission);
  }, [pathname]);

  useEffect(() => {
    evaluate();
    const onResume = () => {
      if (document.visibilityState === 'visible') evaluate();
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', evaluate);
    return () => {
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', evaluate);
    };
  }, [evaluate]);

  async function handleEnable() {
    if (!('Notification' in window)) {
      evaluate();
      return;
    }
    setRequesting(true);
    try {
      const result = await Notification.requestPermission();
      setState(result);
    } finally {
      setRequesting(false);
    }
  }

  if (state === 'checking' || state === 'granted') return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="notif-gate-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--coui-bg)' }}
    >
      <div className="coui-card w-full max-w-md space-y-4 p-6">
        <p className="text-xs font-semibold" style={{ color: 'var(--coui-primary-text)' }}>
          Bagi.in
        </p>
        <h1 id="notif-gate-title" className="text-xl font-bold tracking-tight">
          {state === 'ios_install_required'
            ? 'Pasang PWA untuk aktifkan notifikasi'
            : 'Aktifkan notifikasi wajib'}
        </h1>

        {state === 'ios_install_required' ? (
          <>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--coui-label-secondary)' }}>
              Di iOS Safari, notifikasi pop-up hanya tersedia setelah Bagi.in dipasang ke Layar
              Utama. Ketuk ikon <strong>Bagikan (Share)</strong>, pilih{' '}
              <strong>Tambah ke Layar Utama</strong>, lalu buka dari ikon tersebut.
            </p>
            <button
              type="button"
              onClick={evaluate}
              className="coui-btn-primary min-h-12 w-full px-4 text-sm font-semibold"
            >
              Cek Lagi
            </button>
          </>
        ) : state === 'denied' ? (
          <>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--coui-label-secondary)' }}>
              Izin notifikasi sedang diblokir browser. Buka pengaturan situs (ikon gembok/info di
              bilah alamat atau Pengaturan HP), ubah <strong>Notifikasi</strong> menjadi{' '}
              <strong>Izinkan</strong>, lalu kembali ke sini.
            </p>
            <button
              type="button"
              onClick={evaluate}
              className="coui-btn-primary min-h-12 w-full px-4 text-sm font-semibold"
            >
              Saya Sudah Mengizinkan, Cek Lagi
            </button>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--coui-label-secondary)' }}>
              Bagi.in memerlukan notifikasi pop-up agar klaim item, tagihan dikunci, dan
              konfirmasi pembayaran langsung masuk tanpa delay.
            </p>
            <button
              type="button"
              disabled={requesting}
              onClick={handleEnable}
              className="coui-btn-primary min-h-12 w-full px-4 text-sm font-semibold disabled:opacity-50"
            >
              {requesting ? 'Meminta izin...' : 'Aktifkan Notifikasi'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
