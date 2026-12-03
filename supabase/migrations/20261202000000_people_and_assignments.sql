begin;
create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;
set local search_path = pg_catalog, public, extensions;

alter table public.memberships add column version integer not null default 0 check (version >= 0);

create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  email text not null check (email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  role text not null check (role in ('owner', 'admin', 'driver', 'read_only')),
  issuer_id uuid not null,
  token_digest bytea not null unique check (octet_length(token_digest) = 32),
  generation integer not null default 1 check (generation > 0),
  issued_at timestamptz not null,
  expires_at timestamptz not null check (expires_at = issued_at + interval '168 hours'),
  cancelled_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'provider_accepted', 'failed', 'unknown')),
  foreign key (organization_id, issuer_id) references public.memberships(organization_id, user_id),
  foreign key (organization_id, accepted_by) references public.memberships(organization_id, user_id),
  check ((accepted_at is null) = (accepted_by is null)),
  check (accepted_at is null or cancelled_at is null)
);
create unique index organization_invitations_unresolved
  on public.organization_invitations (organization_id, email)
  where cancelled_at is null and accepted_at is null;

create table public.operators (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (name = btrim(name) and length(name) between 1 and 200),
  member_user_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id, id),
  unique (organization_id, member_user_id),
  foreign key (organization_id, member_user_id) references public.memberships(organization_id, user_id)
);

create table public.vehicle_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  asset_id uuid not null,
  asset_type text not null default 'vehicle' check (asset_type = 'vehicle'),
  operator_id uuid not null,
  opened_at timestamptz not null check (isfinite(opened_at)),
  closed_at timestamptz check (isfinite(closed_at) and closed_at >= opened_at),
  effective_start timestamptz not null check (isfinite(effective_start)),
  effective_end timestamptz check (isfinite(effective_end) and effective_end > effective_start),
  version integer not null default 1 check (version > 0),
  unique (organization_id, id),
  foreign key (organization_id, operator_id) references public.operators(organization_id, id),
  foreign key (organization_id, asset_id, asset_type) references public.assets(organization_id, id, asset_type),
  check ((closed_at is null) = (effective_end is null)),
  exclude using gist (organization_id with =, operator_id with =, asset_id with =,
    tstzrange(effective_start, effective_end, '[)') with &&)
);
create index vehicle_assignments_vehicle on public.vehicle_assignments(organization_id, asset_id, id);

create table public.assignment_events (
  organization_id uuid not null,
  assignment_id uuid not null,
  version integer not null check (version > 0),
  action text not null check (action in ('start', 'end', 'correct', 'archive')),
  actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  reason text,
  previous_start timestamptz,
  previous_end timestamptz,
  new_start timestamptz not null,
  new_end timestamptz,
  primary key (organization_id, assignment_id, version),
  foreign key (organization_id, assignment_id) references public.vehicle_assignments(organization_id, id),
  check ((action = 'start') = (previous_start is null)),
  check (action <> 'correct' or (reason is not null and length(btrim(reason)) between 1 and 1000))
);

alter table public.organization_invitations enable row level security;
alter table public.operators enable row level security;
alter table public.vehicle_assignments enable row level security;
alter table public.assignment_events enable row level security;

revoke all on public.organization_invitations, public.operators, public.vehicle_assignments, public.assignment_events
  from public, anon, authenticated, service_role;
-- The digest has no Data API read grant, including for the fixture service role.
grant select (id, organization_id, email, role, issuer_id, generation, issued_at, expires_at,
  cancelled_at, accepted_at, accepted_by, delivery_status)
  on public.organization_invitations to authenticated, service_role;
grant select on public.operators, public.vehicle_assignments, public.assignment_events to authenticated, service_role;
revoke all on public.memberships from service_role;
grant select on public.memberships to service_role;

create policy invitations_manager_read on public.organization_invitations for select to authenticated
using (exists (select 1 from public.memberships m where m.organization_id = organization_invitations.organization_id
  and m.user_id = (select auth.uid()) and m.status = 'active'
  and (m.role = 'owner' or (m.role = 'admin' and organization_invitations.role in ('driver', 'read_only')))));
