-- All access goes through NestJS API after explicit guard/ownership checks.
-- Enabling RLS with no anon/authenticated policies locks down Supabase PostgREST by default.

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_item_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  profiles,
  payment_methods,
  groups,
  group_members,
  bills,
  bill_items,
  bill_item_assignments,
  bill_shares,
  bill_share_links,
  bill_audit_logs,
  idempotency_keys,
  schedule_runs
FROM anon, authenticated;
