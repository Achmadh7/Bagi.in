export function formatRupiah(minor: string | bigint | number): string {
  const val = typeof minor === 'bigint' ? minor : BigInt(String(minor || '0'));
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const grouped = abs.toString(10).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}Rp${grouped}`;
}

export function formatBillDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function parseRupiahInput(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  return digits.length > 0 ? digits : '0';
}

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draf',
  claiming: 'Menunggu Klaim',
  published: 'Belum Lunas',
  settled: 'Lunas',
  cancelled: 'Dibatalkan',
  unpaid: 'Belum Bayar',
  pending_verification: 'Menunggu Konfirmasi',
  paid: 'Lunas',
};

export const BILL_CATEGORIES = ['makan', 'transport', 'akomodasi', 'belanja', 'lainnya'] as const;
export type BillCategory = (typeof BILL_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<string, string> = {
  makan: 'Makan',
  transport: 'Transport',
  akomodasi: 'Akomodasi',
  belanja: 'Belanja',
  lainnya: 'Lainnya',
};

export interface BillSummaryTextInput {
  title: string;
  billDate: string;
  category?: string | null;
  grandTotalMinor: string;
  status: string;
  payerName?: string;
  shareUrl?: string | null;
  shares: Array<{
    displayName: string;
    amountMinor: string;
    settlementStatus: string;
    isSelfPaid?: boolean;
  }>;
  paymentMethods?: Array<{
    type: string;
    providerName: string;
    accountNumber?: string | null;
    accountHolder: string;
  }>;
}

export function buildBillSummaryText(
  input: BillSummaryTextInput,
  mode: 'summary' | 'unpaid',
): string {
  const headerLines = [
    `*${input.title}*`,
    `Tanggal: ${formatBillDate(input.billDate)}${input.category ? ` | ${CATEGORY_LABEL[input.category] ?? input.category}` : ''}`,
    `Total: ${formatRupiah(input.grandTotalMinor)} (${STATUS_LABEL[input.status] ?? input.status})`,
  ];
  if (input.payerName) {
    headerLines.push(`Dibayari oleh: ${input.payerName}`);
  }

  const lines: string[] = [...headerLines, ''];

  const targetShares =
    mode === 'unpaid'
      ? input.shares.filter((s) => !s.isSelfPaid && s.settlementStatus === 'unpaid')
      : input.shares;

  if (mode === 'unpaid') {
    lines.push('Yang belum bayar:');
    if (targetShares.length === 0) {
      lines.push('- Semua peserta sudah mengajukan atau melunasi.');
    } else {
      for (const s of targetShares) {
        lines.push(`- ${s.displayName}: ${formatRupiah(s.amountMinor)}`);
      }
    }
  } else {
    lines.push('Rincian bagian:');
    if (targetShares.length === 0) {
      lines.push('- Belum ada rincian final.');
    } else {
      for (const s of targetShares) {
        const label = s.isSelfPaid
          ? 'Pembayar'
          : (STATUS_LABEL[s.settlementStatus] ?? s.settlementStatus);
        lines.push(`- ${s.displayName}: ${formatRupiah(s.amountMinor)} (${label})`);
      }
    }
  }

  const bankOrEwallet = (input.paymentMethods ?? []).filter((m) => m.accountNumber);
  if (bankOrEwallet.length > 0) {
    lines.push('', 'Transfer ke:');
    for (const m of bankOrEwallet) {
      lines.push(`- ${m.providerName}: ${m.accountNumber} a.n. ${m.accountHolder}`);
    }
  }

  if (input.shareUrl) {
    lines.push('', `Tautan tagihan: ${input.shareUrl}`);
  }

  return lines.join('\n');
}
