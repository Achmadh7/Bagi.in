import type { Metadata, Viewport } from 'next';
import './globals.css';
import { SwRegister } from '@/components/SwRegister';
import { NotificationGate } from '@/components/NotificationGate';

export const metadata: Metadata = {
  title: 'Bagi.in: Bagi Tagihan Tanpa Ribet',
  description:
    'Aplikasi split bill dengan lampiran foto struk, klaim item mandiri lewat tautan, dan pelacakan lunas.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Bagi.in',
    statusBarStyle: 'default',
  },
  icons: {
    icon: '/icon.svg',
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F0F1F2' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body className="min-h-dvh antialiased">
        <SwRegister />
        <NotificationGate />
        {children}
      </body>
    </html>
  );
}
