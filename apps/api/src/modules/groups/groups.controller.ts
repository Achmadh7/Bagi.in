import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Length } from 'class-validator';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { AuthUser, CurrentUser, SupabaseJwksGuard } from '../../common/auth.guard.js';
import {
  generateSecureToken,
  normalizeDisplayName,
  sha256Hex,
} from '../../common/crypto.js';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';
import {
  billAuditLogs,
  bills,
  billShares,
  groupMembers,
  groups,
  profiles,
} from '../../db/schema.js';
import { simplifyGroupDebts } from '../calculator/calculator.service.js';

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula injection (CSV Injection).
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export class SettleUpDto {
  @ApiProperty({ description: 'Member ID who paid the debt' })
  @IsString()
  fromMemberId!: string;

  @ApiProperty({ description: 'Member ID who received the payment' })
  @IsString()
  toMemberId!: string;
}

export class CreateGroupDto {
  @ApiProperty({ example: 'Makan Malam Tim' })
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(0, 240)
  description?: string;
}

export class AddGroupMemberDto {
  @ApiProperty({ example: 'Budi' })
  @IsString()
  @Length(2, 40)
  displayName!: string;
}

export class UpdateGroupMemberDto {
  @ApiProperty({ example: 'Budi Santoso' })
  @IsString()
  @Length(2, 40)
  displayName!: string;
}

export class JoinGroupDto {
  @ApiProperty()
  @IsString()
  @Length(16, 128)
  joinToken!: string;
}

@ApiTags('groups')
@ApiBearerAuth()
@UseGuards(SupabaseJwksGuard)
@Controller('groups')
export class GroupsController {
  constructor(@Inject(DB_TOKEN) private readonly db: Database) {}

  private async ensureProfileExists(user: AuthUser) {
    const [existing] = await this.db
      .select({ id: profiles.id, displayName: profiles.displayName })
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1);
    if (existing) return existing;

    const name = normalizeDisplayName(user.displayName ?? user.email?.split('@')[0] ?? 'Pengguna').slice(0, 60);
    const [created] = await this.db
      .insert(profiles)
      .values({
        id: user.id,
        displayName: name.length >= 2 ? name : 'Pengguna',
        email: user.email ?? null,
        avatarUrl: user.avatarUrl ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: profiles.id, displayName: profiles.displayName });

