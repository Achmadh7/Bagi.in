import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { normalizeDisplayName, sha256Hex } from '../../common/crypto.js';
import { IdempotencyService } from '../../common/idempotency.service.js';
import { enforceRateLimit } from '../../common/rate-limit.js';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';
import {
  billAuditLogs,
  billItemAssignments,
  billItems,
  bills,
  billShareLinks,
  billShares,
  groupMembers,
  paymentMethods,
} from '../../db/schema.js';
import { calculateBill } from '../calculator/calculator.service.js';
import { FcmService } from '../notifications/fcm.service.js';
import { SupabaseStorageService } from '../storage/supabase-storage.service.js';

const MAX_PARTICIPANTS_PER_BILL = 50;

export class GuestJoinDto {
  @ApiProperty({ example: 'Dimas' })
  @IsString()
  @Length(2, 40)
  displayName!: string;
}

export class ClaimItemDto {
  @ApiProperty()
  @IsString()
  groupMemberId!: string;

  @ApiProperty({ example: 1, minimum: 0, description: '0 removes claim' })
  @IsInt()
  @Min(0)
  @Max(999)
  sharesCount!: number;
}

export class GuestProofUploadDto {
  @ApiProperty({ enum: ['image/jpeg', 'image/png', 'image/webp'] })
  @IsIn(['image/jpeg', 'image/png', 'image/webp'])
  mimeType!: string;

  @ApiProperty({ required: false, maximum: 5242880 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5_242_880)
  sizeBytes?: number;
}

export class ClaimPaymentDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  proofStoragePath?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 60)
  claimedByLabel?: string;
}

@ApiTags('public-share')
@Controller('public/bills')
export class PublicShareController {
  constructor(
    @Inject(DB_TOKEN) private readonly db: Database,
    private readonly storage: SupabaseStorageService,
    private readonly idempotency: IdempotencyService,
    private readonly fcm: FcmService,
  ) {}

  private clientKey(req: Request, tokenHash: string): string {
    const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ?? req.ip ?? 'unknown';
    return `${ip}:${tokenHash.slice(0, 12)}`;
  }

  private async resolveActiveLink(token: string) {
    const tokenHash = sha256Hex(token.trim());
    const [link] = await this.db
      .select()
      .from(billShareLinks)
      .where(and(eq(billShareLinks.tokenHash, tokenHash), isNull(billShareLinks.revokedAt)))
      .limit(1);

    if (!link) {
      throw new NotFoundException({
        code: 'INVALID_SHARE_LINK',
        message: 'Tautan tagihan tidak valid atau sudah dicabut.',
      });
    }
    if (link.expiresAt && link.expiresAt.getTime() < Date.now()) {
      throw new NotFoundException({
        code: 'EXPIRED_SHARE_LINK',
        message: 'Tautan tagihan sudah kedaluwarsa.',
      });
    }

    const [bill] = await this.db
      .select()
      .from(bills)
      .where(and(eq(bills.id, link.billId), isNull(bills.deletedAt)))
      .limit(1);

    if (!bill) {
      throw new NotFoundException({
        code: 'INVALID_SHARE_LINK',
        message: 'Tautan tagihan tidak ditemukan.',
      });
    }
    return { link, bill, tokenHash };
  }

