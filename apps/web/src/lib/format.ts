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
