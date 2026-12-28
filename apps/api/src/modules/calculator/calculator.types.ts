export type SplitMode = 'equal' | 'exact' | 'percentage' | 'itemized';
export type ClaimMode = 'shared' | 'per_unit';
export type UnclaimedResolution = 'split_even' | 'assign_payer';

export interface WeightedEntry {
  id: string;
  weight: bigint;
}

export interface ItemAssignmentInput {
  groupMemberId: string;
  sharesCount: number;
}

export interface BillItemInput {
  id: string;
  name: string;
  quantity: number;
  totalPriceMinor: bigint;
  claimMode: ClaimMode;
  assignments: ItemAssignmentInput[];
}

export interface ExactShareInput {
  groupMemberId: string;
  amountMinor: bigint;
}

export interface PercentageShareInput {
  groupMemberId: string;
  bps: number;
}

export interface BillCalculationInput {
  splitMode: SplitMode;
  participantMemberIds: string[];
  payerMemberId: string;
  subtotalMinor?: bigint;
  discountMinor?: bigint;
  discountBps?: number;
  serviceChargeMinor?: bigint;
  serviceBps?: number;
  taxMinor?: bigint;
  taxBps?: number;
  taxIncludesService?: boolean;
  discountBeforeTax?: boolean;
  exactShares?: ExactShareInput[];
  percentageShares?: PercentageShareInput[];
  items?: BillItemInput[];
  requireFullyClaimed?: boolean;
  unclaimedResolution?: UnclaimedResolution;
}

export interface ParticipantShareBreakdown {
  groupMemberId: string;
  subtotalMinor: bigint;
  discountMinor: bigint;
  serviceChargeMinor: bigint;
  taxMinor: bigint;
  amountMinor: bigint;
  isSelfPaid: boolean;
}

export interface UnclaimedItemSummary {
  itemId: string;
  name: string;
  claimMode: ClaimMode;
  missingUnits: number;
  unclaimedMinor: bigint;
}

export interface BillCalculationResult {
  subtotalMinor: bigint;
  discountMinor: bigint;
  serviceChargeMinor: bigint;
  taxMinor: bigint;
  roundingMinor: bigint;
  grandTotalMinor: bigint;
  unclaimedTotalMinor: bigint;
  unclaimedItems: UnclaimedItemSummary[];
  shares: ParticipantShareBreakdown[];
}

export interface MemberBalanceInput {
  memberId: string;
  netMinor: bigint;
}

export interface SimplifiedTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: bigint;
}

export class BillCalculationError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_INPUT'
      | 'DISCOUNT_EXCEEDS_SUBTOTAL'
      | 'EXACT_SUM_MISMATCH'
      | 'PERCENTAGE_SUM_MISMATCH'
      | 'ITEM_OVER_CLAIMED'
      | 'UNCLAIMED_ITEMS_EXIST'
      | 'INVARIANT_VIOLATION'
      | 'BALANCE_NOT_ZERO_SUM',
    message: string,
    public readonly details?: Record<string, string | number>,
  ) {
    super(message);
    this.name = 'BillCalculationError';
  }
}
