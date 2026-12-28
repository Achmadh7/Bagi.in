import type { Metadata } from 'next';
import { Public_Sans } from 'next/font/google';

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-web-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Bagi.in Admin Monitor',
  description: 'Ringkasan pengguna terdaftar, perangkat push, dan nominal tagihan aplikasi Bagi.in.',
};

export default function AdminLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <div className={publicSans.variable}>{children}</div>;
}
