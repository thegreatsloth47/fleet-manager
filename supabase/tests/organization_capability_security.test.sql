begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok(not has_any_column_privilege(role_name, 'public.organizations', 'UPDATE'),
  role_name || ' cannot update organization metadata or capability_version')
from unnest(array['anon','authenticated','service_role']) as role_name;
select ok(not has_function_privilege(role_name, signature, 'EXECUTE'),
  role_name || ' cannot execute ' || signature)
from unnest(array['anon','authenticated','service_role']) as role_name
cross join unnest(array[
  'public.seed_organization_capabilities(uuid)',
  'public.initialize_organization_capabilities()',
  'public.lock_organization_capabilities(uuid,boolean)',
  'public.require_organization_capability(uuid,text)'
]) as signature;
select is(has_function_privilege(role_name, signature, 'EXECUTE'), role_name = 'authenticated',
  role_name || ' application RPC permission for ' || signature)
from unnest(array['anon','authenticated','service_role']) as role_name
cross join unnest(array[
  'public.organization_capability_settings(uuid)',
  'public.save_organization_capabilities(uuid,integer,jsonb)'
]) as signature;

insert into auth.users (id) values ('65100000-0000-4000-8000-000000000001'), ('65100000-0000-4000-8000-000000000002');
-- Simulate isolated fixture setup and teardown after F04. The enclosing
-- rollback restores the production-default membership ACL.
grant insert, update, delete on public.memberships to service_role;
set local role service_role;
insert into public.organizations(id, name) values
  ('65100000-0000-4000-8000-000000000003', 'Isolated fixture'),
  ('65100000-0000-4000-8000-000000000004', 'Retained audit tenant');
select is((select count(*) from public.organization_capabilities where organization_id = '65100000-0000-4000-8000-000000000003' and enabled), 3::bigint,
  'Service role provisions and reads org defaults despite having no UPDATE');
insert into public.memberships (organization_id, user_id, role) values
  ('65100000-0000-4000-8000-000000000003','65100000-0000-4000-8000-000000000001','owner'),
  ('65100000-0000-4000-8000-000000000004','65100000-0000-4000-8000-000000000002','owner');
select lives_ok($$insert into public.memberships (organization_id, user_id, role, status) values
  ('65100000-0000-4000-8000-000000000003','65100000-0000-4000-8000-000000000001','owner','active')
  on conflict (organization_id,user_id) do update set status=excluded.status$$,
  'Isolated fixture service role can use its existing exact membership upsert');
set local role authenticated;
select set_config('request.jwt.claim.sub','65100000-0000-4000-8000-000000000001',true);
select is(public.save_organization_capabilities('65100000-0000-4000-8000-000000000003',0,'{"service":false}'),1,'Fixture generates real audit event');
select set_config('request.jwt.claim.sub','65100000-0000-4000-8000-000000000002',true);
select is(public.save_organization_capabilities('65100000-0000-4000-8000-000000000004',0,'{"service":false}'),1,'A second tenant has its own audit event');

set local role service_role;
select throws_ok($$delete from public.organization_capability_events$$,'42501',null,'Default service role cannot erase audit');
delete from public.memberships where organization_id in ('65100000-0000-4000-8000-000000000003','65100000-0000-4000-8000-000000000004');
select throws_ok($$delete from public.organizations where id='65100000-0000-4000-8000-000000000004'$$,'23503',null,'Retention still blocks organization deletion after membership removal');
reset role;

-- Model the isolated-only provisioning grant inside this rolled-back test.
grant delete on public.organization_capability_events to service_role;
set local role service_role;
delete from public.organization_capability_events
where organization_id='65100000-0000-4000-8000-000000000003' and version=1
  and capability_key='service' and actor_id='65100000-0000-4000-8000-000000000001';
select lives_ok($$delete from public.organizations where id='65100000-0000-4000-8000-000000000003'$$,'Fixture organization deletes after exact event cleanup');
select is((select count(*) from public.organization_capabilities where organization_id='65100000-0000-4000-8000-000000000003'),0::bigint,'Organization deletion cascades default capability rows');
select is((select count(*) from public.organization_capability_events where organization_id='65100000-0000-4000-8000-000000000003'),0::bigint,'No fixture events survive organization cleanup');
reset role;
select lives_ok($$delete from auth.users where id='65100000-0000-4000-8000-000000000001'$$,'Fixture actor is removed after tenant cleanup');
select lives_ok($$delete from auth.users where id='65100000-0000-4000-8000-000000000002'$$,'Historical actor UUID intentionally does not prevent Auth deletion');
select is((select count(*) from public.organization_capability_events where organization_id='65100000-0000-4000-8000-000000000004' and actor_id='65100000-0000-4000-8000-000000000002'),1::bigint,'The other tenant retains its audit and historical actor UUID');
select * from finish();
rollback;
