export interface ParsedReceiptItem {
  name: string;
  quantity: number;
  unitPriceMinor: string;
}

export interface ParsedReceiptResult {
  items: ParsedReceiptItem[];
  discountMinor?: string;
  servicePercent?: string;
  taxPercent?: string;
  rawLineCount: number;
}

// Parse Indonesian rupiah strings like "Rp 25.000", "25,000", "25.000,00", or "25000".
export function parseReceiptMoney(raw: string): number {
  const cleaned = raw.replace(/\s+/g, '').replace(/^rp\.?/i, '');
  if (!cleaned) return 0;
  // Drop trailing decimal cents (",00" or ".00").
  const withoutCents = cleaned.replace(/[.,]\d{2}$/, '');
  const digits = withoutCents.replace(/[^\d]/g, '');
  const value = Number.parseInt(digits, 10);
  return Number.isFinite(value) && value >= 100 && value <= 500_000_000 ? value : 0;
}

const SKIP_ITEM_RE =
  /\b(sub[\s-]?total|grand[\s-]?total|^total|total\b|bayar|tunai|cash|kembali|change|debit|kredit|credit|qris|gopay|ovo|dana|shopeepay|bca|mandiri|bri|bni|no\.?\s*nota|invoice|receipt|kasir|cashier|tanggal|date|terima\s*kasih|thank\s*you|jl\.|telp|npwp|meja|table|order)\b/i;
const DISCOUNT_RE = /\b(diskon|discount|disc|promo|voucher|potongan)\b/i;
const SERVICE_RE = /\b(service|servis|layanan)\b/i;
const TAX_RE = /\b(pb1|ppn|tax|pajak)\b/i;
const PRICE_END_RE = /(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,})(?:[.,]\d{2})?\s*$/i;
const PERCENT_RE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;

export function parseIndonesianReceipt(text: string): ParsedReceiptResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 3);

  const items: ParsedReceiptItem[] = [];
  let discountMinor: string | undefined;
  let servicePercent: string | undefined;
  let taxPercent: string | undefined;

  for (const line of lines) {
    if (DISCOUNT_RE.test(line)) {
      const match = line.match(PRICE_END_RE);
      if (match) {
        const val = parseReceiptMoney(match[1]);
        if (val > 0) discountMinor = String(val);
      }
      continue;
    }

    if (SERVICE_RE.test(line)) {
      const pctMatch = line.match(PERCENT_RE);
      if (pctMatch) {
        servicePercent = pctMatch[1].replace(',', '.');
      }
      continue;
    }

    if (TAX_RE.test(line)) {
      const pctMatch = line.match(PERCENT_RE);
      if (pctMatch) {
        taxPercent = pctMatch[1].replace(',', '.');
      }
      continue;
    }

    if (SKIP_ITEM_RE.test(line)) continue;

    const priceMatch = line.match(PRICE_END_RE);
    if (!priceMatch) continue;
    const lineTotal = parseReceiptMoney(priceMatch[1]);
    if (lineTotal <= 0) continue;

    let label = line.slice(0, priceMatch.index).trim().replace(/[-–—:.]+$/, '').trim();
    if (label.length < 2 || !/[a-zA-Z]/.test(label)) continue;

    let quantity = 1;
    const leadQty = label.match(/^(\d{1,2})\s*[xX*]?\s+(.+)$/);
    const trailQty = label.match(/^(.+?)\s+[xX*](\d{1,2})$/);
    if (leadQty && Number.parseInt(leadQty[1], 10) >= 1) {
      quantity = Number.parseInt(leadQty[1], 10);
      label = leadQty[2].trim();
    } else if (trailQty && Number.parseInt(trailQty[2], 10) >= 1) {
      quantity = Number.parseInt(trailQty[2], 10);
      label = trailQty[1].trim();
    }

    if (label.length < 2) continue;
    const unitPrice = Math.max(1, Math.round(lineTotal / quantity));
    items.push({
      name: label.slice(0, 80),
      quantity,
      unitPriceMinor: String(unitPrice),
    });
  }

  return {
    items: items.slice(0, 40),
    discountMinor,
    servicePercent,
    taxPercent,
    rawLineCount: lines.length,
  };
}
