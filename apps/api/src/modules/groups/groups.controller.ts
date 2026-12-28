import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Length } from 'class-validator';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { AuthUser, CurrentUser, SupabaseJwksGuard } from '../../common/auth.guard.js';
import {
  generateSecureToken,
  normalizeDisplayName,
  sha256Hex,
} from '../../common/crypto.js';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';
import { bills, billShares, groupMembers, groups, profiles } from '../../db/schema.js';
import { simplifyGroupDebts } from '../calculator/calculator.service.js';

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
  async getGroup(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.assertGroupMember(id, user.id);
    const [group] = await this.db.select().from(groups).where(eq(groups.id, id)).limit(1);
    if (!group) {
      throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: 'Grup tidak ditemukan.' });
    }
    const [members, groupBills] = await Promise.all([
      this.db
        .select()
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, id), isNull(groupMembers.leftAt))),
      this.db
        .select({
          id: bills.id,
          title: bills.title,
          billDate: bills.billDate,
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
        .where(and(eq(bills.groupId, id), isNull(bills.deletedAt)))
        .orderBy(desc(bills.createdAt)),
    ]);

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
    await this.assertGroupMember(id, user.id);

    const members = await this.db
      .select({ id: groupMembers.id, displayName: groupMembers.displayName })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, id), isNull(groupMembers.leftAt)));

    // Only published bills affect net group balances (draft, claiming, settled, cancelled ignored).
    const activeBills = await this.db
      .select({ id: bills.id, payerMemberId: bills.payerMemberId })
      .from(bills)
      .where(and(eq(bills.groupId, id), eq(bills.status, 'published'), isNull(bills.deletedAt)));

    const netMap = new Map<string, bigint>();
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
      balances: balances.map((b) => ({
        memberId: b.memberId,
        displayName: b.displayName,
        netMinor: b.netMinor.toString(10),
      })),
      simplifiedTransfers: transfers.map((t) => ({
        fromMemberId: t.fromMemberId,
        fromDisplayName: memberNameMap.get(t.fromMemberId) ?? 'Peserta',
        toMemberId: t.toMemberId,
        toDisplayName: memberNameMap.get(t.toMemberId) ?? 'Peserta',
        amountMinor: t.amountMinor.toString(10),
      })),
    };
  }
}