create policy operators_manager_read on public.operators for select to authenticated
using (exists (select 1 from public.memberships m where m.organization_id = operators.organization_id
  and m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner', 'admin')));
create policy assignments_manager_read on public.vehicle_assignments for select to authenticated
using (exists (select 1 from public.memberships m where m.organization_id = vehicle_assignments.organization_id
  and m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner', 'admin')));
create policy assignment_events_manager_read on public.assignment_events for select to authenticated
using (exists (select 1 from public.memberships m where m.organization_id = assignment_events.organization_id
  and m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner', 'admin')));

create function public.people_manager(target_organization_id uuid, exclusive_lock boolean)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  actor_role text;
begin
  perform public.lock_organization_capabilities(target_organization_id, exclusive_lock);
  if not exists (select 1 from public.organizations o where o.id = target_organization_id and o.status = 'active') then
    raise exception 'Organization is not active' using errcode = '55000';
  end if;
  select m.role into strict actor_role from public.memberships m
    where m.organization_id = target_organization_id and m.user_id = auth.uid();
  return actor_role;
end;
$$;
revoke all on function public.people_manager(uuid, boolean) from public, anon, authenticated, service_role;

-- A manager receives the raw token only from issuance or rotation. Reads and
-- acceptance results never contain it. Stage 1 does not deliver email.
create function public.issue_invitation(target_organization_id uuid, recipient_email text, invitation_role text)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  actor_role text;
  issued timestamptz;
  normalized_email text := lower(btrim(recipient_email));
begin
  actor_role := public.people_manager(target_organization_id, true);
  if invitation_role is null or invitation_role not in ('owner', 'admin', 'driver', 'read_only') then
    raise exception 'Invalid invitation role' using errcode = '22023';
  end if;
  if normalized_email is null or length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid recipient email' using errcode = '22023';
  end if;
  if actor_role <> 'owner' and invitation_role not in ('driver', 'read_only') then
    raise exception 'Invitation role is not permitted' using errcode = '42501';
  end if;
  if exists (select 1 from public.organization_invitations i where i.organization_id = target_organization_id
      and i.email = normalized_email and i.accepted_at is null and i.cancelled_at is null) then
    raise exception 'An invitation already exists; use resend or cancel' using errcode = 'PT409';
  end if;
  token := encode(extensions.gen_random_bytes(32), 'hex');
  issued := clock_timestamp();
  expires_at := issued + interval '168 hours';
  insert into public.organization_invitations as i
    (organization_id, email, role, issuer_id, token_digest, issued_at, expires_at)
    values (target_organization_id, normalized_email, invitation_role, auth.uid(),
      sha256(convert_to(token, 'UTF8')), issued, expires_at)
    returning i.id into invitation_id;
  return next;
end;
$$;

-- Rotation and cancellation are serialized with redemption at the organization
-- row, including when the recipient is not yet a member.
create function public.require_editable_invitation(target_organization_id uuid, target_invitation_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  actor_role text;
  target_role text;
begin
  actor_role := public.people_manager(target_organization_id, true);
  select i.role into target_role from public.organization_invitations i
  where i.organization_id = target_organization_id and i.id = target_invitation_id
    and i.cancelled_at is null and i.accepted_at is null for update;
  if not found then
    raise exception 'Invitation is unavailable' using errcode = 'P0002';
  end if;
  if actor_role <> 'owner' and target_role not in ('driver', 'read_only') then
    raise exception 'Invitation role is not permitted' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.require_editable_invitation(uuid, uuid) from public, anon, authenticated, service_role;

create function public.resend_invitation(target_organization_id uuid, target_invitation_id uuid)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  issued timestamptz;
begin
  perform public.require_editable_invitation(target_organization_id, target_invitation_id);
  token := encode(extensions.gen_random_bytes(32), 'hex');
  issued := clock_timestamp();
  expires_at := issued + interval '168 hours';
  update public.organization_invitations i set token_digest = sha256(convert_to(token, 'UTF8')),
    generation = i.generation + 1, issuer_id = auth.uid(), issued_at = issued,
    expires_at = resend_invitation.expires_at, delivery_status = 'pending'
  where i.organization_id = target_organization_id and i.id = target_invitation_id;
  invitation_id := target_invitation_id;
  return next;
end;
$$;

create function public.cancel_invitation(target_organization_id uuid, target_invitation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_editable_invitation(target_organization_id, target_invitation_id);
  update public.organization_invitations i set cancelled_at = clock_timestamp()
    where i.organization_id = target_organization_id and i.id = target_invitation_id;
end;
$$;

create function public.accept_invitation(token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  digest bytea;
  org_id uuid;
  invitation public.organization_invitations%rowtype;
  issuer_role text;
  confirmed_email text;
  accepted_time timestamptz;
begin
  if actor is null or token is null or token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invitation is unavailable' using errcode = '42501';
  end if;
  digest := sha256(convert_to(token, 'UTF8'));
  select i.organization_id into org_id from public.organization_invitations i where i.token_digest = digest;
  perform 1 from public.organizations o where o.id = org_id and o.status = 'active' for no key update;
  if not found then
    raise exception 'Invitation is unavailable' using errcode = '42501';
  end if;

  -- Membership mutations and invitation rotation both require the same org lock.
  select * into invitation from public.organization_invitations i where i.organization_id = org_id and i.token_digest = digest;
  if invitation.id is null or invitation.accepted_at is not null or invitation.cancelled_at is not null then
    raise exception 'Invitation is unavailable' using errcode = '42501';
  end if;
  select m.role into issuer_role from public.memberships m
  where m.organization_id = org_id and m.user_id = invitation.issuer_id and m.status = 'active';
  select lower(btrim(u.email)) into confirmed_email from auth.users u
    where u.id = actor and u.email_confirmed_at is not null;
  accepted_time := clock_timestamp();
  if confirmed_email is distinct from invitation.email or invitation.expires_at <= accepted_time
    or not coalesce(issuer_role = 'owner'
      or (issuer_role = 'admin' and invitation.role in ('driver', 'read_only')), false)
    or exists (select 1 from public.memberships m where m.organization_id = org_id and m.user_id = actor) then
    raise exception 'Invitation is unavailable' using errcode = '42501';
  end if;

  insert into public.memberships (organization_id, user_id, role)
    values (org_id, actor, invitation.role);
  update public.organization_invitations i set accepted_at = accepted_time, accepted_by = actor
    where i.organization_id = org_id and i.id = invitation.id;
  return org_id;
end;
$$;

create function public.change_membership(target_organization_id uuid, target_user_id uuid,
  expected_version integer, action text, new_role text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  current_member public.memberships%rowtype;
  resulting_role text;
  resulting_status text;
begin
  if public.people_manager(target_organization_id, true) <> 'owner' then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  select * into current_member from public.memberships m
    where m.organization_id = target_organization_id and m.user_id = target_user_id for update;
  if not found then raise exception 'Membership not found' using errcode = 'P0002'; end if;
  if current_member.version is distinct from expected_version then
    raise exception 'Membership changed; reload before saving' using errcode = 'PT409';
  end if;
  if action = 'revoke' and current_member.status = 'active' and new_role is null then
    resulting_role := current_member.role;
    resulting_status := 'revoked';
  elsif ((action = 'set_role' and current_member.status = 'active')
    or (action = 'reactivate' and current_member.status = 'revoked'))
    and new_role in ('owner', 'admin', 'driver', 'read_only') then
    resulting_role := new_role;
    resulting_status := 'active';
  else
    raise exception 'Invalid membership change' using errcode = '22023';
  end if;
  if resulting_status = current_member.status and resulting_role = current_member.role then
    return current_member.version;
  end if;
  if current_member.role = 'owner' and current_member.status = 'active'
    and (resulting_role <> 'owner' or resulting_status <> 'active')
    and not exists (select 1 from public.memberships m where m.organization_id = target_organization_id
      and m.user_id <> target_user_id and m.status = 'active' and m.role = 'owner') then
    raise exception 'The last active owner must remain' using errcode = 'PT409';
  end if;

  update public.memberships m set role = resulting_role, status = resulting_status, version = m.version + 1
    where m.organization_id = target_organization_id and m.user_id = target_user_id;
  update public.organization_invitations i set cancelled_at = clock_timestamp()
    where i.organization_id = target_organization_id and i.issuer_id = target_user_id
      and i.accepted_at is null and i.cancelled_at is null
      and (resulting_status <> 'active' or (resulting_role <> 'owner'
        and (resulting_role <> 'admin' or i.role not in ('driver', 'read_only'))));
  if resulting_status = 'revoked' then
    update public.operators o set member_user_id = null
      where o.organization_id = target_organization_id and o.member_user_id = target_user_id;
  end if;
  return current_member.version + 1;
end;
$$;

create function public.organization_members(target_organization_id uuid)
returns table (user_id uuid, role text, status text, version integer, email text)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.people_manager(target_organization_id, false);
  return query select m.user_id, m.role, m.status, m.version, u.email::text
    from public.memberships m join auth.users u on u.id = m.user_id
    where m.organization_id = target_organization_id order by m.user_id;
end;
$$;

create function public.save_operator(target_organization_id uuid, target_operator_id uuid, operator_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid;
begin
  perform public.people_manager(target_organization_id, false);
  if target_operator_id is null then
    insert into public.operators (organization_id, name) values (target_organization_id, btrim(operator_name))
      returning id into saved_id;
  else
    update public.operators o set name = btrim(operator_name)
      where o.organization_id = target_organization_id and o.id = target_operator_id returning o.id into saved_id;
    if not found then raise exception 'Operator not found' using errcode = 'P0002'; end if;
  end if;
  return saved_id;
end;
$$;

create function public.set_operator_member(target_organization_id uuid, target_operator_id uuid, target_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.people_manager(target_organization_id, true);
  if target_user_id is not null and not exists (select 1 from public.memberships m
    where m.organization_id = target_organization_id and m.user_id = target_user_id and m.status = 'active') then
    raise exception 'Active membership not found' using errcode = 'P0002';
  end if;
  update public.operators o set member_user_id = target_user_id
    where o.organization_id = target_organization_id and o.id = target_operator_id;
  if not found then raise exception 'Operator not found' using errcode = 'P0002'; end if;
end;
$$;

create function public.start_assignment(target_organization_id uuid, target_asset_id uuid, target_operator_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  opened timestamptz;
  saved_id uuid;
begin
  perform public.people_manager(target_organization_id, false);
  perform 1 from public.assets a where a.organization_id = target_organization_id
    and a.id = target_asset_id and a.asset_type = 'vehicle' and a.archived_at is null for update;
  if not found then raise exception 'Active vehicle not found' using errcode = 'P0002'; end if;
  perform 1 from public.operators o where o.organization_id = target_organization_id
    and o.id = target_operator_id for share;
  if not found then raise exception 'Operator not found' using errcode = 'P0002'; end if;
  opened := clock_timestamp();
  insert into public.vehicle_assignments (organization_id, asset_id, operator_id, opened_at, effective_start)
    values (target_organization_id, target_asset_id, target_operator_id, opened, opened)
    returning id into saved_id;
  insert into public.assignment_events (organization_id, assignment_id, version, action, actor_id, new_start)
    values (target_organization_id, saved_id, 1, 'start', auth.uid(), opened);
  return saved_id;
end;
$$;

-- Lock the vehicle first so archive, assignment starts, and edits use one order.
create function public.lock_vehicle_assignment(target_organization_id uuid, target_assignment_id uuid)
returns public.vehicle_assignments language plpgsql security invoker set search_path = '' as $$
declare
  result public.vehicle_assignments%rowtype;
begin
  perform 1 from public.assets a join public.vehicle_assignments v
    on v.organization_id = a.organization_id and v.asset_id = a.id
    where v.organization_id = target_organization_id and v.id = target_assignment_id for update of a;
  if not found then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
  select * into strict result from public.vehicle_assignments v
    where v.organization_id = target_organization_id and v.id = target_assignment_id for update;
  return result;
end;
$$;
revoke all on function public.lock_vehicle_assignment(uuid, uuid) from public, anon, authenticated, service_role;

create function public.close_vehicle_assignments(target_organization_id uuid, target_asset_id uuid,
  target_assignment_id uuid, closing_time timestamptz, close_action text)
returns void language sql security invoker set search_path = '' as $$
  with closed as (
    update public.vehicle_assignments v
      set closed_at = closing_time, effective_end = greatest(closing_time, v.effective_start + interval '1 microsecond'),
        version = v.version + 1
      where v.organization_id = target_organization_id and v.asset_id = target_asset_id
        and v.closed_at is null and (target_assignment_id is null or v.id = target_assignment_id)
      returning v.organization_id, v.id, v.version, v.effective_start, v.effective_end
  )
  insert into public.assignment_events
    (organization_id, assignment_id, version, action, actor_id, previous_start, new_start, new_end)
    select organization_id, id, version, close_action, auth.uid(), effective_start, effective_start, effective_end
    from closed;
$$;
revoke all on function public.close_vehicle_assignments(uuid, uuid, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;

create function public.end_assignment(target_organization_id uuid, target_assignment_id uuid, expected_version integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  assignment public.vehicle_assignments%rowtype;
begin
  perform public.people_manager(target_organization_id, false);
  assignment := public.lock_vehicle_assignment(target_organization_id, target_assignment_id);
  if assignment.version is distinct from expected_version or assignment.closed_at is not null then
    raise exception 'Assignment changed or closed' using errcode = 'PT409';
  end if;
  perform public.close_vehicle_assignments(target_organization_id, assignment.asset_id, assignment.id,
    clock_timestamp(), 'end');
  return assignment.version + 1;
end;
$$;

create function public.correct_assignment_dates(target_organization_id uuid, target_assignment_id uuid,
  expected_version integer, corrected_start timestamptz, corrected_end timestamptz, correction_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  assignment public.vehicle_assignments%rowtype;
  cleaned_reason text := btrim(correction_reason);
begin
  perform public.people_manager(target_organization_id, false);
  assignment := public.lock_vehicle_assignment(target_organization_id, target_assignment_id);
  if assignment.version is distinct from expected_version then
    raise exception 'Assignment changed; reload before saving' using errcode = 'PT409';
  end if;
  if cleaned_reason is null or length(cleaned_reason) not between 1 and 1000
    or corrected_start is null or not isfinite(corrected_start) or corrected_start > clock_timestamp()
    or ((assignment.closed_at is null) <> (corrected_end is null))
    or (corrected_end is not null and (not isfinite(corrected_end) or corrected_end > clock_timestamp()
      or corrected_end <= corrected_start)) then
    raise exception 'Invalid corrected dates or missing correction reason' using errcode = '22023';
  end if;
  if row(assignment.effective_start, assignment.effective_end) is not distinct from row(corrected_start, corrected_end) then
    return assignment.version;
  end if;
  update public.vehicle_assignments v set effective_start = corrected_start, effective_end = corrected_end,
    version = v.version + 1 where v.organization_id = target_organization_id and v.id = target_assignment_id;
  insert into public.assignment_events
    (organization_id, assignment_id, version, action, actor_id, reason, previous_start, previous_end, new_start, new_end)
    values (target_organization_id, target_assignment_id, assignment.version + 1, 'correct', auth.uid(),
      cleaned_reason, assignment.effective_start, assignment.effective_end, corrected_start, corrected_end);
  return assignment.version + 1;
end;
$$;

-- Preserve the existing API signature and archive every active assignment
-- under the same vehicle lock. Repeated archives do not add audit rows.
create or replace function public.archive_vehicle(target_organization_id uuid, target_asset_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  archived_at_value timestamptz;
begin
  perform public.lock_organization_capabilities(target_organization_id, false);
  perform 1 from public.assets a where a.organization_id = target_organization_id
    and a.id = target_asset_id and a.asset_type = 'vehicle' for update;
  if not found then raise exception 'Vehicle not found' using errcode = 'P0002'; end if;

  archived_at_value := clock_timestamp();
  update public.assets a set archived_at = archived_at_value, updated_at = archived_at_value
    where a.organization_id = target_organization_id and a.id = target_asset_id and a.archived_at is null;
  if found then
    perform public.close_vehicle_assignments(target_organization_id, target_asset_id, null, archived_at_value, 'archive');
  end if;
  return target_asset_id;
end;
$$;

-- Application vehicle updates go through the attributed RPCs. Existing fixture
-- reads and exact-ID deletes still work with service_role.
revoke update on public.assets from service_role;

create or replace function public.save_vehicle(
  target_organization_id uuid, target_asset_id uuid,
  vehicle_name text, vehicle_status text, vehicle_make text, vehicle_model text,
  vehicle_year integer, vehicle_description text, vehicle_vin text,
  vehicle_plate text, vehicle_jurisdiction text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid;
  archive_time timestamptz;
begin
  perform public.lock_organization_capabilities(target_organization_id, false);

  if target_asset_id is null then
    insert into public.assets (organization_id, asset_type, name, status, make, model, year, description)
    values (target_organization_id, 'vehicle', btrim(vehicle_name), vehicle_status,
      nullif(btrim(vehicle_make), ''), nullif(btrim(vehicle_model), ''), vehicle_year,
      nullif(btrim(vehicle_description), '')) returning id into saved_id;
    insert into public.vehicle_profiles (asset_id, organization_id, vin, plate, jurisdiction)
    values (saved_id, target_organization_id, nullif(upper(btrim(vehicle_vin)), ''),
      nullif(btrim(vehicle_plate), ''), nullif(btrim(vehicle_jurisdiction), ''));
  else
    select a.archived_at into archive_time from public.assets a
      where a.id = target_asset_id and a.organization_id = target_organization_id
        and a.asset_type = 'vehicle' for update;
    if not found then
      raise exception 'Vehicle not found' using errcode = 'P0002';
    end if;
    if archive_time is not null then
      raise exception 'Archived vehicles are read-only' using errcode = '55000';
    end if;
    update public.assets set name = btrim(vehicle_name), status = vehicle_status,
      make = nullif(btrim(vehicle_make), ''), model = nullif(btrim(vehicle_model), ''),
      year = vehicle_year, description = nullif(btrim(vehicle_description), ''), updated_at = now()
      where id = target_asset_id and organization_id = target_organization_id;
    update public.vehicle_profiles set vin = nullif(upper(btrim(vehicle_vin)), ''),
      plate = nullif(btrim(vehicle_plate), ''), jurisdiction = nullif(btrim(vehicle_jurisdiction), '')
      where asset_id = target_asset_id and organization_id = target_organization_id;
    saved_id := target_asset_id;
  end if;
  return saved_id;
end;
$$;

revoke all on function public.issue_invitation(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.issue_invitation(uuid, text, text) to authenticated;

revoke all on function public.resend_invitation(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.resend_invitation(uuid, uuid) to authenticated;

revoke all on function public.cancel_invitation(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.cancel_invitation(uuid, uuid) to authenticated;

revoke all on function public.accept_invitation(text) from public, anon, authenticated, service_role;
grant execute on function public.accept_invitation(text) to authenticated;

revoke all on function public.change_membership(uuid, uuid, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function public.change_membership(uuid, uuid, integer, text, text) to authenticated;

revoke all on function public.organization_members(uuid) from public, anon, authenticated, service_role;
grant execute on function public.organization_members(uuid) to authenticated;

revoke all on function public.save_operator(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.save_operator(uuid, uuid, text) to authenticated;

revoke all on function public.set_operator_member(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_operator_member(uuid, uuid, uuid) to authenticated;

revoke all on function public.start_assignment(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.start_assignment(uuid, uuid, uuid) to authenticated;

revoke all on function public.end_assignment(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.end_assignment(uuid, uuid, integer) to authenticated;

revoke all on function public.correct_assignment_dates(uuid, uuid, integer, timestamptz, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.correct_assignment_dates(uuid, uuid, integer, timestamptz, timestamptz, text) to authenticated;

commit;
