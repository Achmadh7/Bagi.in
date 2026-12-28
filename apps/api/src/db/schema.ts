import {
  bigint,
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey(),
  displayName: text('display_name').notNull(),
  email: text('email'),
  avatarUrl: text('avatar_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const paymentMethods = pgTable('payment_methods', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  providerName: text('provider_name').notNull(),
  accountNumber: text('account_number'),
  accountHolder: text('account_holder').notNull(),
  qrisStoragePath: text('qris_storage_path'),
  isDefault: boolean('is_default').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groups = pgTable('groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => profiles.id),
  defaultCurrency: text('default_currency').default('IDR').notNull(),
  joinTokenHash: text('join_token_hash').unique(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groupMembers = pgTable('group_members', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => profiles.id, { onDelete: 'set null' }),
  displayName: text('display_name').notNull(),
  role: text('role').default('member').notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  leftAt: timestamp('left_at', { withTimezone: true }),
});

export const bills = pgTable('bills', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id),
  creatorId: uuid('creator_id')
    .notNull()
    .references(() => profiles.id),
  payerMemberId: uuid('payer_member_id')
    .notNull()
    .references(() => groupMembers.id),
  title: text('title').notNull(),
  billDate: date('bill_date').notNull(),
  category: text('category'),
  note: text('note'),
  currency: text('currency').default('IDR').notNull(),
  splitMode: text('split_mode').notNull(),
  allowSelfClaim: boolean('allow_self_claim').default(false).notNull(),
  allowGuestJoin: boolean('allow_guest_join').default(true).notNull(),
  claimDeadlineAt: timestamp('claim_deadline_at', { withTimezone: true }),
  subtotalMinor: bigint('subtotal_minor', { mode: 'bigint' }).notNull(),
  discountMinor: bigint('discount_minor', { mode: 'bigint' }).default(0n).notNull(),
  discountBps: integer('discount_bps').default(0).notNull(),
  serviceBps: integer('service_bps').default(0).notNull(),
  taxBps: integer('tax_bps').default(0).notNull(),
  serviceChargeMinor: bigint('service_charge_minor', { mode: 'bigint' }).default(0n).notNull(),
  taxMinor: bigint('tax_minor', { mode: 'bigint' }).default(0n).notNull(),
  roundingMinor: bigint('rounding_minor', { mode: 'bigint' }).default(0n).notNull(),
  grandTotalMinor: bigint('grand_total_minor', { mode: 'bigint' }).notNull(),
  taxIncludesService: boolean('tax_includes_service').default(true).notNull(),
  discountBeforeTax: boolean('discount_before_tax').default(true).notNull(),
  status: text('status').default('draft').notNull(),
  receiptStoragePath: text('receipt_storage_path'),
  receiptDeletedAt: timestamp('receipt_deleted_at', { withTimezone: true }),
  settledAt: timestamp('settled_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  version: integer('version').default(1).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const billItems = pgTable('bill_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  billId: uuid('bill_id')
    .notNull()
    .references(() => bills.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  quantity: integer('quantity').notNull(),
  unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
  totalPriceMinor: bigint('total_price_minor', { mode: 'bigint' }).notNull(),
  claimMode: text('claim_mode').default('shared').notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
});

export const billItemAssignments = pgTable(
  'bill_item_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    billItemId: uuid('bill_item_id')
      .notNull()
      .references(() => billItems.id, { onDelete: 'cascade' }),
    groupMemberId: uuid('group_member_id')
      .notNull()
      .references(() => groupMembers.id),
    sharesCount: integer('shares_count').default(1).notNull(),
    source: text('source').notNull(),
    updatedByLabel: text('updated_by_label').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('bill_item_member_uniq').on(table.billItemId, table.groupMemberId)],
);

export const billShares = pgTable(
  'bill_shares',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    billId: uuid('bill_id')
      .notNull()
      .references(() => bills.id, { onDelete: 'cascade' }),
    groupMemberId: uuid('group_member_id')
      .notNull()
      .references(() => groupMembers.id),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    isSelfPaid: boolean('is_self_paid').default(false).notNull(),
    settlementStatus: text('settlement_status').default('unpaid').notNull(),
    proofStoragePath: text('proof_storage_path'),
    proofDeletedAt: timestamp('proof_deleted_at', { withTimezone: true }),
    paidClaimedAt: timestamp('paid_claimed_at', { withTimezone: true }),
    claimedByLabel: text('claimed_by_label'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => profiles.id),
    rejectionReason: text('rejection_reason'),
  },
  (table) => [uniqueIndex('bill_share_member_uniq').on(table.billId, table.groupMemberId)],
);

export const billShareLinks = pgTable('bill_share_links', {
  id: uuid('id').defaultRandom().primaryKey(),
  billId: uuid('bill_id')
    .notNull()
    .references(() => bills.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  allowGuestClaimItems: boolean('allow_guest_claim_items').default(true).notNull(),
  allowGuestClaimPayment: boolean('allow_guest_claim_payment').default(true).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const billAuditLogs = pgTable('bill_audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  billId: uuid('bill_id')
    .notNull()
    .references(() => bills.id, { onDelete: 'cascade' }),
  actorUserId: uuid('actor_user_id').references(() => profiles.id),
  actorLabel: text('actor_label').notNull(),
  action: text('action').notNull(),
  payloadDiff: jsonb('payload_diff').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scopeKey: text('scope_key').notNull(),
    endpoint: text('endpoint').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex('idempotency_scope_endpoint_uniq').on(table.scopeKey, table.endpoint)],
);

export const scheduleRuns = pgTable('schedule_runs', {
  executionId: text('execution_id').primaryKey(),
  jobName: text('job_name').notNull(),
  ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
  deletedCount: integer('deleted_count').default(0).notNull(),
  status: text('status').notNull(),
});

export const deviceTokens = pgTable('device_tokens', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  platform: text('platform').notNull(),
  deviceLabel: text('device_label'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
