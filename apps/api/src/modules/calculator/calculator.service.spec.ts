import { describe, expect, it } from 'vitest';
import {
  allocateLargestRemainder,
  calculateBill,
  halfUpDiv,
  simplifyGroupDebts,
} from './calculator.service.js';
import { BillCalculationError } from './calculator.types.js';

describe('halfUpDiv', () => {
  it('rounds .5 away from zero', () => {
    expect(halfUpDiv(5n, 2n)).toBe(3n);
    expect(halfUpDiv(1n, 2n)).toBe(1n);
    expect(halfUpDiv(1n, 3n)).toBe(0n);
    expect(halfUpDiv(-5n, 2n)).toBe(-3n);
  });
});

describe('allocateLargestRemainder', () => {
  it('splits 100000 evenly among 3 deterministically by id ascending', () => {
    const { allocations, distributedRemainder } = allocateLargestRemainder(100_000n, [
      { id: 'c', weight: 1n },
      { id: 'a', weight: 1n },
      { id: 'b', weight: 1n },
    ]);
    expect(distributedRemainder).toBe(1n);
    expect(allocations.get('a')).toBe(33_334n);
    expect(allocations.get('b')).toBe(33_333n);
    expect(allocations.get('c')).toBe(33_333n);
  });
});

describe('calculateBill', () => {
  it('handles equal split Rp100.000 / 3 with invariant preserved', () => {
    const res = calculateBill({
      splitMode: 'equal',
      participantMemberIds: ['p3', 'p1', 'p2'],
      payerMemberId: 'p1',
      subtotalMinor: 100_000n,
    });
    expect(res.grandTotalMinor).toBe(100_000n);
    expect(res.roundingMinor).toBe(1n);
    expect(res.shares.map((s) => [s.groupMemberId, s.amountMinor, s.isSelfPaid])).toEqual([
      ['p1', 33_334n, true],
      ['p2', 33_333n, false],
      ['p3', 33_333n, false],
    ]);
  });

  it('handles itemized shared + per_unit with discount, service 5%, PB1 10% (tax includes service)', () => {
    const res = calculateBill({
      splitMode: 'itemized',
      participantMemberIds: ['budi', 'rina'],
      payerMemberId: 'budi',
      serviceBps: 500,
      taxBps: 1000,
      discountMinor: 0n,
      taxIncludesService: true,
      items: [
        {
          id: 'pizza',
          name: 'Pizza',
          quantity: 1,
          totalPriceMinor: 120_000n,
          claimMode: 'shared',
          assignments: [
            { groupMemberId: 'budi', sharesCount: 1 },
            { groupMemberId: 'rina', sharesCount: 1 },
          ],
        },
        {
          id: 'esteh',
          name: 'Es Teh',
          quantity: 3,
          totalPriceMinor: 30_000n,
          claimMode: 'per_unit',
          assignments: [
            { groupMemberId: 'budi', sharesCount: 1 },
            { groupMemberId: 'rina', sharesCount: 2 },
          ],
        },
      ],
    });
    // subtotal: 150000, service 5%: 7500, tax 10% of 157500: 15750, grand total: 173250
    expect(res.subtotalMinor).toBe(150_000n);
    expect(res.serviceChargeMinor).toBe(7_500n);
    expect(res.taxMinor).toBe(15_750n);
    expect(res.grandTotalMinor).toBe(173_250n);
    const sum = res.shares.reduce((acc, s) => acc + s.amountMinor, 0n);
    expect(sum).toBe(res.grandTotalMinor);
    const budi = res.shares.find((s) => s.groupMemberId === 'budi')!;
    const rina = res.shares.find((s) => s.groupMemberId === 'rina')!;
    expect(budi.subtotalMinor).toBe(70_000n);
    expect(rina.subtotalMinor).toBe(80_000n);
  });

  it('supports claiming preview with unclaimed items when requireFullyClaimed=false', () => {
    const res = calculateBill({
      splitMode: 'itemized',
      participantMemberIds: ['budi', 'rina'],
      payerMemberId: 'budi',
      taxBps: 1000,
      requireFullyClaimed: false,
      items: [
        {
          id: 'esteh',
          name: 'Es Teh',
          quantity: 3,
          totalPriceMinor: 30_000n,
          claimMode: 'per_unit',
          assignments: [{ groupMemberId: 'budi', sharesCount: 1 }],
        },
      ],
    });
    expect(res.unclaimedItems).toHaveLength(1);
    expect(res.unclaimedItems[0].missingUnits).toBe(2);
    expect(res.shares.reduce((acc, s) => acc + s.amountMinor, 0n) + res.unclaimedTotalMinor).toBe(
      res.grandTotalMinor,
    );
  });

  it('rejects unclaimed items on lock, and allows split_even or assign_payer', () => {
    const base = {
      splitMode: 'itemized' as const,
      participantMemberIds: ['budi', 'rina'],
      payerMemberId: 'budi',
      items: [
        {
          id: 'nachos',
          name: 'Nachos',
          quantity: 1,
          totalPriceMinor: 40_000n,
          claimMode: 'shared' as const,
          assignments: [],
        },
      ],
    };

    expect(() => calculateBill(base)).toThrowError(BillCalculationError);
    const splitEven = calculateBill({ ...base, unclaimedResolution: 'split_even' });
    expect(splitEven.shares.find((s) => s.groupMemberId === 'budi')!.amountMinor).toBe(20_000n);
    expect(splitEven.shares.find((s) => s.groupMemberId === 'rina')!.amountMinor).toBe(20_000n);

    const assignPayer = calculateBill({ ...base, unclaimedResolution: 'assign_payer' });
    expect(assignPayer.shares.find((s) => s.groupMemberId === 'budi')!.amountMinor).toBe(40_000n);
    expect(assignPayer.shares.find((s) => s.groupMemberId === 'rina')!.amountMinor).toBe(0n);
  });

  it('rejects over-claimed per_unit items', () => {
    expect(() =>
      calculateBill({
        splitMode: 'itemized',
        participantMemberIds: ['budi', 'rina'],
        payerMemberId: 'budi',
        requireFullyClaimed: false,
        items: [
          {
            id: 'kopi',
            name: 'Kopi',
            quantity: 1,
            totalPriceMinor: 25_000n,
            claimMode: 'per_unit',
            assignments: [
              { groupMemberId: 'budi', sharesCount: 1 },
              { groupMemberId: 'rina', sharesCount: 1 },
            ],
          },
        ],
      }),
    ).toThrow(/exceed quantity/);
  });

  it('rejects percentage != 100% and exact mismatch and discount > subtotal', () => {
    expect(() =>
      calculateBill({
        splitMode: 'percentage',
        participantMemberIds: ['a', 'b'],
        payerMemberId: 'a',
        subtotalMinor: 100_000n,
        percentageShares: [
          { groupMemberId: 'a', bps: 5000 },
          { groupMemberId: 'b', bps: 4500 },
        ],
      }),
    ).toThrow(/100%/);

    expect(() =>
      calculateBill({
        splitMode: 'exact',
        participantMemberIds: ['a', 'b'],
        payerMemberId: 'a',
        subtotalMinor: 100_000n,
        exactShares: [
          { groupMemberId: 'a', amountMinor: 60_000n },
          { groupMemberId: 'b', amountMinor: 39_000n },
        ],
      }),
    ).toThrow(/grand total/);

    expect(() =>
      calculateBill({
        splitMode: 'equal',
        participantMemberIds: ['a'],
        payerMemberId: 'a',
        subtotalMinor: 10_000n,
        discountMinor: 12_000n,
      }),
    ).toThrow(/exceed subtotal/);
  });
});

describe('simplifyGroupDebts', () => {
  it('reduces transitive debt chain A -> B -> C to A -> C', () => {
    const transfers = simplifyGroupDebts([
      { memberId: 'ani', netMinor: -50_000n },
      { memberId: 'budi', netMinor: 0n },
      { memberId: 'cici', netMinor: 50_000n },
    ]);
    expect(transfers).toEqual([{ fromMemberId: 'ani', toMemberId: 'cici', amountMinor: 50_000n }]);
  });

  it('throws if net balances do not sum to zero', () => {
    expect(() =>
      simplifyGroupDebts([
        { memberId: 'a', netMinor: -10_000n },
        { memberId: 'b', netMinor: 5_000n },
      ]),
    ).toThrow(/sum to 0/);
  });
});
