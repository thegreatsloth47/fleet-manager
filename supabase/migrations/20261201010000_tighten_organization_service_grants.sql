-- Provisioning and fixture cleanup use INSERT, SELECT and DELETE. No current
-- service-role caller updates organizations. Future settings commands can use
-- explicit RPCs instead of restoring a table-wide or column-level grant.
revoke update (id, name, slug, status, timezone, created_at)
  on public.organizations from service_role;

comment on function public.lock_organization_capabilities(uuid, boolean) is
  'Acquires organization then membership locks. A membership-only revocation needs no organization lock; a transaction that locks both must acquire the organization first.';