    if (created) return created;
    const [retry] = await this.db
      .select({ id: profiles.id, displayName: profiles.displayName })
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1);
    return retry;
  }

  private async assertGroupMember(groupId: string, userId: string) {
    const [member] = await this.db
      .select()
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.userId, userId),
          isNull(groupMembers.leftAt),
        ),
      )
      .limit(1);
    if (!member) {
      throw new ForbiddenException({
        code: 'GROUP_ACCESS_DENIED',
        message: 'Anda bukan anggota grup ini.',
      });
    }
    return member;
  }

  @Get()
  async listMyGroups(@CurrentUser() user: AuthUser) {
    const rows = await this.db
      .select({
        id: groups.id,
        name: groups.name,
        description: groups.description,
        defaultCurrency: groups.defaultCurrency,
        ownerId: groups.ownerId,
        role: groupMembers.role,
        archivedAt: groups.archivedAt,
        createdAt: groups.createdAt,
      })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, user.id), isNull(groupMembers.leftAt)))
      .orderBy(desc(groups.createdAt));
    return { groups: rows };
  }

  @Post()
  async createGroup(@CurrentUser() user: AuthUser, @Body() dto: CreateGroupDto) {
    const profile = await this.ensureProfileExists(user);
    const joinToken = generateSecureToken(24);
    const joinTokenHash = sha256Hex(joinToken);

    const created = await this.db.transaction(async (tx) => {
      const [group] = await tx
        .insert(groups)
        .values({
          name: dto.name.trim(),
          description: dto.description?.trim() ?? null,
          ownerId: user.id,
          joinTokenHash,
        })
        .returning();

      const [ownerMember] = await tx
        .insert(groupMembers)
        .values({
          groupId: group.id,
          userId: user.id,
          displayName: profile.displayName.slice(0, 40),
          role: 'owner',
        })
        .returning();

      return { group, ownerMember };
    });

    return { ...created, joinToken };
  }

  @Get(':id')
  async getGroup(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('category') category?: string,
  ) {
    await this.assertGroupMember(id, user.id);
    const categoryFilter = category?.trim() || undefined;
    const billConditions = [eq(bills.groupId, id), isNull(bills.deletedAt)];
    if (categoryFilter) {
      billConditions.push(eq(bills.category, categoryFilter));
    }

    const [[group], members, groupBills] = await Promise.all([
      this.db.select().from(groups).where(eq(groups.id, id)).limit(1),
      this.db
        .select()
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, id), isNull(groupMembers.leftAt))),
      this.db
        .select({
          id: bills.id,
          title: bills.title,
          billDate: bills.billDate,
          category: bills.category,
          note: bills.note,
          splitMode: bills.splitMode,
          status: bills.status,
          grandTotalMinor: bills.grandTotalMinor,
          payerMemberId: bills.payerMemberId,
          receiptStoragePath: bills.receiptStoragePath,
          receiptDeletedAt: bills.receiptDeletedAt,
          version: bills.version,
          createdAt: bills.createdAt,
        })
        .from(bills)
        .where(and(...billConditions))
        .orderBy(desc(bills.createdAt)),
    ]);
    if (!group) {
      throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: 'Grup tidak ditemukan.' });
    }

    return {
      group,
      members,
      bills: groupBills.map((b) => ({
        ...b,
        grandTotalMinor: b.grandTotalMinor.toString(10),
        hasReceipt: Boolean(b.receiptStoragePath),
        receiptExpired: Boolean(b.receiptDeletedAt),
      })),
    };
  }

  @Patch(':id')
  async updateGroup(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateGroupDto,
  ) {
    const member = await this.assertGroupMember(id, user.id);
    if (member.role !== 'owner') {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pemilik grup yang dapat mengubah grup.',
      });
    }
    const [updated] = await this.db
      .update(groups)
      .set({
        name: dto.name.trim(),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
      })
      .where(eq(groups.id, id))
      .returning();
    return updated;
  }

  @Post(':id/members')
  async addPlaceholderMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AddGroupMemberDto,
  ) {
    const actor = await this.assertGroupMember(id, user.id);
    if (actor.role !== 'owner') {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pemilik grup yang dapat menambah anggota.',
      });
    }
    const normalized = normalizeDisplayName(dto.displayName);
    const [created] = await this.db
      .insert(groupMembers)
      .values({
        groupId: id,
        userId: null,
        displayName: normalized,
        role: 'member',
      })
      .returning();
    return created;
  }

  private async assertNoOpenPublishedDebt(groupId: string, memberId: string): Promise<void> {
    const publishedBills = await this.db
      .select({ id: bills.id, payerMemberId: bills.payerMemberId })
      .from(bills)
      .where(and(eq(bills.groupId, groupId), eq(bills.status, 'published'), isNull(bills.deletedAt)));
    if (publishedBills.length === 0) return;

    const isPayerOnActiveBill = publishedBills.some((b) => b.payerMemberId === memberId);
    if (isPayerOnActiveBill) {
      throw new ConflictException({
        code: 'MEMBER_HAS_ACTIVE_BALANCE',
        message: 'Anggota masih menjadi pembayar pada tagihan yang belum lunas.',
      });
    }

    const openShares = await this.db
      .select({ id: billShares.id })
      .from(billShares)
      .where(
        and(
          inArray(
            billShares.billId,
            publishedBills.map((b) => b.id),
          ),
          eq(billShares.groupMemberId, memberId),
          eq(billShares.isSelfPaid, false),
          inArray(billShares.settlementStatus, ['unpaid', 'pending_verification']),
        ),
      )
      .limit(1);

    if (openShares.length > 0) {
      throw new ConflictException({
        code: 'MEMBER_HAS_ACTIVE_BALANCE',
        message: 'Anggota masih memiliki tagihan belum lunas di grup ini.',
      });
    }
  }

  @Patch(':id/members/:memberId')
  async updateGroupMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateGroupMemberDto,
  ) {
    const actor = await this.assertGroupMember(id, user.id);
    if (actor.role !== 'owner') {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pemilik grup yang dapat mengubah nama anggota.',
      });
    }

    const normalized = normalizeDisplayName(dto.displayName);
    if (normalized.length < 2 || normalized.length > 40) {
      throw new BadRequestException({
        code: 'INVALID_DISPLAY_NAME',
        message: 'Nama harus antara 2 sampai 40 karakter.',
      });
    }

    const activeMembers = await this.db
      .select({ id: groupMembers.id, displayName: groupMembers.displayName })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, id), isNull(groupMembers.leftAt)));

    const target = activeMembers.find((m) => m.id === memberId);
    if (!target) {
      throw new NotFoundException({
        code: 'MEMBER_NOT_FOUND',
        message: 'Anggota tidak ditemukan di grup ini.',
      });
    }

    const lower = normalized.toLowerCase();
    if (activeMembers.some((m) => m.id !== memberId && m.displayName.trim().toLowerCase() === lower)) {
      throw new ConflictException({
        code: 'DUPLICATE_PARTICIPANT_NAME',
        message: 'Nama tersebut sudah dipakai anggota lain di grup ini.',
      });
    }

    const [updated] = await this.db
      .update(groupMembers)
      .set({ displayName: normalized })
      .where(and(eq(groupMembers.id, memberId), eq(groupMembers.groupId, id)))
      .returning();
    return updated;
  }

  @Delete(':id/members/:memberId')
  async removeGroupMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    const actor = await this.assertGroupMember(id, user.id);
    if (actor.role !== 'owner') {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pemilik grup yang dapat menghapus anggota.',
      });
    }

    const [target] = await this.db
      .select()
      .from(groupMembers)
      .where(and(eq(groupMembers.id, memberId), eq(groupMembers.groupId, id), isNull(groupMembers.leftAt)))
      .limit(1);
    if (!target) {
      throw new NotFoundException({
        code: 'MEMBER_NOT_FOUND',
        message: 'Anggota tidak ditemukan di grup ini.',
      });
    }
    if (target.role === 'owner') {
      throw new ConflictException({
        code: 'CANNOT_REMOVE_OWNER',
        message: 'Pemilik grup tidak dapat dihapus dari grup.',
      });
    }

    await this.assertNoOpenPublishedDebt(id, memberId);

    await this.db
      .update(groupMembers)
      .set({ leftAt: new Date() })
      .where(and(eq(groupMembers.id, memberId), eq(groupMembers.groupId, id)));
    return { ok: true };
  }

  @Post(':id/leave')
  async leaveGroup(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const actor = await this.assertGroupMember(id, user.id);
    if (actor.role === 'owner') {
      throw new ConflictException({
        code: 'OWNER_CANNOT_LEAVE',
        message: 'Pemilik grup tidak dapat keluar dari grup miliknya sendiri.',
      });
    }

    await this.assertNoOpenPublishedDebt(id, actor.id);

    await this.db
      .update(groupMembers)
      .set({ leftAt: new Date() })
      .where(and(eq(groupMembers.id, actor.id), eq(groupMembers.groupId, id)));
    return { ok: true };
  }

  @Post(':id/join-link/rotate')
  async rotateJoinLink(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const actor = await this.assertGroupMember(id, user.id);
    if (actor.role !== 'owner') {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pemilik grup yang dapat memperbarui tautan undangan.',
      });
    }
    const joinToken = generateSecureToken(24);
    await this.db
      .update(groups)
      .set({ joinTokenHash: sha256Hex(joinToken) })
      .where(eq(groups.id, id));
    return { joinToken };
  }

  @Post('join')
  async joinByToken(@CurrentUser() user: AuthUser, @Body() dto: JoinGroupDto) {
    const profile = await this.ensureProfileExists(user);
    const tokenHash = sha256Hex(dto.joinToken.trim());
    const [group] = await this.db
      .select()
      .from(groups)
      .where(eq(groups.joinTokenHash, tokenHash))
      .limit(1);
    if (!group) {
      throw new NotFoundException({
        code: 'INVALID_JOIN_TOKEN',
        message: 'Tautan undangan grup tidak valid.',
      });
    }

    const [existing] = await this.db
      .select()
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, user.id)))
      .limit(1);
    if (existing) {
      if (existing.leftAt) {
        const [rejoined] = await this.db
          .update(groupMembers)
          .set({ leftAt: null })
          .where(eq(groupMembers.id, existing.id))
          .returning();
        return { group, member: rejoined };
      }
      return { group, member: existing };
    }

    const [member] = await this.db
      .insert(groupMembers)
      .values({
        groupId: group.id,
        userId: user.id,
        displayName: profile.displayName.slice(0, 40),
        role: 'member',
      })
      .returning();
    return { group, member };
  }

  @Get(':id/balances')
  async getGroupBalances(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const actor = await this.assertGroupMember(id, user.id);

    // Only published bills affect net group balances (draft, claiming, settled, cancelled ignored).
    const [members, activeBills] = await Promise.all([
      this.db
        .select({ id: groupMembers.id, displayName: groupMembers.displayName })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, id), isNull(groupMembers.leftAt))),
      this.db
        .select({ id: bills.id, payerMemberId: bills.payerMemberId })
        .from(bills)
        .where(and(eq(bills.groupId, id), eq(bills.status, 'published'), isNull(bills.deletedAt))),
    ]);

    const netMap = new Map<string, bigint>();
    const directPairMap = new Map<string, bigint>();
    for (const m of members) netMap.set(m.id, 0n);

    if (activeBills.length > 0) {
      const billPayer = new Map(activeBills.map((b) => [b.id, b.payerMemberId]));
      const shares = await this.db
        .select()
        .from(billShares)
        .where(
          and(
            inArray(
              billShares.billId,
              activeBills.map((b) => b.id),
            ),
            inArray(billShares.settlementStatus, ['unpaid', 'pending_verification']),
          ),
        );

      for (const share of shares) {
        if (share.isSelfPaid) continue;
        const payerId = billPayer.get(share.billId);
        if (!payerId || payerId === share.groupMemberId) continue;
        netMap.set(share.groupMemberId, (netMap.get(share.groupMemberId) ?? 0n) - share.amountMinor);
        netMap.set(payerId, (netMap.get(payerId) ?? 0n) + share.amountMinor);
        const pairKey = `${share.groupMemberId}:${payerId}`;
        directPairMap.set(pairKey, (directPairMap.get(pairKey) ?? 0n) + share.amountMinor);
      }
    }

    const memberNameMap = new Map(members.map((m) => [m.id, m.displayName]));
    const balances = Array.from(netMap.entries()).map(([memberId, netMinor]) => ({
      memberId,
      displayName: memberNameMap.get(memberId) ?? 'Peserta',
      netMinor,
    }));

    const totalCheck = balances.reduce((acc, b) => acc + b.netMinor, 0n);
    if (totalCheck !== 0n) {
      throw new BadRequestException({
        code: 'BALANCE_INCONSISTENT',
        message: 'Saldo grup tidak seimbang.',
      });
    }

    const transfers = simplifyGroupDebts(
      balances.map((b) => ({ memberId: b.memberId, netMinor: b.netMinor })),
    );

    return {
      currentMemberId: actor.id,
      isOwner: actor.role === 'owner',
      balances: balances.map((b) => ({
        memberId: b.memberId,
        displayName: b.displayName,
        netMinor: b.netMinor.toString(10),
      })),
      simplifiedTransfers: transfers.map((t) => {
        const directMinor = directPairMap.get(`${t.fromMemberId}:${t.toMemberId}`) ?? 0n;
        return {
          fromMemberId: t.fromMemberId,
          fromDisplayName: memberNameMap.get(t.fromMemberId) ?? 'Peserta',
          toMemberId: t.toMemberId,
          toDisplayName: memberNameMap.get(t.toMemberId) ?? 'Peserta',
          amountMinor: t.amountMinor.toString(10),
          directSettleableMinor: directMinor.toString(10),
          canSettleDirect:
            directMinor > 0n && (actor.role === 'owner' || actor.id === t.toMemberId),
        };
      }),
    };
  }

  @Post(':id/settle-up')
  async settleDirectDebt(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SettleUpDto,
  ) {
    const actor = await this.assertGroupMember(id, user.id);
    if (dto.fromMemberId === dto.toMemberId) {
      throw new BadRequestException({
        code: 'INVALID_SETTLE_PAIR',
        message: 'Pembayar dan penerima harus berbeda.',
      });
    }
    if (actor.role !== 'owner' && actor.id !== dto.toMemberId) {
      throw new ForbiddenException({
        code: 'SETTLE_FORBIDDEN',
        message: 'Hanya pemilik grup atau penerima dana yang dapat menandai lunas.',
      });
    }

    return this.db.transaction(async (tx) => {
      const targetBills = await tx
        .select({ id: bills.id })
        .from(bills)
        .where(
          and(
            eq(bills.groupId, id),
            eq(bills.payerMemberId, dto.toMemberId),
            eq(bills.status, 'published'),
            isNull(bills.deletedAt),
          ),
        );

      if (targetBills.length === 0) {
        throw new BadRequestException({
          code: 'NO_DIRECT_SHARES',
          message: 'Tidak ada tagihan langsung antara kedua peserta ini.',
        });
      }

      const billIds = targetBills.map((b) => b.id);
      const matchingShares = await tx
        .select()
        .from(billShares)
        .where(
          and(
            inArray(billShares.billId, billIds),
            eq(billShares.groupMemberId, dto.fromMemberId),
            eq(billShares.isSelfPaid, false),
            inArray(billShares.settlementStatus, ['unpaid', 'pending_verification']),
          ),
        );

      if (matchingShares.length === 0) {
        throw new BadRequestException({
          code: 'NO_DIRECT_SHARES',
          message: 'Tidak ada bagian tagihan belum lunas langsung antara kedua peserta ini.',
        });
      }

      const now = new Date();
      let totalSettledMinor = 0n;
      const touchedBillIds = new Set<string>();

      for (const share of matchingShares) {
        await tx
          .update(billShares)
          .set({
            settlementStatus: 'paid',
            verifiedAt: now,
            verifiedBy: user.id,
            rejectionReason: null,
          })
          .where(eq(billShares.id, share.id));
        totalSettledMinor += share.amountMinor;
        touchedBillIds.add(share.billId);
      }

      let settledBillsCount = 0;
      for (const billId of touchedBillIds) {
        const remaining = await tx
          .select({ settlementStatus: billShares.settlementStatus })
          .from(billShares)
          .where(eq(billShares.billId, billId));
        const allPaid = remaining.every((s) => s.settlementStatus === 'paid');
        if (allPaid) {
          await tx
            .update(bills)
            .set({ status: 'settled', settledAt: now, updatedAt: now })
            .where(eq(bills.id, billId));
          settledBillsCount += 1;
        }
        await tx.insert(billAuditLogs).values({
          billId,
          actorUserId: user.id,
          actorLabel: actor.displayName,
          action: 'share_settled_in_group',
          payloadDiff: {
            fromMemberId: dto.fromMemberId,
            toMemberId: dto.toMemberId,
            allPaid,
          },
        });
      }

      return {
        settledSharesCount: matchingShares.length,
        settledBillsCount,
        totalSettledMinor: totalSettledMinor.toString(10),
      };
    });
  }

  @Get(':id/export.csv')
  async exportGroupCsv(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    await this.assertGroupMember(id, user.id);

    const [[group], members, groupBills] = await Promise.all([
      this.db
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(eq(groups.id, id))
        .limit(1),
      this.db
        .select({ id: groupMembers.id, displayName: groupMembers.displayName })
        .from(groupMembers)
        .where(eq(groupMembers.groupId, id)),
      this.db
        .select()
        .from(bills)
        .where(and(eq(bills.groupId, id), isNull(bills.deletedAt)))
        .orderBy(desc(bills.billDate), desc(bills.createdAt)),
    ]);
    if (!group) {
      throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: 'Grup tidak ditemukan.' });
    }

    const memberName = new Map(members.map((m) => [m.id, m.displayName]));
    const sharesByBill = new Map<
      string,
      Array<{ groupMemberId: string; settlementStatus: string; amountMinor: bigint }>
    >();

    if (groupBills.length > 0) {
      const shareRows = await this.db
        .select({
          billId: billShares.billId,
          groupMemberId: billShares.groupMemberId,
          settlementStatus: billShares.settlementStatus,
          amountMinor: billShares.amountMinor,
        })
        .from(billShares)
        .where(
          inArray(
            billShares.billId,
            groupBills.map((b) => b.id),
          ),
        );
      for (const s of shareRows) {
        const list = sharesByBill.get(s.billId) ?? [];
        list.push(s);
        sharesByBill.set(s.billId, list);
      }
    }

    const header = [
      'Tanggal',
      'Judul',
      'Kategori',
      'Status',
      'Pembayar',
      'Total Tagihan (Rp)',
      'Peserta',
      'Status Bayar',
      'Nominal Bagian (Rp)',
      'Catatan',
    ].join(',');

    const lines = [header];
    for (const bill of groupBills) {
      const shares = sharesByBill.get(bill.id) ?? [];
      if (shares.length === 0) {
        lines.push(
          [
            bill.billDate,
            bill.title,
            bill.category ?? '',
            bill.status,
            memberName.get(bill.payerMemberId) ?? '',
            bill.grandTotalMinor.toString(10),
            '',
            '',
            '',
            bill.note ?? '',
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      } else {
        for (const share of shares) {
          lines.push(
            [
              bill.billDate,
              bill.title,
              bill.category ?? '',
              bill.status,
              memberName.get(bill.payerMemberId) ?? '',
              bill.grandTotalMinor.toString(10),
              memberName.get(share.groupMemberId) ?? '',
              share.settlementStatus,
              share.amountMinor.toString(10),
              bill.note ?? '',
            ]
              .map(escapeCsvCell)
              .join(','),
          );
        }
      }
    }

    const safeSlug = group.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    const filename = `bagiin-${safeSlug || 'grup'}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(`\uFEFF${lines.join('\r\n')}`);
  }
}
