import { ForbiddenException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdminUserIds } from '../../common/env.js';
import { AdminController, assertAdminUser } from './admin.controller.js';

describe('AdminController access and overview', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('parses ADMIN_USER_IDS case-insensitively and ignores blanks', () => {
    expect(getAdminUserIds({ ADMIN_USER_IDS: ' User-A , ,user-b ' })).toEqual(['user-a', 'user-b']);
    expect(getAdminUserIds({})).toEqual([]);
  });

  it('denies access when ADMIN_USER_IDS is empty (fail-closed)', () => {
    expect(() => assertAdminUser('user-a', {})).toThrow(ForbiddenException);
  });

  it('denies access when user is not in ADMIN_USER_IDS', () => {
    expect(() => assertAdminUser('user-b', { ADMIN_USER_IDS: 'user-a' })).toThrow(
      ForbiddenException,
    );
  });

  it('returns aggregated BigInt totals, platform counts, and all bill statuses for admin', async () => {
    vi.stubEnv('ADMIN_USER_IDS', 'admin-1');
    const execute = vi
      .fn()
      .mockResolvedValueOnce([
        {
          registered_users: 2,
          deleted_users: 1,
          groups_count: 3,
          guest_members_count: 4,
        },
      ])
      .mockResolvedValueOnce([
        { platform: 'android', count: 2 },
        { platform: 'ios_web', count: 1 },
      ])
      .mockResolvedValueOnce([
        { status: 'published', count: 2, total_minor: '150000' },
        { status: 'settled', count: 1, total_minor: '250000' },
        { status: 'cancelled', count: 1, total_minor: '90000' },
      ])
      .mockResolvedValueOnce([
        {
          id: 'admin-1',
          display_name: 'Ahmad',
          email: 'ahmad@example.com',
          created_at: new Date('2026-12-01T00:00:00.000Z'),
          groups_count: 2,
          bills_created_count: 3,
          total_bill_minor: '400000',
          device_platforms: ['android', 'ios_web'],
        },
      ]);

    const controller = new AdminController({ execute } as never);
    const res = await controller.getOverview({ id: 'ADMIN-1' });

    expect(res.totals.activeVolumeMinor).toBe('400000');
    expect(res.totals.settledVolumeMinor).toBe('250000');
    expect(res.totals.totalBillsCount).toBe(4);
    expect(res.totals.billsByStatus).toHaveLength(5);
    expect(res.usage.devicesByPlatform).toEqual({ android: 2, web: 0, ios_web: 1 });
    expect(res.usersTruncated).toBe(true);
    expect(res.users[0]?.devicePlatforms).toEqual(['android', 'ios_web']);
  });
});
