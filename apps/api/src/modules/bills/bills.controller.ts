import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuthUser, CurrentUser, SupabaseJwksGuard } from '../../common/auth.guard.js';
import { generateSecureToken, parseBigIntMinor, sha256Hex } from '../../common/crypto.js';
import { IdempotencyService } from '../../common/idempotency.service.js';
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
  groups,
  paymentMethods,
} from '../../db/schema.js';
import { calculateBill } from '../calculator/calculator.service.js';
import { FcmService } from '../notifications/fcm.service.js';
import { SupabaseStorageService } from '../storage/supabase-storage.service.js';
import {
  CreateBillDto,
  LockClaimsDto,
  RejectPaymentDto,
  ReopenClaimingDto,
  RotateShareLinkDto,
  UpdateBillDto,
} from './bills.dto.js';

@ApiTags('bills')
@ApiBearerAuth()
@UseGuards(SupabaseJwksGuard)
@Controller('bills')
export class BillsController {
  constructor(
    @Inject(DB_TOKEN) private readonly db: Database,
    private readonly storage: SupabaseStorageService,
    private readonly idempotency: IdempotencyService,
    private readonly fcm: FcmService,
  ) {}

  private async getActorContext(billId: string, userId: string) {
    const [bill] = await this.db
      .select()
      .from(bills)
      .where(and(eq(bills.id, billId), isNull(bills.deletedAt)))
      .limit(1);
    if (!bill) {
      throw new NotFoundException({ code: 'BILL_NOT_FOUND', message: 'Bill tidak ditemukan.' });
    }
    const [memberRows, groupRows] = await Promise.all([
      this.db
        .select()
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, bill.groupId),
            eq(groupMembers.userId, userId),
            isNull(groupMembers.leftAt),
          ),
        )
        .limit(1),
      this.db.select().from(groups).where(eq(groups.id, bill.groupId)).limit(1),
    ]);
    const member = memberRows[0];
    if (!member) {
      throw new ForbiddenException({
        code: 'BILL_ACCESS_DENIED',
        message: 'Anda tidak memiliki akses ke bill ini.',
      });
    }
    const group = groupRows[0];
    const isOwnerOrCreator = bill.creatorId === userId || group?.ownerId === userId;
    const isPayer = bill.payerMemberId === member.id;
    return { bill, member, isOwnerOrCreator, isPayer };
  }

  @Post()
  async createBill(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateBillDto,
  ) {
    return this.idempotency.execute(idempotencyKey, user.id, 'POST:/bills', dto, async () => {
      const [actorMember] = await this.db
        .select()
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, dto.groupId),
            eq(groupMembers.userId, user.id),
            isNull(groupMembers.leftAt),
          ),
        )
        .limit(1);
      if (!actorMember) {
        throw new ForbiddenException({
          code: 'GROUP_ACCESS_DENIED',
          message: 'Anda bukan anggota grup ini.',
        });
      }

      if (dto.receiptStoragePath) {
        this.storage.assertOwnedPath('receipts', dto.receiptStoragePath, `users/${user.id}`);
      }

      const validMembers = await this.db
        .select({ id: groupMembers.id })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, dto.groupId), isNull(groupMembers.leftAt)));
      const memberIdSet = new Set(validMembers.map((m) => m.id));
      if (!memberIdSet.has(dto.payerMemberId)) {
        throw new BadRequestException({
          code: 'INVALID_PAYER',
          message: 'Pembayar harus berasal dari anggota grup aktif.',
        });
      }
      for (const pid of dto.participantMemberIds) {
        if (!memberIdSet.has(pid)) {
          throw new BadRequestException({
            code: 'INVALID_PARTICIPANT',
            message: 'Peserta bill harus berasal dari anggota grup aktif.',
          });
        }
      }

      const preparedItems = (dto.items ?? []).map((item, idx) => ({
        id: item.id ?? randomUUID(),
        name: item.name.trim(),
        quantity: item.quantity,
        unitPriceMinor: parseBigIntMinor(item.unitPriceMinor, 'unitPriceMinor'),
        totalPriceMinor: parseBigIntMinor(item.totalPriceMinor, 'totalPriceMinor'),
        claimMode: item.claimMode,
        sortOrder: idx,
        assignments: (item.assignments ?? []).map((a) => ({
          groupMemberId: a.groupMemberId,
          sharesCount: a.sharesCount,
        })),
      }));

      const openClaiming = dto.splitMode === 'itemized' && Boolean(dto.allowSelfClaim);
      const shouldPublish = Boolean(dto.publishImmediately) && !openClaiming;
      const requireFullyClaimed = shouldPublish;

      const calc = calculateBill({
        splitMode: dto.splitMode,
        participantMemberIds: dto.participantMemberIds,
        payerMemberId: dto.payerMemberId,
        subtotalMinor: dto.subtotalMinor ? parseBigIntMinor(dto.subtotalMinor, 'subtotalMinor') : undefined,
        discountMinor: dto.discountMinor ? parseBigIntMinor(dto.discountMinor, 'discountMinor') : undefined,
        discountBps: dto.discountBps,
        serviceBps: dto.serviceBps,
        taxBps: dto.taxBps,
        taxIncludesService: dto.taxIncludesService,
        discountBeforeTax: dto.discountBeforeTax,
        items: preparedItems.map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          totalPriceMinor: i.totalPriceMinor,
          claimMode: i.claimMode,
          assignments: i.assignments,
        })),
        exactShares: dto.exactShares?.map((s) => ({
          groupMemberId: s.groupMemberId,
          amountMinor: parseBigIntMinor(s.amountMinor, 'amountMinor'),
        })),
        percentageShares: dto.percentageShares?.map((s) => ({
          groupMemberId: s.groupMemberId,
          bps: s.bps,
        })),
        requireFullyClaimed,
      });

      const targetStatus = openClaiming ? 'claiming' : shouldPublish ? 'published' : 'draft';
      let shareToken: string | null = null;
      if (targetStatus === 'claiming' || targetStatus === 'published') {
        shareToken = generateSecureToken(24);
      }

      const bill = await this.db.transaction(async (tx) => {
        const [insertedBill] = await tx
          .insert(bills)
          .values({
            groupId: dto.groupId,
            creatorId: user.id,
            payerMemberId: dto.payerMemberId,
            title: dto.title.trim(),
            billDate: dto.billDate,
            category: dto.category ?? null,
            note: dto.note?.trim() || null,
            splitMode: dto.splitMode,
            allowSelfClaim: openClaiming,
            allowGuestJoin: dto.allowGuestJoin ?? true,
            subtotalMinor: calc.subtotalMinor,
            discountMinor: calc.discountMinor,
            discountBps: dto.discountBps ?? 0,
            serviceBps: dto.serviceBps ?? 0,
            taxBps: dto.taxBps ?? 0,
            serviceChargeMinor: calc.serviceChargeMinor,
            taxMinor: calc.taxMinor,
            roundingMinor: calc.roundingMinor,
            grandTotalMinor: calc.grandTotalMinor,
            taxIncludesService: dto.taxIncludesService ?? true,
            discountBeforeTax: dto.discountBeforeTax ?? true,
            status: targetStatus,
            receiptStoragePath: dto.receiptStoragePath ?? null,
          })
          .returning();

        for (const item of preparedItems) {
          await tx.insert(billItems).values({
            id: item.id,
            billId: insertedBill.id,
            name: item.name,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            totalPriceMinor: item.totalPriceMinor,
            claimMode: item.claimMode,
            sortOrder: item.sortOrder,
          });
          for (const assignment of item.assignments) {
            await tx.insert(billItemAssignments).values({
              billItemId: item.id,
              groupMemberId: assignment.groupMemberId,
              sharesCount: assignment.sharesCount,
              source: 'owner',
              updatedByLabel: actorMember.displayName,
            });
          }
        }

        if (targetStatus === 'published') {
          await tx.insert(billShares).values(
            calc.shares.map((s) => ({
              billId: insertedBill.id,
              groupMemberId: s.groupMemberId,
              amountMinor: s.amountMinor,
              isSelfPaid: s.isSelfPaid,
              settlementStatus: s.isSelfPaid ? 'paid' : 'unpaid',
            })),
          );
        }

        if (shareToken) {
          await tx.insert(billShareLinks).values({
            billId: insertedBill.id,
            tokenHash: sha256Hex(shareToken),
            allowGuestClaimItems: true,
            allowGuestClaimPayment: true,
            createdBy: user.id,
          });
        }

        await tx.insert(billAuditLogs).values({
          billId: insertedBill.id,
          actorUserId: user.id,
          actorLabel: actorMember.displayName,
          action: openClaiming ? 'claiming_opened' : 'bill_created',
          payloadDiff: {
            status: targetStatus,
            splitMode: dto.splitMode,
            grandTotalMinor: calc.grandTotalMinor.toString(10),
          },
        });

        return insertedBill;
      });

      if (targetStatus === 'claiming' || targetStatus === 'published') {
        const recipients = await this.db
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(
            and(
              inArray(groupMembers.id, dto.participantMemberIds),
              isNull(groupMembers.leftAt),
            ),
          );
        const targetUserIds = recipients
          .map((r) => r.userId)
          .filter((uid): uid is string => Boolean(uid) && uid !== user.id);
        await this.fcm.notifyUsers(targetUserIds, {
          title:
            targetStatus === 'claiming'
              ? `Klaim item dibuka: ${bill.title}`
              : `Tagihan baru: ${bill.title}`,
          body:
            targetStatus === 'claiming'
              ? `${actorMember.displayName} membuka klaim item. Ketuk untuk memilih pesananmu.`
              : `${actorMember.displayName} menerbitkan tagihan baru.`,
          tag: `bill-${bill.id}`,
          url: `/bills/${bill.id}`,
          data: { type: targetStatus === 'claiming' ? 'claiming_opened' : 'bill_published', billId: bill.id },
        });
      }

      return {
        status: 201,
        body: {
          bill: {
            ...bill,
            subtotalMinor: bill.subtotalMinor.toString(10),
            discountMinor: bill.discountMinor.toString(10),
            serviceChargeMinor: bill.serviceChargeMinor.toString(10),
            taxMinor: bill.taxMinor.toString(10),
            roundingMinor: bill.roundingMinor.toString(10),
            grandTotalMinor: bill.grandTotalMinor.toString(10),
          },
          shareToken,
        },
      };
    });
  }

  @Get(':id')
  async getBill(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const { bill, isOwnerOrCreator, isPayer } = await this.getActorContext(id, user.id);

    const [members, items, shares, logs, activeLink, payerMember] = await Promise.all([
      this.db
        .select()
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, bill.groupId), isNull(groupMembers.leftAt))),
      this.db
        .select()
        .from(billItems)
        .where(eq(billItems.billId, bill.id))
        .orderBy(asc(billItems.sortOrder)),
      this.db.select().from(billShares).where(eq(billShares.billId, bill.id)),
      this.db
        .select()
        .from(billAuditLogs)
        .where(eq(billAuditLogs.billId, bill.id))
        .orderBy(desc(billAuditLogs.createdAt))
        .limit(100),
      this.db
        .select({
          id: billShareLinks.id,
          allowGuestClaimItems: billShareLinks.allowGuestClaimItems,
          allowGuestClaimPayment: billShareLinks.allowGuestClaimPayment,
          expiresAt: billShareLinks.expiresAt,
          createdAt: billShareLinks.createdAt,
        })
        .from(billShareLinks)
        .where(and(eq(billShareLinks.billId, bill.id), isNull(billShareLinks.revokedAt)))
        .limit(1),
      this.db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(eq(groupMembers.id, bill.payerMemberId))
        .limit(1),
    ]);

    const itemIds = items.map((i) => i.id);
    const proofPaths = shares
      .map((s) => s.proofStoragePath)
      .filter((p): p is string => Boolean(p));

    const [assignments, receiptUrl, proofUrlMap, payerPaymentMethods] = await Promise.all([
      itemIds.length > 0
        ? this.db
            .select()
            .from(billItemAssignments)
            .where(inArray(billItemAssignments.billItemId, itemIds))
        : Promise.resolve([]),
      bill.receiptStoragePath
        ? this.storage.createSignedReadUrl('receipts', bill.receiptStoragePath)
        : Promise.resolve(null),
      this.storage.createSignedReadUrls('payment-proofs', proofPaths),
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

    const sharesWithUrls = shares.map((s) => ({
      ...s,
      amountMinor: s.amountMinor.toString(10),
      proofUrl: s.proofStoragePath ? (proofUrlMap.get(s.proofStoragePath) ?? null) : null,
      proofExpired: Boolean(s.proofDeletedAt),
    }));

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
        ...bill,
        subtotalMinor: bill.subtotalMinor.toString(10),
        discountMinor: bill.discountMinor.toString(10),
        serviceChargeMinor: bill.serviceChargeMinor.toString(10),
        taxMinor: bill.taxMinor.toString(10),
        roundingMinor: bill.roundingMinor.toString(10),
        grandTotalMinor: bill.grandTotalMinor.toString(10),
        receiptUrl,
        receiptExpired: Boolean(bill.receiptDeletedAt),
      },
      permissions: { isOwnerOrCreator, isPayer },
      members,
      items: items.map((i) => ({
        ...i,
        unitPriceMinor: i.unitPriceMinor.toString(10),
        totalPriceMinor: i.totalPriceMinor.toString(10),
        assignments: assignments.filter((a) => a.billItemId === i.id),
      })),
      shares: sharesWithUrls,
      estimate,
      activeShareLink: activeLink[0] ?? null,
      payerPaymentMethods,
      auditLogs: logs,
    };
  }

  @Patch(':id')
  async updateBill(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateBillDto,
  ) {
    const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pembuat bill atau pemilik grup yang dapat mengubah bill.',
      });
    }
    if (dto.receiptStoragePath) {
      this.storage.assertOwnedPath('receipts', dto.receiptStoragePath, `users/${user.id}`);
    }

    return this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(bills).where(eq(bills.id, bill.id)).for('update');
      if (locked.status === 'settled' || locked.status === 'cancelled') {
        throw new ConflictException({
          code: 'BILL_NOT_EDITABLE',
          message: 'Tagihan yang sudah lunas atau dibatalkan tidak dapat diubah.',
        });
      }
      if (locked.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'Data bill sudah berubah. Muat ulang sebelum menyimpan.',
        });
      }

      const nextDiscount =
        dto.discountMinor !== undefined
          ? parseBigIntMinor(dto.discountMinor, 'discountMinor')
          : locked.discountMinor;
      const nextServiceBps = dto.serviceBps ?? locked.serviceBps;
      const nextTaxBps = dto.taxBps ?? locked.taxBps;
      const nextTaxIncludesService = dto.taxIncludesService ?? locked.taxIncludesService;
      const nextDiscountBeforeTax = dto.discountBeforeTax ?? locked.discountBeforeTax;

      const chargesChanged =
        nextDiscount !== locked.discountMinor ||
        nextServiceBps !== locked.serviceBps ||
        nextTaxBps !== locked.taxBps ||
        nextTaxIncludesService !== locked.taxIncludesService ||
        nextDiscountBeforeTax !== locked.discountBeforeTax;

      let nextServiceMinor = locked.serviceChargeMinor;
      let nextTaxMinor = locked.taxMinor;
      let nextRoundingMinor = locked.roundingMinor;
      let nextGrandTotalMinor = locked.grandTotalMinor;

      if (chargesChanged) {
        if (locked.status === 'published') {
          const existingShares = await tx
            .select()
            .from(billShares)
            .where(eq(billShares.billId, locked.id));
          if (existingShares.some((s) => !s.isSelfPaid && s.settlementStatus !== 'unpaid')) {
            throw new ConflictException({
              code: 'PAYMENTS_IN_PROGRESS',
              message:
                'Nominal tidak dapat diubah karena sudah ada pembayaran yang diajukan atau lunas.',
            });
          }

          if (locked.splitMode === 'itemized') {
            const items = await tx.select().from(billItems).where(eq(billItems.billId, locked.id));
            const assignments =
              items.length > 0
                ? await tx
                    .select()
                    .from(billItemAssignments)
                    .where(
                      inArray(
                        billItemAssignments.billItemId,
                        items.map((i) => i.id),
                      ),
                    )
                : [];
            const members = await tx
              .select({ id: groupMembers.id })
              .from(groupMembers)
              .where(and(eq(groupMembers.groupId, locked.groupId), isNull(groupMembers.leftAt)));
            const calc = calculateBill({
              splitMode: 'itemized',
              participantMemberIds: members.map((m) => m.id),
              payerMemberId: locked.payerMemberId,
              discountMinor: nextDiscount,
              serviceBps: nextServiceBps,
              taxBps: nextTaxBps,
              taxIncludesService: nextTaxIncludesService,
              discountBeforeTax: nextDiscountBeforeTax,
              requireFullyClaimed: false,
              unclaimedResolution: 'split_even',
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
            nextServiceMinor = calc.serviceChargeMinor;
            nextTaxMinor = calc.taxMinor;
            nextRoundingMinor = calc.roundingMinor;
            nextGrandTotalMinor = calc.grandTotalMinor;
            await tx.delete(billShares).where(eq(billShares.billId, locked.id));
            await tx.insert(billShares).values(
              calc.shares
                .filter((s) => s.amountMinor > 0n || s.isSelfPaid)
                .map((s) => ({
                  billId: locked.id,
                  groupMemberId: s.groupMemberId,
                  amountMinor: s.amountMinor,
                  isSelfPaid: s.isSelfPaid,
                  settlementStatus: s.isSelfPaid ? 'paid' : 'unpaid',
                })),
            );
          } else if (locked.splitMode === 'equal') {
            const calc = calculateBill({
              splitMode: 'equal',
              participantMemberIds: existingShares.map((s) => s.groupMemberId),
              payerMemberId: locked.payerMemberId,
              subtotalMinor: locked.subtotalMinor,
              discountMinor: nextDiscount,
              serviceBps: nextServiceBps,
              taxBps: nextTaxBps,
              taxIncludesService: nextTaxIncludesService,
              discountBeforeTax: nextDiscountBeforeTax,
            });
            nextServiceMinor = calc.serviceChargeMinor;
            nextTaxMinor = calc.taxMinor;
            nextRoundingMinor = calc.roundingMinor;
            nextGrandTotalMinor = calc.grandTotalMinor;
            await tx.delete(billShares).where(eq(billShares.billId, locked.id));
            await tx.insert(billShares).values(
              calc.shares.map((s) => ({
                billId: locked.id,
                groupMemberId: s.groupMemberId,
                amountMinor: s.amountMinor,
                isSelfPaid: s.isSelfPaid,
                settlementStatus: s.isSelfPaid ? 'paid' : 'unpaid',
              })),
            );
          } else {
            throw new ConflictException({
              code: 'RECALCULATE_UNSUPPORTED',
              message:
                'Untuk mode exact/percentage yang sudah terbit, batalkan lalu buat ulang bill bila nominal berubah.',
            });
          }
        } else {
          const base = nextDiscountBeforeTax
            ? locked.subtotalMinor - nextDiscount
            : locked.subtotalMinor;
          if (base < 0n || nextDiscount > locked.subtotalMinor) {
            throw new BadRequestException({
              code: 'DISCOUNT_EXCEEDS_SUBTOTAL',
              message: 'Diskon tidak boleh melebihi subtotal.',
            });
          }
          nextServiceMinor = (base * BigInt(nextServiceBps) + 5_000n) / 10_000n;
          const taxBase = nextTaxIncludesService ? base + nextServiceMinor : base;
          nextTaxMinor = (taxBase * BigInt(nextTaxBps) + 5_000n) / 10_000n;
          nextGrandTotalMinor = locked.subtotalMinor - nextDiscount + nextServiceMinor + nextTaxMinor;
        }
      }

      const [updated] = await tx
        .update(bills)
        .set({
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.billDate !== undefined ? { billDate: dto.billDate } : {}),
          ...(dto.category !== undefined ? { category: dto.category ?? null } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
          ...(dto.receiptStoragePath !== undefined ? { receiptStoragePath: dto.receiptStoragePath } : {}),
          discountMinor: nextDiscount,
          serviceBps: nextServiceBps,
          taxBps: nextTaxBps,
          serviceChargeMinor: nextServiceMinor,
          taxMinor: nextTaxMinor,
          roundingMinor: nextRoundingMinor,
          grandTotalMinor: nextGrandTotalMinor,
          taxIncludesService: nextTaxIncludesService,
          discountBeforeTax: nextDiscountBeforeTax,
          version: locked.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(bills.id, locked.id))
        .returning();

      await tx.insert(billAuditLogs).values({
        billId: locked.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'bill_updated',
        payloadDiff: {
          version: updated.version,
          title: updated.title,
          grandTotalMinor: updated.grandTotalMinor.toString(10),
        },
      });

      return {
        bill: {
          ...updated,
          subtotalMinor: updated.subtotalMinor.toString(10),
          discountMinor: updated.discountMinor.toString(10),
          serviceChargeMinor: updated.serviceChargeMinor.toString(10),
          taxMinor: updated.taxMinor.toString(10),
          roundingMinor: updated.roundingMinor.toString(10),
          grandTotalMinor: updated.grandTotalMinor.toString(10),
        },
      };
    });
  }

  @Delete(':id')
  async deleteDraftBill(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const { bill, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({
        code: 'OWNER_ONLY',
        message: 'Hanya pembuat bill atau pemilik grup yang dapat menghapus draf.',
      });
    }
    if (bill.status !== 'draft') {
      throw new ConflictException({
        code: 'ONLY_DRAFT_DELETABLE',
        message: 'Hanya bill berstatus draft yang dapat dihapus permanen. Gunakan batalkan untuk bill aktif.',
      });
    }
    if (bill.receiptStoragePath) {
      await this.storage.removeObjects('receipts', [bill.receiptStoragePath]);
    }
    await this.db.delete(bills).where(eq(bills.id, bill.id));
    return { ok: true };
  }

  @Post(':id/open-claiming')
  async openClaiming(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Tidak diizinkan.' });
    }
    if (bill.status !== 'draft' || bill.splitMode !== 'itemized') {
      throw new ConflictException({
        code: 'INVALID_STATUS_TRANSITION',
        message: 'Hanya bill itemized berstatus draft yang dapat dibuka untuk klaim.',
      });
    }
    const shareToken = generateSecureToken(24);
    await this.db.transaction(async (tx) => {
      await tx
        .update(bills)
        .set({
          status: 'claiming',
          allowSelfClaim: true,
          version: bill.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(bills.id, bill.id));
      await tx
        .update(billShareLinks)
        .set({ revokedAt: new Date() })
        .where(and(eq(billShareLinks.billId, bill.id), isNull(billShareLinks.revokedAt)));
      await tx.insert(billShareLinks).values({
        billId: bill.id,
        tokenHash: sha256Hex(shareToken),
        allowGuestClaimItems: true,
        allowGuestClaimPayment: true,
        createdBy: user.id,
      });
      await tx.insert(billAuditLogs).values({
        billId: bill.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'claiming_opened',
        payloadDiff: { version: bill.version + 1 },
      });
    });
    return { status: 'claiming', shareToken };
  }

  @Post(':id/lock-claims')
  async lockClaims(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: LockClaimsDto,
  ) {
    return this.idempotency.execute(idempotencyKey, user.id, `POST:/bills/${id}/lock-claims`, dto, async () => {
      const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
      if (!isOwnerOrCreator) {
        throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Tidak diizinkan.' });
      }

      const body = await this.db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(bills)
          .where(eq(bills.id, bill.id))
          .for('update');

        if (locked.status !== 'claiming') {
          throw new ConflictException({
            code: 'INVALID_STATUS_TRANSITION',
            message: 'Bill tidak berada pada fase klaim.',
          });
        }
        if (locked.version !== dto.expectedVersion) {
          throw new ConflictException({
            code: 'VERSION_CONFLICT',
            message: 'Data bill baru saja berubah. Muat ulang sebelum mengunci klaim.',
          });
        }

        const [members, items] = await Promise.all([
          tx
            .select({ id: groupMembers.id })
            .from(groupMembers)
            .where(and(eq(groupMembers.groupId, locked.groupId), isNull(groupMembers.leftAt))),
          tx.select().from(billItems).where(eq(billItems.billId, locked.id)),
        ]);

        const assignments =
          items.length > 0
            ? await tx
                .select()
                .from(billItemAssignments)
                .where(
                  inArray(
                    billItemAssignments.billItemId,
                    items.map((i) => i.id),
                  ),
                )
            : [];

        const calc = calculateBill({
          splitMode: 'itemized',
          participantMemberIds: members.map((m) => m.id),
          payerMemberId: locked.payerMemberId,
          discountMinor: locked.discountMinor,
          serviceChargeMinor: locked.serviceChargeMinor,
          taxMinor: locked.taxMinor,
          taxIncludesService: locked.taxIncludesService,
          discountBeforeTax: locked.discountBeforeTax,
          requireFullyClaimed: !dto.unclaimedResolution,
          unclaimedResolution: dto.unclaimedResolution,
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

        await tx.delete(billShares).where(eq(billShares.billId, locked.id));
        const shareRows = calc.shares.filter((s) => s.amountMinor > 0n || s.isSelfPaid);
        await tx.insert(billShares).values(
          shareRows.map((s) => ({
            billId: locked.id,
            groupMemberId: s.groupMemberId,
            amountMinor: s.amountMinor,
            isSelfPaid: s.isSelfPaid,
            settlementStatus: s.isSelfPaid ? 'paid' : 'unpaid',
          })),
        );

        const hasUnpaid = shareRows.some((s) => !s.isSelfPaid);
        const now = new Date();
        const nextStatus = hasUnpaid ? 'published' : 'settled';

        await tx
          .update(bills)
          .set({
            status: nextStatus,
            roundingMinor: calc.roundingMinor,
            settledAt: nextStatus === 'settled' ? now : null,
            version: locked.version + 1,
            updatedAt: now,
          })
          .where(eq(bills.id, locked.id));

        await tx.insert(billAuditLogs).values({
          billId: locked.id,
          actorUserId: user.id,
          actorLabel: member.displayName,
          action: 'claims_locked',
          payloadDiff: {
            nextStatus,
            unclaimedResolution: dto.unclaimedResolution ?? null,
            roundingMinor: calc.roundingMinor.toString(10),
          },
        });

        return {
          status: nextStatus,
          version: locked.version + 1,
          grandTotalMinor: calc.grandTotalMinor.toString(10),
          roundingMinor: calc.roundingMinor.toString(10),
        };
      });

      const participants = await this.db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, bill.groupId), isNull(groupMembers.leftAt)));
      const recipientIds = participants
        .map((p) => p.userId)
        .filter((uid): uid is string => Boolean(uid) && uid !== user.id);
      await this.fcm.notifyUsers(recipientIds, {
        title: `Tagihan dikunci: ${bill.title}`,
        body: `Total final Rp${BigInt(body.grandTotalMinor).toLocaleString('id-ID')}. Cek porsi dan info transfer.`,
        tag: `bill-${bill.id}`,
        url: `/bills/${bill.id}`,
        data: { type: 'claims_locked', billId: bill.id },
      });

      return { status: 200, body };
    });
  }

  @Post(':id/reopen-claiming')
  async reopenClaiming(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReopenClaimingDto,
  ) {
    const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Tidak diizinkan.' });
    }
    return this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(bills).where(eq(bills.id, bill.id)).for('update');
      if (locked.status !== 'published' || locked.splitMode !== 'itemized') {
        throw new ConflictException({
          code: 'INVALID_STATUS_TRANSITION',
          message: 'Hanya bill itemized berstatus published yang dapat dibuka ulang.',
        });
      }
      if (locked.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'Versi bill tidak sesuai. Muat ulang halaman.',
        });
      }
      const shares = await tx.select().from(billShares).where(eq(billShares.billId, locked.id));
      const hasPayments = shares.some((s) => !s.isSelfPaid && s.settlementStatus !== 'unpaid');
      if (hasPayments) {
        throw new ConflictException({
          code: 'PAYMENTS_IN_PROGRESS',
          message: 'Tidak bisa membuka ulang klaim karena sudah ada pembayaran yang diajukan atau lunas.',
        });
      }
      await tx.delete(billShares).where(eq(billShares.billId, locked.id));
      await tx
        .update(bills)
        .set({ status: 'claiming', version: locked.version + 1, updatedAt: new Date() })
        .where(eq(bills.id, locked.id));
      await tx.insert(billAuditLogs).values({
        billId: locked.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'claims_reopened',
        payloadDiff: { version: locked.version + 1 },
      });
      return { status: 'claiming', version: locked.version + 1 };
    });
  }

  @Post(':id/cancel')
  async cancelBill(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Tidak diizinkan.' });
    }
    if (bill.status === 'cancelled') {
      return { status: 'cancelled' };
    }
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(bills)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          version: bill.version + 1,
          updatedAt: now,
        })
        .where(eq(bills.id, bill.id));
      await tx
        .update(billShareLinks)
        .set({ revokedAt: now })
        .where(and(eq(billShareLinks.billId, bill.id), isNull(billShareLinks.revokedAt)));
      await tx.insert(billAuditLogs).values({
        billId: bill.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'bill_cancelled',
        payloadDiff: { previousStatus: bill.status },
      });
    });
    return { status: 'cancelled' };
  }

  @Post(':id/share-link/rotate')
  async rotateShareLink(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RotateShareLinkDto,
  ) {
    const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Tidak diizinkan.' });
    }
    if (bill.status === 'cancelled') {
      throw new ConflictException({
        code: 'BILL_CANCELLED',
        message: 'Tidak bisa membuat tautan untuk bill yang dibatalkan.',
      });
    }
    const shareToken = generateSecureToken(24);
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(billShareLinks)
        .set({ revokedAt: now })
        .where(and(eq(billShareLinks.billId, bill.id), isNull(billShareLinks.revokedAt)));
      await tx.insert(billShareLinks).values({
        billId: bill.id,
        tokenHash: sha256Hex(shareToken),
        allowGuestClaimItems: dto.allowGuestClaimItems ?? true,
        allowGuestClaimPayment: dto.allowGuestClaimPayment ?? true,
        createdBy: user.id,
      });
      await tx.insert(billAuditLogs).values({
        billId: bill.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'share_link_rotated',
        payloadDiff: {},
      });
    });
    return { shareToken };
  }

  @Delete(':id/share-link')
  async revokeShareLink(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const { bill, member, isOwnerOrCreator } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator) {
      throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Tidak diizinkan.' });
    }
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(billShareLinks)
        .set({ revokedAt: now })
        .where(and(eq(billShareLinks.billId, bill.id), isNull(billShareLinks.revokedAt)));
      await tx.insert(billAuditLogs).values({
        billId: bill.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'share_link_revoked',
        payloadDiff: {},
      });
    });
    return { ok: true };
  }

  @Post(':id/shares/:shareId/verify')
  async verifyPayment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('shareId') shareId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ) {
    return this.idempotency.execute(
      idempotencyKey,
      user.id,
      `POST:/bills/${id}/shares/${shareId}/verify`,
      { shareId },
      async () => {
        const { bill, member, isOwnerOrCreator, isPayer } = await this.getActorContext(id, user.id);
        if (!isOwnerOrCreator && !isPayer) {
          throw new ForbiddenException({
            code: 'PAYER_OR_OWNER_ONLY',
            message: 'Hanya pembayar atau pemilik yang dapat mengonfirmasi lunas.',
          });
        }
        const body = await this.db.transaction(async (tx) => {
          const [locked] = await tx.select().from(bills).where(eq(bills.id, bill.id)).for('update');
          if (locked.status !== 'published') {
            throw new ConflictException({
              code: 'INVALID_STATUS_TRANSITION',
              message: 'Konfirmasi lunas hanya tersedia pada bill berstatus published.',
            });
          }
          const [share] = await tx
            .select()
            .from(billShares)
            .where(and(eq(billShares.id, shareId), eq(billShares.billId, locked.id)))
            .limit(1);
          if (!share) {
            throw new NotFoundException({ code: 'SHARE_NOT_FOUND', message: 'Porsi tidak ditemukan.' });
          }

          const now = new Date();
          await tx
            .update(billShares)
            .set({
              settlementStatus: 'paid',
              verifiedAt: now,
              verifiedBy: user.id,
              rejectionReason: null,
            })
            .where(eq(billShares.id, share.id));

          const remaining = await tx
            .select({ id: billShares.id, settlementStatus: billShares.settlementStatus })
            .from(billShares)
            .where(eq(billShares.billId, locked.id));

          const allPaid = remaining.every((r) =>
            r.id === share.id ? true : r.settlementStatus === 'paid',
          );
          const nextStatus = allPaid ? 'settled' : 'published';
          if (allPaid) {
            await tx
              .update(bills)
              .set({ status: 'settled', settledAt: now, updatedAt: now })
              .where(eq(bills.id, locked.id));
          }

          await tx.insert(billAuditLogs).values({
            billId: locked.id,
            actorUserId: user.id,
            actorLabel: member.displayName,
            action: 'payment_verified',
            payloadDiff: { shareId: share.id, billStatus: nextStatus },
          });
          return {
            settlementStatus: 'paid',
            billStatus: nextStatus,
            groupMemberId: share.groupMemberId,
          };
        });
        const [shareOwner] = await this.db
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(eq(groupMembers.id, body.groupMemberId))
          .limit(1);
        if (shareOwner?.userId && shareOwner.userId !== user.id) {
          await this.fcm.notifyUsers([shareOwner.userId], {
            title: `Pembayaran lunas: ${bill.title}`,
            body: `${member.displayName} mengonfirmasi pembayaranmu lunas.`,
            tag: `bill-${bill.id}`,
            url: `/bills/${bill.id}`,
            data: { type: 'payment_verified', billId: bill.id },
          });
        }
        return {
          status: 200,
          body: { settlementStatus: body.settlementStatus, billStatus: body.billStatus },
        };
      },
    );
  }

  @Post(':id/shares/:shareId/reject')
  async rejectPayment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('shareId') shareId: string,
    @Body() dto: RejectPaymentDto,
  ) {
    const { bill, member, isOwnerOrCreator, isPayer } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator && !isPayer) {
      throw new ForbiddenException({
        code: 'PAYER_OR_OWNER_ONLY',
        message: 'Hanya pembayar atau pemilik yang dapat menolak bukti bayar.',
      });
    }
    return this.db.transaction(async (tx) => {
      const [share] = await tx
        .select()
        .from(billShares)
        .where(and(eq(billShares.id, shareId), eq(billShares.billId, bill.id)))
        .limit(1);
      if (!share) {
        throw new NotFoundException({ code: 'SHARE_NOT_FOUND', message: 'Porsi tidak ditemukan.' });
      }
      if (share.settlementStatus !== 'pending_verification') {
        throw new ConflictException({
          code: 'NOT_PENDING',
          message: 'Hanya pembayaran yang menunggu verifikasi yang dapat ditolak.',
        });
      }
      await tx
        .update(billShares)
        .set({ settlementStatus: 'unpaid', rejectionReason: dto.reason.trim() })
        .where(eq(billShares.id, share.id));
      await tx.insert(billAuditLogs).values({
        billId: bill.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'payment_rejected',
        payloadDiff: { shareId: share.id, reason: dto.reason.trim() },
      });
      return { settlementStatus: 'unpaid', groupMemberId: share.groupMemberId };
    }).then(async (res) => {
      const [shareOwner] = await this.db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(eq(groupMembers.id, res.groupMemberId))
        .limit(1);
      if (shareOwner?.userId && shareOwner.userId !== user.id) {
        await this.fcm.notifyUsers([shareOwner.userId], {
          title: `Bukti bayar ditolak: ${bill.title}`,
          body: `Alasan: ${dto.reason.trim()}`,
          tag: `bill-${bill.id}`,
          url: `/bills/${bill.id}`,
          data: { type: 'payment_rejected', billId: bill.id },
        });
      }
      return { settlementStatus: res.settlementStatus };
    });
  }

  @Post(':id/shares/:shareId/revert')
  async revertPayment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('shareId') shareId: string,
  ) {
    const { bill, member, isOwnerOrCreator, isPayer } = await this.getActorContext(id, user.id);
    if (!isOwnerOrCreator && !isPayer) {
      throw new ForbiddenException({
        code: 'PAYER_OR_OWNER_ONLY',
        message: 'Hanya pembayar atau pemilik yang dapat membatalkan status lunas.',
      });
    }
    return this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(bills).where(eq(bills.id, bill.id)).for('update');
      if (locked.status !== 'published' && locked.status !== 'settled') {
        throw new ConflictException({
          code: 'INVALID_STATUS_TRANSITION',
          message: 'Tidak dapat membatalkan status lunas pada status bill saat ini.',
        });
      }
      const [share] = await tx
        .select()
        .from(billShares)
        .where(and(eq(billShares.id, shareId), eq(billShares.billId, locked.id)))
        .limit(1);
      if (!share || share.isSelfPaid) {
        throw new ConflictException({
          code: 'CANNOT_REVERT_SHARE',
          message: 'Porsi ini tidak dapat dibatalkan status lunasnya.',
        });
      }
      await tx
        .update(billShares)
        .set({ settlementStatus: 'unpaid', verifiedAt: null, verifiedBy: null })
        .where(eq(billShares.id, share.id));

      // Reset settledAt to NULL so the 30-day media cleanup job will not purge reopened bills.
      await tx
        .update(bills)
        .set({ status: 'published', settledAt: null, updatedAt: new Date() })
        .where(eq(bills.id, locked.id));

      await tx.insert(billAuditLogs).values({
        billId: locked.id,
        actorUserId: user.id,
        actorLabel: member.displayName,
        action: 'payment_reverted',
        payloadDiff: { shareId: share.id, billStatus: 'published' },
      });
      return { settlementStatus: 'unpaid', billStatus: 'published' };
    });
  }
}
