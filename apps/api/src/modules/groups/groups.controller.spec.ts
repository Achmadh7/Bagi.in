import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { escapeCsvCell, GroupsController } from './groups.controller.js';

function makeMemberDb(member: { id: string; role: string; displayName: string }) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [member],
        }),
      }),
    }),
  } as never;
}

describe('GroupsController CSV export and settle-up guards', () => {
  it('escapes RFC-4180 delimiters and neutralizes spreadsheet formula injection', () => {
    expect(escapeCsvCell('Makan Siang')).toBe('Makan Siang');
    expect(escapeCsvCell('Ayam, Nasi')).toBe('"Ayam, Nasi"');
    expect(escapeCsvCell('Kopi "Susu"')).toBe('"Kopi ""Susu"""');
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+100')).toBe("'+100");
    expect(escapeCsvCell('-50')).toBe("'-50");
    expect(escapeCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeCsvCell('\tleading')).toBe("'\tleading");
    expect(escapeCsvCell(null)).toBe('');
  });

  it('rejects settle-up when fromMemberId equals toMemberId', async () => {
    const controller = new GroupsController(
      makeMemberDb({ id: 'm1', role: 'owner', displayName: 'Ahmad' }),
    );
    await expect(
      controller.settleDirectDebt(
        { id: 'u1' },
        'g1',
        { fromMemberId: 'm1', toMemberId: 'm1' },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects settle-up for non-owner member who is not the payee', async () => {
    const controller = new GroupsController(
      makeMemberDb({ id: 'm3', role: 'member', displayName: 'Dimas' }),
    );
    await expect(
      controller.settleDirectDebt(
        { id: 'u3' },
        'g1',
        { fromMemberId: 'm1', toMemberId: 'm2' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects non-owner removing or renaming members', async () => {
    const controller = new GroupsController(
      makeMemberDb({ id: 'm2', role: 'member', displayName: 'Budi' }),
    );
    await expect(
      controller.updateGroupMember({ id: 'u2' }, 'g1', 'm3', { displayName: 'Budi Baru' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.removeGroupMember({ id: 'u2' }, 'g1', 'm3'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects group owner trying to leave own group', async () => {
    const controller = new GroupsController(
      makeMemberDb({ id: 'm1', role: 'owner', displayName: 'Ahmad' }),
    );
    await expect(controller.leaveGroup({ id: 'u1' }, 'g1')).rejects.toThrow(ConflictException);
  });
});
