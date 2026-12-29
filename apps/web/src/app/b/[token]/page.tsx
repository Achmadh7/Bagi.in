import type { Metadata } from 'next';
import { PublicBillClient } from '@/components/PublicBillClient';

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001').replace(/\/+$/, '');

interface PageProps {
  params: Promise<{ token: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  try {
    const res = await fetch(`${API_BASE}/public/bills/${encodeURIComponent(token)}/meta`, {
      next: { revalidate: 30 },
    });
    if (!res.ok) {
      return { title: 'Tautan Tagihan | Bagi.in' };
    }
    const data = (await res.json()) as { title?: string; status?: string };
    const title = data.title ? `${data.title} | Bagi.in` : 'Bagi.in';
    const description =
      data.status === 'claiming'
        ? 'Buka tautan untuk memilih item pesananmu di Bagi.in.'
        : 'Lihat rincian porsi tagihan Anda di Bagi.in.';
    // Never expose bank account numbers or participant lists in Open Graph metadata.
    return {
      title,
      description,
      openGraph: { title, description, type: 'website' },
    };
  } catch {
    return { title: 'Bagi.in' };
  }
}

export default async function PublicBillPage({ params }: PageProps) {
  const { token } = await params;
  return <PublicBillClient token={token} />;
}
