export interface MemberItem {
  id: string;
  displayName: string;
  role?: string;
  userId?: string | null;
}

export interface BillItemView {
  id: string;
  name: string;
  quantity: number;
  unitPriceMinor: string;
  totalPriceMinor: string;
  claimMode: 'shared' | 'per_unit';
  assignments: { groupMemberId: string; sharesCount: number }[];
}

export interface ShareView {
  id: string;
  groupMemberId: string;
  amountMinor: string;
  isSelfPaid: boolean;
  settlementStatus: 'unpaid' | 'pending_verification' | 'paid';
  hasProof?: boolean;
  proofUrl?: string | null;
  proofExpired?: boolean;
  rejectionReason?: string | null;
}

export interface PayerPaymentMethod {
  id: string;
  type: 'bank' | 'ewallet' | 'qris';
  providerName: string;
  accountNumber: string | null;
  accountHolder: string;
  isDefault: boolean;
  qrisUrl: string | null;
}

export interface PublicBillResponse {
  bill: {
    title: string;
    billDate: string;
    currency: string;
    splitMode: 'equal' | 'exact' | 'percentage' | 'itemized';
    status: 'draft' | 'claiming' | 'published' | 'settled' | 'cancelled';
    allowGuestJoin: boolean;
    allowGuestClaimItems: boolean;
    allowGuestClaimPayment: boolean;
    payerMemberId: string;
    subtotalMinor: string;
    discountMinor: string;
    serviceChargeMinor: string;
    taxMinor: string;
    roundingMinor: string;
    grandTotalMinor: string;
    receiptUrl: string | null;
    receiptExpired: boolean;
  };
  members: MemberItem[];
  items: BillItemView[];
  shares: ShareView[];
  estimate: {
    isEstimate: boolean;
    unclaimedTotalMinor: string;
    unclaimedItems: {
      itemId: string;
      name: string;
      claimMode: 'shared' | 'per_unit';
      missingUnits: number;
      unclaimedMinor: string;
    }[];
    shares: {
      groupMemberId: string;
      subtotalMinor: string;
      discountMinor: string;
      serviceChargeMinor: string;
      taxMinor: string;
      amountMinor: string;
      isSelfPaid: boolean;
    }[];
  } | null;
  payerPaymentMethods: PayerPaymentMethod[];
}
