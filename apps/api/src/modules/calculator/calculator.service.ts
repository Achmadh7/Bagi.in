import {
  BillCalculationError,
  BillCalculationInput,
  BillCalculationResult,
  MemberBalanceInput,
  ParticipantShareBreakdown,
  SimplifiedTransfer,
  UnclaimedItemSummary,
  WeightedEntry,
} from './calculator.types.js';

const BPS_DENOMINATOR = 10_000n;
const UNCLAIMED_BUCKET_ID = '__unclaimed__';

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function halfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new BillCalculationError('INVALID_INPUT', 'Denominator must be positive');
  }
  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

export function allocateLargestRemainder(
  total: bigint,
  weights: WeightedEntry[],
): { allocations: Map<string, bigint>; distributedRemainder: bigint } {
  if (total < 0n) {
    throw new BillCalculationError('INVALID_INPUT', 'Allocation total cannot be negative');
  }
  if (weights.length === 0) {
    throw new BillCalculationError('INVALID_INPUT', 'At least one weight entry is required');
  }

  let weightSum = 0n;
  for (const entry of weights) {
    if (entry.weight < 0n) {
      throw new BillCalculationError('INVALID_INPUT', 'Weights cannot be negative');
    }
    weightSum += entry.weight;
  }

  if (weightSum <= 0n) {
    throw new BillCalculationError('INVALID_INPUT', 'Sum of weights must be positive');
  }

  const rows = weights.map((entry) => {
    const exactNumerator = total * entry.weight;
    const floor = exactNumerator / weightSum;
    const remainder = exactNumerator % weightSum;
    return { id: entry.id, floor, remainder };
  });

  let floorSum = 0n;
  for (const row of rows) {
    floorSum += row.floor;
  }

  const leftover = total - floorSum;
  rows.sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return compareIds(a.id, b.id);
  });

  const allocations = new Map<string, bigint>();
  let remaining = leftover;
  for (const row of rows) {
    const extra = remaining > 0n ? 1n : 0n;
    if (extra > 0n) remaining -= 1n;
    allocations.set(row.id, row.floor + extra);
  }

  return { allocations, distributedRemainder: leftover };
}

function addToMap(map: Map<string, bigint>, key: string, value: bigint): void {
  map.set(key, (map.get(key) ?? 0n) + value);
}