  @Get(':token/meta')
  async getPublicBillMeta(
    @Req() req: Request,
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokenHash = sha256Hex(token.trim());
    enforceRateLimit(`meta:${this.clientKey(req, tokenHash)}`, 120, 60_000);
    const [row] = await this.db
      .select({
        title: bills.title,
        status: bills.status,
        expiresAt: billShareLinks.expiresAt,
      })
      .from(billShareLinks)
      .innerJoin(bills, eq(bills.id, billShareLinks.billId))
      .where(
        and(
          eq(billShareLinks.tokenHash, tokenHash),
          isNull(billShareLinks.revokedAt),
          isNull(bills.deletedAt),
        ),
      )
      .limit(1);

    if (!row || (row.expiresAt && row.expiresAt.getTime() < Date.now())) {
      throw new NotFoundException({
        code: 'INVALID_SHARE_LINK',
        message: 'Tautan tagihan tidak valid atau sudah dicabut.',
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    return { title: row.title, status: row.status };
  }

  @Get(':token')
  async getPublicBill(@Req() req: Request, @Param('token') token: string) {
    const { link, bill, tokenHash } = await this.resolveActiveLink(token);
    enforceRateLimit(`read:${this.clientKey(req, tokenHash)}`, 90, 60_000);

    const [members, items, shares, payerMember] = await Promise.all([
      this.db
        .select({
          id: groupMembers.id,
          displayName: groupMembers.displayName,
        })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, bill.groupId), isNull(groupMembers.leftAt)))
        .orderBy(asc(groupMembers.joinedAt)),
      this.db
        .select()
        .from(billItems)
        .where(eq(billItems.billId, bill.id))
        .orderBy(asc(billItems.sortOrder)),
      this.db
        .select({
          id: billShares.id,
          groupMemberId: billShares.groupMemberId,
          amountMinor: billShares.amountMinor,
          isSelfPaid: billShares.isSelfPaid,
          settlementStatus: billShares.settlementStatus,
          proofStoragePath: billShares.proofStoragePath,
          proofDeletedAt: billShares.proofDeletedAt,
          rejectionReason: billShares.rejectionReason,
        })
        .from(billShares)
        .where(eq(billShares.billId, bill.id)),
      this.db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(eq(groupMembers.id, bill.payerMemberId))
        .limit(1),
    ]);

    const [assignments, receiptUrl, payerPaymentMethods] = await Promise.all([
      items.length > 0
        ? this.db
            .select()
            .from(billItemAssignments)
            .where(
              inArray(
                billItemAssignments.billItemId,
                items.map((i) => i.id),
              ),
            )
        : Promise.resolve([]),
      bill.receiptStoragePath
        ? this.storage.createSignedReadUrl('receipts', bill.receiptStoragePath)
        : Promise.resolve(null),
      // Account numbers and QRIS codes are exposed ONLY while bill status is 'published'.
      bill.status === 'published' && payerMember[0]?.userId
        ? this.db
            .select()
            .from(paymentMethods)
            .where(eq(paymentMethods.userId, payerMember[0].userId))
            .then(async (methods) => {
              const qrisPaths = methods
                .map((m) => m.qrisStoragePath)
                .filter((p): p is string => Boolean(p));
              const qrisUrlMap = await this.storage.createSignedReadUrls('qris-codes', qrisPaths);
              return methods.map((m) => ({
                id: m.id,
                type: m.type,
                providerName: m.providerName,
                accountNumber: m.accountNumber,
                accountHolder: m.accountHolder,
                isDefault: m.isDefault,
                qrisUrl: m.qrisStoragePath ? (qrisUrlMap.get(m.qrisStoragePath) ?? null) : null,
              }));
            })
        : Promise.resolve([] as Record<string, unknown>[]),
    ]);

    let estimate = null;
    if (bill.status === 'claiming' && bill.splitMode === 'itemized' && items.length > 0) {
      const calc = calculateBill({
        splitMode: 'itemized',
        participantMemberIds: members.map((m) => m.id),
        payerMemberId: bill.payerMemberId,
        discountMinor: bill.discountMinor,
        serviceChargeMinor: bill.serviceChargeMinor,
        taxMinor: bill.taxMinor,
        taxIncludesService: bill.taxIncludesService,
        discountBeforeTax: bill.discountBeforeTax,
        requireFullyClaimed: false,
        items: items.map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          totalPriceMinor: item.totalPriceMinor,
          claimMode: item.claimMode as 'shared' | 'per_unit',
          assignments: assignments
            .filter((a) => a.billItemId === item.id)
            .map((a) => ({ groupMemberId: a.groupMemberId, sharesCount: a.sharesCount })),
        })),
      });
      estimate = {
        isEstimate: true,
        unclaimedTotalMinor: calc.unclaimedTotalMinor.toString(10),
        unclaimedItems: calc.unclaimedItems.map((u) => ({
          ...u,
          unclaimedMinor: u.unclaimedMinor.toString(10),
        })),
        shares: calc.shares.map((s) => ({
          groupMemberId: s.groupMemberId,
          subtotalMinor: s.subtotalMinor.toString(10),
          discountMinor: s.discountMinor.toString(10),
          serviceChargeMinor: s.serviceChargeMinor.toString(10),
          taxMinor: s.taxMinor.toString(10),
          amountMinor: s.amountMinor.toString(10),
          isSelfPaid: s.isSelfPaid,
        })),
      };
    }

    return {
      bill: {
        title: bill.title,
        billDate: bill.billDate,
        currency: bill.currency,
        splitMode: bill.splitMode,
        status: bill.status,
        allowGuestJoin: bill.allowGuestJoin,
        allowGuestClaimItems: link.allowGuestClaimItems,
        allowGuestClaimPayment: link.allowGuestClaimPayment,
        payerMemberId: bill.payerMemberId,
        subtotalMinor: bill.subtotalMinor.toString(10),
        discountMinor: bill.discountMinor.toString(10),
        serviceChargeMinor: bill.serviceChargeMinor.toString(10),
        taxMinor: bill.taxMinor.toString(10),
        roundingMinor: bill.roundingMinor.toString(10),
        grandTotalMinor: bill.grandTotalMinor.toString(10),
        receiptUrl,
        receiptExpired: Boolean(bill.receiptDeletedAt),
      },
      members,
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor.toString(10),
        totalPriceMinor: item.totalPriceMinor.toString(10),
        claimMode: item.claimMode,
        assignments: assignments
          .filter((a) => a.billItemId === item.id)
          .map((a) => ({
            groupMemberId: a.groupMemberId,
            sharesCount: a.sharesCount,
          })),
      })),
      shares: shares.map((s) => ({
        id: s.id,
        groupMemberId: s.groupMemberId,
        amountMinor: s.amountMinor.toString(10),
        isSelfPaid: s.isSelfPaid,
        settlementStatus: s.settlementStatus,
        hasProof: Boolean(s.proofStoragePath),
        proofExpired: Boolean(s.proofDeletedAt),
        rejectionReason: s.rejectionReason,
      })),
      estimate,
      payerPaymentMethods,
    };
  }

  @Post(':token/guest-join')
  async guestJoin(
    @Req() req: Request,
    @Param('token') token: string,
    @Body() dto: GuestJoinDto,
  ) {
    const { bill, tokenHash } = await this.resolveActiveLink(token);
    enforceRateLimit(`join:${this.clientKey(req, tokenHash)}`, 20, 60_000);

    const normalized = normalizeDisplayName(dto.displayName);
    if (normalized.length < 2 || normalized.length > 40) {
      throw new BadRequestException({
        code: 'INVALID_DISPLAY_NAME',
        message: 'Nama harus antara 2 sampai 40 karakter.',
      });
    }

    return this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(bills).where(eq(bills.id, bill.id)).for('update');
      if (locked.status !== 'claiming') {
        throw new ConflictException({
          code: 'BILL_LOCKED',
          message: 'Bill tidak lagi menerima penambahan nama baru.',
        });
      }
      if (!locked.allowGuestJoin) {
        throw new ForbiddenException({
          code: 'GUEST_JOIN_DISABLED',
          message: 'Penambahan nama mandiri dinonaktifkan oleh pembuat bill.',
        });
      }

      const activeMembers = await tx
        .select({ id: groupMembers.id, displayName: groupMembers.displayName })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, locked.groupId), isNull(groupMembers.leftAt)));

      if (activeMembers.length >= MAX_PARTICIPANTS_PER_BILL) {
        throw new ConflictException({
          code: 'MAX_PARTICIPANTS_REACHED',
          message: `Jumlah peserta maksimal (${MAX_PARTICIPANTS_PER_BILL}) sudah tercapai.`,
        });
      }

      const lower = normalized.toLowerCase();
      if (activeMembers.some((m) => m.displayName.trim().toLowerCase() === lower)) {
        throw new ConflictException({
          code: 'DUPLICATE_PARTICIPANT_NAME',
          message: 'Nama ini sudah ada di daftar peserta. Pilih namamu atau tambahkan inisial.',
        });
      }

      const [member] = await tx
        .insert(groupMembers)
        .values({
          groupId: locked.groupId,
          userId: null,
          displayName: normalized,
          role: 'member',
        })
        .returning({ id: groupMembers.id, displayName: groupMembers.displayName });

      await tx.insert(billAuditLogs).values({
        billId: locked.id,
        actorUserId: null,
        actorLabel: normalized,
        action: 'guest_participant_added',
        payloadDiff: { groupMemberId: member.id, displayName: member.displayName },
      });

      return { member };
    }).then(async (res) => {
      await this.fcm.notifyUsers([bill.creatorId], {
        title: `Peserta baru: ${bill.title}`,
        body: `${res.member.displayName} menambahkan namanya ke tagihan.`,
        tag: `bill-${bill.id}`,
        url: `/bills/${bill.id}`,
        data: { type: 'guest_participant_added', billId: bill.id },
      });
      return res;
    });
  }

  @Put(':token/items/:itemId/claim')
  async claimItem(
    @Req() req: Request,
    @Param('token') token: string,
    @Param('itemId') itemId: string,
    @Body() dto: ClaimItemDto,
  ) {
    const { link, bill, tokenHash } = await this.resolveActiveLink(token);
    enforceRateLimit(`claim:${this.clientKey(req, tokenHash)}`, 60, 60_000);

    return this.db.transaction(async (tx) => {
      // Serialize concurrent claims on the same bill to prevent over-claiming per_unit items.
      const [locked] = await tx.select().from(bills).where(eq(bills.id, bill.id)).for('update');
      if (locked.status !== 'claiming') {
        throw new ConflictException({
          code: 'BILL_LOCKED',
          message: 'Klaim item sudah dikunci oleh pembuat bill.',
        });
      }
      if (!link.allowGuestClaimItems) {
        throw new ForbiddenException({
          code: 'GUEST_CLAIM_DISABLED',
          message: 'Klaim item melalui tautan dinonaktifkan.',
        });
      }

      const [item] = await tx
        .select()
        .from(billItems)
        .where(and(eq(billItems.id, itemId), eq(billItems.billId, locked.id)))
        .limit(1);
      if (!item) {
        throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Item tidak ditemukan.' });
      }

      const [member] = await tx
        .select({ id: groupMembers.id, displayName: groupMembers.displayName })
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.id, dto.groupMemberId),
            eq(groupMembers.groupId, locked.groupId),
            isNull(groupMembers.leftAt),
          ),
        )
        .limit(1);
      if (!member) {
        throw new BadRequestException({
          code: 'INVALID_PARTICIPANT',
          message: 'Peserta tidak ditemukan pada bill ini.',
        });
      }

      if (dto.sharesCount === 0) {
        await tx
          .delete(billItemAssignments)
          .where(
            and(
              eq(billItemAssignments.billItemId, item.id),
              eq(billItemAssignments.groupMemberId, member.id),
            ),
          );
        await tx.insert(billAuditLogs).values({
          billId: locked.id,
          actorUserId: null,
          actorLabel: member.displayName,
          action: 'item_unclaimed',
          payloadDiff: { itemId: item.id, itemName: item.name },
        });
        return { ok: true, sharesCount: 0 };
      }

      if (item.claimMode === 'per_unit') {
        const [{ otherUnits }] = await tx
          .select({
            otherUnits: sql<number>`COALESCE(SUM(${billItemAssignments.sharesCount}), 0)::int`,
          })
          .from(billItemAssignments)
          .where(
            and(
              eq(billItemAssignments.billItemId, item.id),
              sql`${billItemAssignments.groupMemberId} <> ${member.id}`,
            ),
          );
        if (otherUnits + dto.sharesCount > item.quantity) {
          throw new ConflictException({
            code: 'ITEM_OVER_CLAIMED',
            message: `Jumlah klaim melebihi sisa unit tersedia (tersisa ${Math.max(0, item.quantity - otherUnits)}).`,
          });
        }
      }

      await tx
        .insert(billItemAssignments)
        .values({
          billItemId: item.id,
          groupMemberId: member.id,
          sharesCount: dto.sharesCount,
          source: 'guest',
          updatedByLabel: member.displayName,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [billItemAssignments.billItemId, billItemAssignments.groupMemberId],
          set: {
            sharesCount: dto.sharesCount,
            source: 'guest',
            updatedByLabel: member.displayName,
            updatedAt: new Date(),
          },
        });

      await tx.insert(billAuditLogs).values({
        billId: locked.id,
        actorUserId: null,
        actorLabel: member.displayName,
        action: 'item_claimed',
        payloadDiff: { itemId: item.id, itemName: item.name, sharesCount: dto.sharesCount },
      });

      return { ok: true, sharesCount: dto.sharesCount, actorName: member.displayName, itemName: item.name };
    }).then(async (res) => {
      if ('actorName' in res && res.sharesCount > 0) {
        await this.fcm.notifyUsers([bill.creatorId], {
          title: `Klaim item: ${bill.title}`,
          body: `${res.actorName} mengklaim ${res.itemName}.`,
          tag: `bill-${bill.id}`,
          url: `/bills/${bill.id}`,
          data: { type: 'item_claimed', billId: bill.id },
        });
      }
      return { ok: res.ok, sharesCount: res.sharesCount };
    });
  }

  @Post(':token/proof-upload-url')
  async createGuestProofUploadUrl(
    @Req() req: Request,
    @Param('token') token: string,
    @Body() dto: GuestProofUploadDto,
  ) {
    const { link, bill, tokenHash } = await this.resolveActiveLink(token);
    enforceRateLimit(`proof:${this.clientKey(req, tokenHash)}`, 15, 60_000);

    if (bill.status !== 'published') {
      throw new ConflictException({
        code: 'BILL_NOT_PUBLISHED',
        message: 'Bukti transfer hanya dapat diunggah setelah tagihan dikunci.',
      });
    }
    if (!link.allowGuestClaimPayment) {
      throw new ForbiddenException({
        code: 'GUEST_PAYMENT_DISABLED',
        message: 'Klaim pembayaran melalui tautan dinonaktifkan.',
      });
    }
    return this.storage.createSignedUploadUrl(
      'payment-proofs',
      `bills/${bill.id}`,
      dto.mimeType,
      dto.sizeBytes,
    );
  }

  @Post(':token/shares/:shareId/claim-payment')
  async claimPayment(
    @Req() req: Request,
    @Param('token') token: string,
    @Param('shareId') shareId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: ClaimPaymentDto,
  ) {
    const { link, bill, tokenHash } = await this.resolveActiveLink(token);
    enforceRateLimit(`pay:${this.clientKey(req, tokenHash)}`, 20, 60_000);

    return this.idempotency.execute(
      idempotencyKey,
      `guest:${tokenHash.slice(0, 16)}`,
      `POST:/public/bills/claim-payment:${shareId}`,
      dto,
      async () => {
        if (bill.status !== 'published') {
          throw new ConflictException({
            code: 'BILL_NOT_PUBLISHED',
            message: 'Pembayaran hanya dapat ditandai pada tagihan berstatus published.',
          });
        }
        if (!link.allowGuestClaimPayment) {
          throw new ForbiddenException({
            code: 'GUEST_PAYMENT_DISABLED',
            message: 'Klaim pembayaran melalui tautan dinonaktifkan.',
          });
        }
        if (dto.proofStoragePath) {
          this.storage.assertOwnedPath('payment-proofs', dto.proofStoragePath, `bills/${bill.id}`);
        }

        const body = await this.db.transaction(async (tx) => {
          const [share] = await tx
            .select()
            .from(billShares)
            .where(and(eq(billShares.id, shareId), eq(billShares.billId, bill.id)))
            .limit(1);
          if (!share) {
            throw new NotFoundException({
              code: 'SHARE_NOT_FOUND',
              message: 'Porsi peserta tidak ditemukan.',
            });
          }
          if (share.settlementStatus === 'paid') {
            throw new ConflictException({
              code: 'ALREADY_PAID',
              message: 'Porsi ini sudah dikonfirmasi lunas.',
            });
          }
          const actorLabel = normalizeDisplayName(dto.claimedByLabel ?? 'Tamu');
          await tx
            .update(billShares)
            .set({
              settlementStatus: 'pending_verification',
              proofStoragePath: dto.proofStoragePath ?? share.proofStoragePath,
              paidClaimedAt: new Date(),
              claimedByLabel: actorLabel,
              rejectionReason: null,
            })
            .where(eq(billShares.id, share.id));

          await tx.insert(billAuditLogs).values({
            billId: bill.id,
            actorUserId: null,
            actorLabel,
            action: 'payment_claimed',
            payloadDiff: { shareId: share.id, hasProof: Boolean(dto.proofStoragePath) },
          });

          return { settlementStatus: 'pending_verification', actorLabel };
        });

        const [payer] = await this.db
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(eq(groupMembers.id, bill.payerMemberId))
          .limit(1);
        const recipients = [bill.creatorId, ...(payer?.userId ? [payer.userId] : [])];
        await this.fcm.notifyUsers(recipients, {
          title: `Konfirmasi bayar: ${bill.title}`,
          body: `${body.actorLabel} menandai sudah bayar. Ketuk untuk verifikasi.`,
          tag: `bill-${bill.id}`,
          url: `/bills/${bill.id}`,
          data: { type: 'payment_claimed', billId: bill.id },
        });

        return { status: 200, body: { settlementStatus: body.settlementStatus } };
      },
    );
  }
}
