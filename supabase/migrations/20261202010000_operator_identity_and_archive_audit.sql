begin;

alter table public.operators add column archived_at timestamptz
  check (archived_at is null or (isfinite(archived_at) and member_user_id is null));

create table public.operator_identity_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  operator_id uuid not null,
  actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('rename', 'link', 'membership_revoked', 'archive')),
  reason text not null check (length(reason) between 1 and 1000 and reason ~ '[^[:space:]]'),
  previous_name text not null,
  new_name text not null,
  previous_member_user_id uuid,
  new_member_user_id uuid,
  previous_archived_at timestamptz,
  new_archived_at timestamptz,
  foreign key (organization_id, operator_id) references public.operators(organization_id, id)
);
create index operator_identity_events_history on public.operator_identity_events(organization_id, operator_id, id);
alter table public.operator_identity_events enable row level security;
revoke all on public.operator_identity_events from public, anon, authenticated, service_role;
grant select on public.operator_identity_events to authenticated, service_role;
create policy operator_identity_events_manager_read on public.operator_identity_events for select to authenticated
using (exists (
  select 1 from public.memberships m where m.organization_id = operator_identity_events.organization_id
    and m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner', 'admin')
));

create function public.record_operator_identity_change(
  previous_operator public.operators, updated_operator public.operators, change_action text, change_reason text
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if change_reason is null or length(btrim(change_reason)) > 1000 or change_reason !~ '[^[:space:]]' then
    raise exception 'Operator identity change requires a reason' using errcode = '22023';
  end if;
  insert into public.operator_identity_events (
    organization_id, operator_id, actor_id, action, reason, previous_name, new_name,
    previous_member_user_id, new_member_user_id, previous_archived_at, new_archived_at
  ) values (
    previous_operator.organization_id, previous_operator.id, auth.uid(), change_action, btrim(change_reason),
    previous_operator.name, updated_operator.name, previous_operator.member_user_id, updated_operator.member_user_id,
    previous_operator.archived_at, updated_operator.archived_at
  );
end;
$$;
revoke all on function public.record_operator_identity_change(public.operators, public.operators, text, text)
  from public, anon, authenticated, service_role;

-- The old signatures would otherwise allow changes without a reason. Default
-- the reason only for creation, unchanged names, and unchanged links.
drop function public.save_operator(uuid, uuid, text);
create function public.save_operator(
  target_organization_id uuid, target_operator_id uuid, operator_name text, correction_reason text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  before_change public.operators%rowtype;
  after_change public.operators%rowtype;
begin
  perform public.people_manager(target_organization_id, false);
  if target_operator_id is null then
    insert into public.operators (organization_id, name) values (target_organization_id, btrim(operator_name))
      returning * into after_change;
  else
    select * into before_change from public.operators o where o.organization_id = target_organization_id
      and o.id = target_operator_id and o.archived_at is null for update;
    if not found then raise exception 'Active operator not found' using errcode = 'P0002'; end if;
    if before_change.name = btrim(operator_name) then return before_change.id; end if;
    update public.operators o set name = btrim(operator_name)
      where o.organization_id = target_organization_id and o.id = target_operator_id returning * into after_change;
    perform public.record_operator_identity_change(before_change, after_change, 'rename', correction_reason);
  end if;
  return after_change.id;
end;
$$;
revoke all on function public.save_operator(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.save_operator(uuid, uuid, text, text) to authenticated;

drop function public.set_operator_member(uuid, uuid, uuid);
create function public.set_operator_member(
  target_organization_id uuid, target_operator_id uuid, target_user_id uuid, correction_reason text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  before_change public.operators%rowtype;
  after_change public.operators%rowtype;
begin
  perform public.people_manager(target_organization_id, true);
  if target_user_id is not null and not exists (select 1 from public.memberships m
    where m.organization_id = target_organization_id and m.user_id = target_user_id and m.status = 'active') then
    raise exception 'Active membership not found' using errcode = 'P0002';
  end if;
  select * into before_change from public.operators o where o.organization_id = target_organization_id
    and o.id = target_operator_id and o.archived_at is null for update;
  if not found then raise exception 'Active operator not found' using errcode = 'P0002'; end if;
  if before_change.member_user_id is not distinct from target_user_id then return; end if;
  update public.operators o set member_user_id = target_user_id
    where o.organization_id = target_organization_id and o.id = target_operator_id returning * into after_change;
  perform public.record_operator_identity_change(before_change, after_change, 'link', correction_reason);
end;
$$;
revoke all on function public.set_operator_member(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_operator_member(uuid, uuid, uuid, text) to authenticated;

create function public.archive_operator(target_organization_id uuid, target_operator_id uuid, archive_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  before_change public.operators%rowtype;
  after_change public.operators%rowtype;
begin
  -- An exclusive organization lock orders retirement against new assignments
  -- before taking any operator lock, without introducing a reverse asset lock.
  perform public.people_manager(target_organization_id, true);
  select * into before_change from public.operators o where o.organization_id = target_organization_id
    and o.id = target_operator_id for update;
  if not found then raise exception 'Operator not found' using errcode = 'P0002'; end if;
  if before_change.archived_at is not null then return before_change.id; end if;
  if exists (select 1 from public.vehicle_assignments v where v.organization_id = target_organization_id
    and v.operator_id = target_operator_id and v.closed_at is null) then
    raise exception 'Close active assignments before archiving the operator' using errcode = 'PT409';
  end if;
  update public.operators o set archived_at = clock_timestamp(), member_user_id = null
    where o.organization_id = target_organization_id and o.id = target_operator_id returning * into after_change;
  perform public.record_operator_identity_change(before_change, after_change, 'archive', archive_reason);
  return after_change.id;
end;
$$;
revoke all on function public.archive_operator(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.archive_operator(uuid, uuid, text) to authenticated;

-- Enforce the new reason for all future archival events without changing any
-- append-only rows written by a prior deployment.
alter table public.assignment_events add constraint assignment_archive_reason
  check (action <> 'archive' or (reason is not null and reason ~ '[^[:space:]]')) not valid;

create or replace function public.change_membership(target_organization_id uuid, target_user_id uuid,
  expected_version integer, action text, new_role text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  current_member public.memberships%rowtype;
  before_unlink public.operators%rowtype;
  after_unlink public.operators%rowtype;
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
    select * into before_unlink from public.operators o
      where o.organization_id = target_organization_id and o.member_user_id = target_user_id for update;
    if found then
      update public.operators o set member_user_id = null
        where o.organization_id = target_organization_id and o.id = before_unlink.id returning * into after_unlink;
      perform public.record_operator_identity_change(before_unlink, after_unlink, 'membership_revoked', 'Membership revoked');
    end if;
  end if;
  return current_member.version + 1;
end;
$$;

create or replace function public.start_assignment(target_organization_id uuid, target_asset_id uuid, target_operator_id uuid)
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
    and o.id = target_operator_id and o.archived_at is null for share;
  if not found then raise exception 'Active operator not found' using errcode = 'P0002'; end if;
  opened := clock_timestamp();
  insert into public.vehicle_assignments (organization_id, asset_id, operator_id, opened_at, effective_start)
    values (target_organization_id, target_asset_id, target_operator_id, opened, opened)
    returning id into saved_id;
  insert into public.assignment_events (organization_id, assignment_id, version, action, actor_id, new_start)
    values (target_organization_id, saved_id, 1, 'start', auth.uid(), opened);
  return saved_id;
end;
$$;

create or replace function public.close_vehicle_assignments(target_organization_id uuid, target_asset_id uuid,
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
    (organization_id, assignment_id, version, action, actor_id, reason, previous_start, new_start, new_end)
    select organization_id, id, version, close_action, auth.uid(),
      case when close_action = 'archive' then 'Vehicle archived' end,
      effective_start, effective_start, effective_end
    from closed;
$$;

-- Validate on fresh installs and on upgrades without earlier reasonless audit.
do $$
begin
  if not exists (select 1 from public.assignment_events where action = 'archive'
    and (reason is null or reason !~ '[^[:space:]]')) then
    alter table public.assignment_events validate constraint assignment_archive_reason;
  end if;
end;
$$;

commit;