export function calculateBill(input: BillCalculationInput): BillCalculationResult {
  const uniqueParticipants = Array.from(new Set(input.participantMemberIds)).sort(compareIds);
  if (uniqueParticipants.length === 0) {
    throw new BillCalculationError('INVALID_INPUT', 'At least one participant is required');
  }

  const taxIncludesService = input.taxIncludesService ?? true;
  const discountBeforeTax = input.discountBeforeTax ?? true;
  const requireFullyClaimed = input.requireFullyClaimed ?? true;

  let subtotalMinor: bigint;
  if (input.splitMode === 'itemized') {
    const items = input.items ?? [];
    if (items.length === 0) {
      throw new BillCalculationError('INVALID_INPUT', 'Itemized bill requires at least one item');
    }
    subtotalMinor = 0n;
    for (const item of items) {
      if (item.quantity < 1 || item.totalPriceMinor < 0n) {
        throw new BillCalculationError('INVALID_INPUT', `Invalid item "${item.name}"`);
      }
      subtotalMinor += item.totalPriceMinor;
    }
  } else {
    subtotalMinor = input.subtotalMinor ?? 0n;
    if (subtotalMinor < 0n) {
      throw new BillCalculationError('INVALID_INPUT', 'Subtotal cannot be negative');
    }
  }

  const discountMinor =
    input.discountMinor !== undefined
      ? input.discountMinor
      : halfUpDiv(subtotalMinor * BigInt(input.discountBps ?? 0), BPS_DENOMINATOR);

  if (discountMinor < 0n || discountMinor > subtotalMinor) {
    throw new BillCalculationError(
      'DISCOUNT_EXCEEDS_SUBTOTAL',
      'Discount cannot exceed subtotal',
    );
  }

  const baseForCharges = discountBeforeTax ? subtotalMinor - discountMinor : subtotalMinor;
  const serviceChargeMinor =
    input.serviceChargeMinor !== undefined
      ? input.serviceChargeMinor
      : halfUpDiv(baseForCharges * BigInt(input.serviceBps ?? 0), BPS_DENOMINATOR);

  if (serviceChargeMinor < 0n) {
    throw new BillCalculationError('INVALID_INPUT', 'Service charge cannot be negative');
  }

  const taxBase = taxIncludesService ? baseForCharges + serviceChargeMinor : baseForCharges;
  const taxMinor =
    input.taxMinor !== undefined
      ? input.taxMinor
      : halfUpDiv(taxBase * BigInt(input.taxBps ?? 0), BPS_DENOMINATOR);

  if (taxMinor < 0n) {
    throw new BillCalculationError('INVALID_INPUT', 'Tax cannot be negative');
  }

  const grandTotalMinor = subtotalMinor - discountMinor + serviceChargeMinor + taxMinor;

  const participantSubtotals = new Map<string, bigint>();
  const participantDiscounts = new Map<string, bigint>();
  const participantServices = new Map<string, bigint>();
  const participantTaxes = new Map<string, bigint>();
  const participantTotals = new Map<string, bigint>();
  const unclaimedItems: UnclaimedItemSummary[] = [];

  for (const id of uniqueParticipants) {
    participantSubtotals.set(id, 0n);
    participantDiscounts.set(id, 0n);
    participantServices.set(id, 0n);
    participantTaxes.set(id, 0n);
    participantTotals.set(id, 0n);
  }

  let roundingMinor = 0n;
  let unclaimedTotalMinor = 0n;

  if (input.splitMode === 'equal') {
    const weights = uniqueParticipants.map((id) => ({ id, weight: 1n }));
    const subAlloc = allocateLargestRemainder(subtotalMinor, weights);
    const discAlloc = allocateLargestRemainder(discountMinor, weights);
    const svcAlloc = allocateLargestRemainder(serviceChargeMinor, weights);
    const taxAlloc = allocateLargestRemainder(taxMinor, weights);
    const totalAlloc = allocateLargestRemainder(grandTotalMinor, weights);
    roundingMinor = totalAlloc.distributedRemainder;

    for (const id of uniqueParticipants) {
      participantSubtotals.set(id, subAlloc.allocations.get(id) ?? 0n);
      participantDiscounts.set(id, discAlloc.allocations.get(id) ?? 0n);
      participantServices.set(id, svcAlloc.allocations.get(id) ?? 0n);
      participantTaxes.set(id, taxAlloc.allocations.get(id) ?? 0n);
      participantTotals.set(id, totalAlloc.allocations.get(id) ?? 0n);
    }
  } else if (input.splitMode === 'exact') {
    const exactShares = input.exactShares ?? [];
    const seen = new Set<string>();
    let sum = 0n;
    for (const share of exactShares) {
      if (share.amountMinor < 0n || !participantTotals.has(share.groupMemberId)) {
        throw new BillCalculationError('INVALID_INPUT', 'Invalid exact share participant or amount');
      }
      if (seen.has(share.groupMemberId)) {
        throw new BillCalculationError('INVALID_INPUT', 'Duplicate participant in exact shares');
      }
      seen.add(share.groupMemberId);
      sum += share.amountMinor;
      participantTotals.set(share.groupMemberId, share.amountMinor);
    }
    if (sum !== grandTotalMinor) {
      throw new BillCalculationError(
        'EXACT_SUM_MISMATCH',
        'Sum of exact shares must equal grand total',
        { deltaMinor: (grandTotalMinor - sum).toString() },
      );
    }
  } else if (input.splitMode === 'percentage') {
    const pctShares = input.percentageShares ?? [];
    const seen = new Set<string>();
    let bpsSum = 0;
    const weights: WeightedEntry[] = [];
    for (const share of pctShares) {
      if (share.bps < 0 || !Number.isInteger(share.bps) || !participantTotals.has(share.groupMemberId)) {
        throw new BillCalculationError('INVALID_INPUT', 'Invalid percentage share entry');
      }
      if (seen.has(share.groupMemberId)) {
        throw new BillCalculationError('INVALID_INPUT', 'Duplicate participant in percentage shares');
      }
      seen.add(share.groupMemberId);
      bpsSum += share.bps;
      weights.push({ id: share.groupMemberId, weight: BigInt(share.bps) });
    }
    if (bpsSum !== 10_000) {
      throw new BillCalculationError(
        'PERCENTAGE_SUM_MISMATCH',
        'Sum of percentage shares must equal 100%',
        { deltaBps: 10_000 - bpsSum },
      );
    }
    const alloc = allocateLargestRemainder(grandTotalMinor, weights);
    roundingMinor = alloc.distributedRemainder;
    for (const [id, amt] of alloc.allocations) {
      participantTotals.set(id, amt);
    }
  } else {
    const items = input.items ?? [];
    const participantSet = new Set(uniqueParticipants);

    for (const item of items) {
      const validAssignments = item.assignments.filter((a) => a.sharesCount > 0);
      for (const a of validAssignments) {
        if (!Number.isInteger(a.sharesCount) || !participantSet.has(a.groupMemberId)) {
          throw new BillCalculationError(
            'INVALID_INPUT',
            `Invalid assignment on item "${item.name}"`,
          );
        }
      }

      if (item.claimMode === 'per_unit') {
        const claimedUnits = validAssignments.reduce((acc, a) => acc + a.sharesCount, 0);
        if (claimedUnits > item.quantity) {
          throw new BillCalculationError(
            'ITEM_OVER_CLAIMED',
            `Item "${item.name}" claimed units (${claimedUnits}) exceed quantity (${item.quantity})`,
            { itemId: item.id, claimedUnits, quantity: item.quantity },
          );
        }

        const missingUnits = item.quantity - claimedUnits;
        const weights: WeightedEntry[] = validAssignments.map((a) => ({
          id: a.groupMemberId,
          weight: BigInt(a.sharesCount),
        }));
        if (missingUnits > 0) {
          weights.push({ id: UNCLAIMED_BUCKET_ID, weight: BigInt(missingUnits) });
        }

        const { allocations, distributedRemainder } = allocateLargestRemainder(
          item.totalPriceMinor,
          weights,
        );
        roundingMinor += distributedRemainder;

        for (const [id, amt] of allocations) {
          if (id === UNCLAIMED_BUCKET_ID) {
            if (amt > 0n) {
              if (input.unclaimedResolution === 'split_even') {
                const split = allocateLargestRemainder(
                  amt,
                  uniqueParticipants.map((pid) => ({ id: pid, weight: 1n })),
                );
                roundingMinor += split.distributedRemainder;
                for (const [pid, shareAmt] of split.allocations) {
                  addToMap(participantSubtotals, pid, shareAmt);
                }
              } else if (input.unclaimedResolution === 'assign_payer') {
                addToMap(participantSubtotals, input.payerMemberId, amt);
              } else {
                unclaimedTotalMinor += amt;
                unclaimedItems.push({
                  itemId: item.id,
                  name: item.name,
                  claimMode: item.claimMode,
                  missingUnits,
                  unclaimedMinor: amt,
                });
              }
            }
          } else {
            addToMap(participantSubtotals, id, amt);
          }
        }
      } else {
        if (validAssignments.length === 0) {
          if (input.unclaimedResolution === 'split_even') {
            const split = allocateLargestRemainder(
              item.totalPriceMinor,
              uniqueParticipants.map((pid) => ({ id: pid, weight: 1n })),
            );
            roundingMinor += split.distributedRemainder;
            for (const [pid, shareAmt] of split.allocations) {
              addToMap(participantSubtotals, pid, shareAmt);
            }
          } else if (input.unclaimedResolution === 'assign_payer') {
            addToMap(participantSubtotals, input.payerMemberId, item.totalPriceMinor);
          } else {
            unclaimedTotalMinor += item.totalPriceMinor;
            unclaimedItems.push({
              itemId: item.id,
              name: item.name,
              claimMode: item.claimMode,
              missingUnits: item.quantity,
              unclaimedMinor: item.totalPriceMinor,
            });
          }
        } else {
          const { allocations, distributedRemainder } = allocateLargestRemainder(
            item.totalPriceMinor,
            validAssignments.map((a) => ({ id: a.groupMemberId, weight: BigInt(a.sharesCount) })),
          );
          roundingMinor += distributedRemainder;
          for (const [id, amt] of allocations) {
            addToMap(participantSubtotals, id, amt);
          }
        }
      }
    }

    if (requireFullyClaimed && unclaimedItems.length > 0) {
      throw new BillCalculationError(
        'UNCLAIMED_ITEMS_EXIST',
        'Bill still has unclaimed items',
        { unclaimedCount: unclaimedItems.length, unclaimedTotalMinor: unclaimedTotalMinor.toString() },
      );
    }

    if (subtotalMinor > 0n) {
      const chargeWeights: WeightedEntry[] = uniqueParticipants.map((id) => ({
        id,
        weight: participantSubtotals.get(id) ?? 0n,
      }));
      if (unclaimedTotalMinor > 0n) {
        chargeWeights.push({ id: UNCLAIMED_BUCKET_ID, weight: unclaimedTotalMinor });
      }

      const discAlloc = allocateLargestRemainder(discountMinor, chargeWeights);
      const svcAlloc = allocateLargestRemainder(serviceChargeMinor, chargeWeights);
      const taxAlloc = allocateLargestRemainder(taxMinor, chargeWeights);

      for (const id of uniqueParticipants) {
        const sub = participantSubtotals.get(id) ?? 0n;
        const disc = discAlloc.allocations.get(id) ?? 0n;
        const svc = svcAlloc.allocations.get(id) ?? 0n;
        const tax = taxAlloc.allocations.get(id) ?? 0n;
        participantDiscounts.set(id, disc);
        participantServices.set(id, svc);
        participantTaxes.set(id, tax);
        participantTotals.set(id, sub - disc + svc + tax);
      }

      if (unclaimedTotalMinor > 0n) {
        const uDisc = discAlloc.allocations.get(UNCLAIMED_BUCKET_ID) ?? 0n;
        const uSvc = svcAlloc.allocations.get(UNCLAIMED_BUCKET_ID) ?? 0n;
        const uTax = taxAlloc.allocations.get(UNCLAIMED_BUCKET_ID) ?? 0n;
        unclaimedTotalMinor = unclaimedTotalMinor - uDisc + uSvc + uTax;
      }
    }
  }

  const shares: ParticipantShareBreakdown[] = uniqueParticipants.map((groupMemberId) => ({
    groupMemberId,
    subtotalMinor: participantSubtotals.get(groupMemberId) ?? 0n,
    discountMinor: participantDiscounts.get(groupMemberId) ?? 0n,
    serviceChargeMinor: participantServices.get(groupMemberId) ?? 0n,
    taxMinor: participantTaxes.get(groupMemberId) ?? 0n,
    amountMinor: participantTotals.get(groupMemberId) ?? 0n,
    isSelfPaid: groupMemberId === input.payerMemberId,
  }));

  const sharesSum = shares.reduce((acc, s) => acc + s.amountMinor, 0n);
  if (sharesSum + unclaimedTotalMinor !== grandTotalMinor) {
    throw new BillCalculationError(
      'INVARIANT_VIOLATION',
      `Shares sum (${sharesSum}) + unclaimed (${unclaimedTotalMinor}) != grand total (${grandTotalMinor})`,
    );
  }

  return {
    subtotalMinor,
    discountMinor,
    serviceChargeMinor,
    taxMinor,
    roundingMinor,
    grandTotalMinor,
    unclaimedTotalMinor,
    unclaimedItems,
    shares,
  };
}

export function simplifyGroupDebts(balances: MemberBalanceInput[]): SimplifiedTransfer[] {
  let total = 0n;
  for (const b of balances) total += b.netMinor;
  if (total !== 0n) {
    throw new BillCalculationError(
      'BALANCE_NOT_ZERO_SUM',
      `Net balances must sum to 0, got ${total}`,
    );
  }

  const debtors = balances
    .filter((b) => b.netMinor < 0n)
    .map((b) => ({ memberId: b.memberId, amount: -b.netMinor }));
  const creditors = balances
    .filter((b) => b.netMinor > 0n)
    .map((b) => ({ memberId: b.memberId, amount: b.netMinor }));

  debtors.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : compareIds(a.memberId, b.memberId)));
  creditors.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : compareIds(a.memberId, b.memberId)));

  const transfers: SimplifiedTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amountMinor = debtor.amount < creditor.amount ? debtor.amount : creditor.amount;
    if (amountMinor > 0n) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amountMinor,
      });
    }
    debtor.amount -= amountMinor;
    creditor.amount -= amountMinor;
    if (debtor.amount === 0n) i += 1;
    if (creditor.amount === 0n) j += 1;
  }

  return transfers;
}
