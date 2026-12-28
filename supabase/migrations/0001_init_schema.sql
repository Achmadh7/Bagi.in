CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 60),
  email TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE payment_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('bank', 'ewallet', 'qris')),
  provider_name TEXT NOT NULL CHECK (char_length(trim(provider_name)) BETWEEN 1 AND 60),
  account_number TEXT,
  account_holder TEXT NOT NULL CHECK (char_length(trim(account_holder)) BETWEEN 1 AND 80),
  qris_storage_path TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  description TEXT,
  owner_id UUID NOT NULL REFERENCES profiles(id),
  default_currency TEXT NOT NULL DEFAULT 'IDR',
  join_token_hash TEXT UNIQUE,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 40),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ
);

CREATE TABLE bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id),
  creator_id UUID NOT NULL REFERENCES profiles(id),
  payer_member_id UUID NOT NULL REFERENCES group_members(id),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  bill_date DATE NOT NULL DEFAULT CURRENT_DATE,
  currency TEXT NOT NULL DEFAULT 'IDR',
  split_mode TEXT NOT NULL CHECK (split_mode IN ('equal', 'exact', 'percentage', 'itemized')),
  allow_self_claim BOOLEAN NOT NULL DEFAULT FALSE,
  allow_guest_join BOOLEAN NOT NULL DEFAULT TRUE,
  claim_deadline_at TIMESTAMPTZ,
  subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  discount_bps INT NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 10000),
  service_bps INT NOT NULL DEFAULT 0 CHECK (service_bps BETWEEN 0 AND 10000),
  tax_bps INT NOT NULL DEFAULT 0 CHECK (tax_bps BETWEEN 0 AND 10000),
  service_charge_minor BIGINT NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  rounding_minor BIGINT NOT NULL DEFAULT 0,
  grand_total_minor BIGINT NOT NULL CHECK (grand_total_minor >= 0),
  tax_includes_service BOOLEAN NOT NULL DEFAULT TRUE,
  discount_before_tax BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'claiming', 'published', 'settled', 'cancelled')),
  receipt_storage_path TEXT,
  receipt_deleted_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  version INT NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE bill_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  quantity INT NOT NULL CHECK (quantity >= 1),
  unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  total_price_minor BIGINT NOT NULL CHECK (total_price_minor >= 0),
  claim_mode TEXT NOT NULL DEFAULT 'shared' CHECK (claim_mode IN ('shared', 'per_unit')),
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE bill_item_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_item_id UUID NOT NULL REFERENCES bill_items(id) ON DELETE CASCADE,
  group_member_id UUID NOT NULL REFERENCES group_members(id),
  shares_count INT NOT NULL DEFAULT 1 CHECK (shares_count >= 1),
  source TEXT NOT NULL CHECK (source IN ('owner', 'member', 'guest')),
  updated_by_label TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bill_item_id, group_member_id)
);

CREATE TABLE bill_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  group_member_id UUID NOT NULL REFERENCES group_members(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  is_self_paid BOOLEAN NOT NULL DEFAULT FALSE,
  settlement_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (settlement_status IN ('unpaid', 'pending_verification', 'paid')),
  proof_storage_path TEXT,
  proof_deleted_at TIMESTAMPTZ,
  paid_claimed_at TIMESTAMPTZ,
  claimed_by_label TEXT,
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES profiles(id),
  rejection_reason TEXT,
  UNIQUE (bill_id, group_member_id)
);

CREATE TABLE bill_share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  allow_guest_claim_items BOOLEAN NOT NULL DEFAULT TRUE,
  allow_guest_claim_payment BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE bill_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES profiles(id),
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_key TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (scope_key, endpoint)
);

CREATE TABLE schedule_runs (
  execution_id TEXT PRIMARY KEY,
  job_name TEXT NOT NULL,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL
);

CREATE INDEX idx_payment_methods_user ON payment_methods(user_id);
CREATE INDEX idx_group_members_group_active ON group_members(group_id) WHERE left_at IS NULL;
CREATE INDEX idx_group_members_user ON group_members(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_bills_group_status ON bills(group_id, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_bill_items_bill ON bill_items(bill_id);
CREATE INDEX idx_bill_item_assignments_item ON bill_item_assignments(bill_item_id);
CREATE INDEX idx_bill_shares_bill ON bill_shares(bill_id);
CREATE INDEX idx_bill_audit_bill ON bill_audit_logs(bill_id, created_at DESC);
CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at);
CREATE INDEX idx_bills_media_cleanup_settled ON bills(settled_at) WHERE status = 'settled' AND receipt_storage_path IS NOT NULL;
CREATE INDEX idx_bills_media_cleanup_cancelled ON bills(cancelled_at) WHERE status = 'cancelled' AND receipt_storage_path IS NOT NULL;
CREATE INDEX idx_shares_proof_cleanup ON bill_shares(bill_id) WHERE proof_storage_path IS NOT NULL;
