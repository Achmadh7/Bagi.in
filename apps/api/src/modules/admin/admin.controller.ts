import { ForbiddenException, Get, Inject, Controller, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { AuthUser, CurrentUser, SupabaseJwksGuard } from '../../common/auth.guard.js';
import { getAdminUserIds } from '../../common/env.js';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';

const BILL_STATUSES = ['draft', 'claiming', 'published', 'settled', 'cancelled'] as const;
const USER_LIMIT = 200;

export function assertAdminUser(userId: string, env: NodeJS.ProcessEnv = process.env): void {
  const allowlist = getAdminUserIds(env);
  if (allowlist.length === 0 || !allowlist.includes(userId.trim().toLowerCase())) {
    throw new ForbiddenException({
      code: 'ADMIN_FORBIDDEN',
      message: 'Akses monitoring hanya untuk admin yang terdaftar.',
    });
  }
}

function toStringAmount(val: unknown): string {
  if (typeof val === 'bigint') return val.toString(10);
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val).toString(10);
  return '0';
}

function toInt(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(SupabaseJwksGuard)
@Controller('admin')
export class AdminController {
  constructor(@Inject(DB_TOKEN) private readonly db: Database) {}

  @Get('overview')
  async getOverview(@CurrentUser() user: AuthUser) {
    assertAdminUser(user.id);

    const [[summaryRow], platformRows, statusRows, userRows] = await Promise.all([
      this.db.execute(sql`
        SELECT
          (SELECT COUNT(*)::int FROM profiles WHERE deleted_at IS NULL) AS registered_users,
          (SELECT COUNT(*)::int FROM profiles WHERE deleted_at IS NOT NULL) AS deleted_users,
          (SELECT COUNT(*)::int FROM groups WHERE archived_at IS NULL) AS groups_count,
          (SELECT COUNT(*)::int FROM group_members WHERE user_id IS NULL) AS guest_members_count
      `),
      this.db.execute(sql`
        SELECT platform, COUNT(*)::int AS count
        FROM device_tokens
        GROUP BY platform
      `),
      this.db.execute(sql`
        SELECT
          status,
          COUNT(*)::int AS count,
          COALESCE(SUM(grand_total_minor), 0)::text AS total_minor
        FROM bills
        WHERE deleted_at IS NULL
        GROUP BY status
      `),
      this.db.execute(sql`
        SELECT
          p.id,
          p.display_name,
          p.email,
          p.created_at,
          COALESCE(gm.groups_count, 0)::int AS groups_count,
          COALESCE(b.bills_created_count, 0)::int AS bills_created_count,
          COALESCE(b.total_bill_minor, '0') AS total_bill_minor,
          COALESCE(dt.platforms, ARRAY[]::text[]) AS device_platforms
        FROM profiles p
        LEFT JOIN (
          SELECT user_id, COUNT(DISTINCT group_id)::int AS groups_count
          FROM group_members
          WHERE user_id IS NOT NULL AND left_at IS NULL
          GROUP BY user_id
        ) gm ON gm.user_id = p.id
        LEFT JOIN (
          SELECT
            creator_id,
            COUNT(*)::int AS bills_created_count,
            COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN grand_total_minor ELSE 0 END), 0)::text AS total_bill_minor
          FROM bills
          WHERE deleted_at IS NULL
          GROUP BY creator_id
        ) b ON b.creator_id = p.id
        LEFT JOIN (
          SELECT user_id, ARRAY_AGG(DISTINCT platform ORDER BY platform) AS platforms
          FROM device_tokens
          GROUP BY user_id
        ) dt ON dt.user_id = p.id
        WHERE p.deleted_at IS NULL
        ORDER BY p.created_at DESC
        LIMIT ${USER_LIMIT}
      `),
    ]);

    const statusMap = new Map<string, { count: number; totalMinor: string }>();
    for (const row of statusRows as unknown as Array<Record<string, unknown>>) {
      statusMap.set(String(row.status), {
        count: toInt(row.count),
        totalMinor: toStringAmount(row.total_minor),
      });
    }

    let activeVolume = 0n;
    let totalBillsCount = 0;
    const billsByStatus = BILL_STATUSES.map((status) => {
      const entry = statusMap.get(status) ?? { count: 0, totalMinor: '0' };
      totalBillsCount += entry.count;
      if (status !== 'cancelled') {
        activeVolume += BigInt(entry.totalMinor);
      }
      return { status, count: entry.count, totalMinor: entry.totalMinor };
    });

    const settledEntry = statusMap.get('settled');
    const devicesByPlatform: Record<string, number> = { android: 0, web: 0, ios_web: 0 };
    for (const row of platformRows as unknown as Array<Record<string, unknown>>) {
      const platform = String(row.platform);
      devicesByPlatform[platform] = toInt(row.count);
    }

    const summary = (summaryRow ?? {}) as Record<string, unknown>;
    const registeredUsers = toInt(summary.registered_users);

    const users = (userRows as unknown as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      displayName: String(row.display_name),
      email: row.email ? String(row.email) : null,
      createdAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      groupsCount: toInt(row.groups_count),
      billsCreatedCount: toInt(row.bills_created_count),
      totalBillMinor: toStringAmount(row.total_bill_minor),
      devicePlatforms: Array.isArray(row.device_platforms)
        ? row.device_platforms.map((p) => String(p))
        : [],
    }));

    return {
      generatedAt: new Date().toISOString(),
      totals: {
        activeVolumeMinor: activeVolume.toString(10),
        settledVolumeMinor: settledEntry?.totalMinor ?? '0',
        totalBillsCount,
        billsByStatus,
      },
      usage: {
        registeredUsers,
        deletedUsers: toInt(summary.deleted_users),
        groupsCount: toInt(summary.groups_count),
        guestMembersCount: toInt(summary.guest_members_count),
        devicesByPlatform,
      },
      users,
      usersTruncated: registeredUsers > users.length,
    };
  }
}
