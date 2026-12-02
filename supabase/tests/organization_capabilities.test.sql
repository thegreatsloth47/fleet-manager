begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333'),
  ('44444444-4444-4444-8444-444444444444'),
  ('55555555-5555-4555-8555-555555555555');
insert into public.organizations (id, name) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Capabilities A'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Capabilities B');
insert into public.memberships (organization_id, user_id, role, status) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'admin', 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '33333333-3333-4333-8333-333333333333', 'read_only', 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '44444444-4444-4444-8444-444444444444', 'driver', 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '55555555-5555-4555-8555-555555555555', 'owner', 'revoked');
insert into public.assets (id, organization_id, asset_type, name)
values ('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','vehicle','Van A');

select is((select count(*) from public.organization_capabilities where enabled), 6::bigint, 'Direct inserts initialize the three enabled settings');
-- Reconstruct an organization with no capability rows and exercise the exact
-- initializer used for the migration backfill.
delete from public.organization_capabilities where organization_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select lives_ok($$select public.seed_organization_capabilities(null)$$, 'Backfill accepts a mix of initialized and existing organizations');
select is((select count(*) from public.organization_capabilities where enabled), 6::bigint, 'Backfill creates all missing defaults once');
select is((select count(*) from public.organization_capability_events), 0::bigint, 'Defaults and backfill do not create audit events');
select throws_ok($$insert into public.organization_capabilities values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','issues',true)$$, '23514', null, 'Unknown database keys rejected');

create function pg_temp.settings(expected integer, changes jsonb) returns integer language sql as $$
  select public.save_organization_capabilities('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expected, changes);
$$;
create function pg_temp.meter(changes jsonb default '{}') returns uuid language sql as $$
  select public.record_meter_command(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001',
    '{"command_id":"c0000000-0000-4000-8000-000000000001","action":"baseline","unit":"mi","physical":"100","baseline_usage":"100","observed_at":"2020-01-01T00:00:00Z"}'::jsonb || changes
  );
$$;
create function pg_temp.service(changes jsonb default '{}') returns uuid language sql as $$
  select public.save_service(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001',
    '{"command_id":"d0000000-0000-4000-8000-000000000001","id":"d1000000-0000-4000-8000-000000000001","expected_version":0,
    "action":"save","title":"Completed service","service_date":"2020-01-02","provider":null,"notes":null,"reason":null,
    "currency":"USD","cost_cents":null,"total_distance":"100","schedule_ids":["e1000000-0000-4000-8000-000000000001"]}'::jsonb || changes
  );
$$;

set local role anon;
select throws_ok($$select pg_temp.settings(0, '{}')$$, '42501', null, 'Anonymous cannot call settings command');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select set_config('test.capability_org', public.create_organization('Capabilities signup')::text, true);
select ok((select version = 0 and meters and maintenance and service from public.organization_capability_settings(current_setting('test.capability_org')::uuid)), 'Signup returns one consistent version-zero snapshot');
select throws_ok($$select public.save_organization_capabilities('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',0,'{"service":false}')$$, '42501', null, 'A foreign organization cannot be configured');
select is((select count(*) from public.organization_capability_settings('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')), 0::bigint, 'A foreign organization has no settings snapshot');
select throws_ok($$update public.organization_capabilities set enabled=false$$, '42501', null, 'Clients cannot write capability rows directly');
select throws_ok($$select pg_temp.settings(0, '{"identity":false}')$$, '22023', null, 'Mandatory identity is not configurable');
select throws_ok($$select pg_temp.settings(0, '{"meters":"false"}')$$, '22023', null, 'Values must be booleans');
select throws_ok($$select pg_temp.settings(0, '{"meters":false,"service":false}')$$, '23514', null, 'Invalid batches are atomic');
select is(pg_temp.settings(0, '{"service":true}'), 0, 'No-op leaves version at zero after invalid batch');
select is((select count(*) from public.organization_capability_events), 0::bigint, 'Invalid and unchanged batches create no audit events');

select lives_ok($$select pg_temp.meter()$$, 'Enabled meters accept baseline');
select public.save_maintenance('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',null,'{"id":"e0000000-0000-4000-8000-000000000001","expected_version":0,"name":"Oil","distance_interval":100,"distance_unit":"mi","time_interval":null,"time_unit":null,"upcoming_percent":10,"due_percent":5,"enabled":true}');
select public.save_maintenance('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','{"id":"e1000000-0000-4000-8000-000000000001","expected_version":0,"name":"Oil","distance_interval":100,"distance_unit":"mi","time_interval":null,"time_unit":null,"upcoming_percent":10,"due_percent":5,"template_id":"e0000000-0000-4000-8000-000000000001","next_due_usage":150,"next_due_date":null,"paused":false}');
select lives_ok($$select pg_temp.service()$$, 'Enabled service can apply an effect');
select is(pg_temp.settings(0,'{"maintenance":false}'),1,'Maintenance can be disabled separately');
select throws_ok($$select pg_temp.service('{"command_id":"d0000000-0000-4000-8000-000000000002","id":"d1000000-0000-4000-8000-000000000002"}')$$, 'PT403', 'Organization capability is disabled: maintenance', 'Service cannot apply an effect while maintenance is disabled');
select throws_ok($$select public.save_service('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','{"command_id":"d0000000-0000-4000-8000-000000000002","id":"d1000000-0000-4000-8000-000000000001","expected_version":1,"action":"void","reason":"Duplicate"}')$$, 'PT403', 'Organization capability is disabled: maintenance', 'Voiding cannot reverse effects while maintenance is disabled');
select is((select count(*) from public.service_schedule_effects),1::bigint,'Rejected effects leave original history intact');
select throws_ok($$select public.save_maintenance('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',null,'{}')$$, 'PT403', null, 'Disabled maintenance gates the template command');
select throws_ok($$select public.save_maintenance('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','{}')$$, 'PT403', null, 'Disabled maintenance gates the assignment command');

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select is(pg_temp.settings(1,'{"meters":false,"service":false}'),2,'Admin batch increments version once');
select is((select count(*) from public.organization_capability_events where version=2 and actor_id='22222222-2222-4222-8222-222222222222' and previous_enabled and not new_enabled and recorded_at is not null),2::bigint,'Both changes record the actual actor and same resulting version');
select throws_ok($$select pg_temp.settings(1, '{}')$$, 'PT409', null, 'Stale no-op cannot hide a version conflict');
select throws_ok($$delete from public.organization_capability_events$$, '42501', null, 'Audit is append-only for clients');
select throws_ok($$select pg_temp.service('{"command_id":"d0000000-0000-4000-8000-000000000002"}')$$, 'PT403', null, 'Disabled service rejects new writes');
select throws_ok($$select pg_temp.meter('{"command_id":"c0000000-0000-4000-8000-000000000002","action":"void"}')$$, 'PT403', null, 'Disabled meters reject voids');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select is((select count(*) from public.service_records),1::bigint,'Reader still sees previously recorded service while disabled');

select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select lives_ok($$select pg_temp.meter()$$, 'Disabled meters acknowledge an exact completed replay');
select lives_ok($$select pg_temp.service()$$, 'Disabled service acknowledges an exact completed replay');
select is((select count(*) from public.service_revisions),1::bigint,'Replaying creates no service revision');
select is((select count(*) from public.meter_entries),1::bigint,'Replaying creates no meter entry');
select is(pg_temp.settings(2,'{"service":true}'),3,'Service can run independently with meters and maintenance disabled');
select throws_ok($$select pg_temp.service('{"command_id":"d0000000-0000-4000-8000-000000000002","id":"d1000000-0000-4000-8000-000000000002","schedule_ids":[]}')$$, 'PT403', 'Organization capability is disabled: meters', 'New service mileage requires meters');
select lives_ok($$select pg_temp.service('{"command_id":"d0000000-0000-4000-8000-000000000002","id":"d1000000-0000-4000-8000-000000000002","total_distance":null,"schedule_ids":[]}')$$, 'Standalone service without mileage is allowed');
select throws_ok($$select pg_temp.service('{"command_id":"d0000000-0000-4000-8000-000000000003","expected_version":1,"reason":"Corrected","total_distance":null}')$$, 'PT403', 'Organization capability is disabled: meters', 'Removing a recorded distance is a mileage change');
select lives_ok($$select pg_temp.service('{"command_id":"d0000000-0000-4000-8000-000000000003","expected_version":1,"title":"Corrected title","reason":"Typo"}')$$, 'Metadata edit preserves existing mileage and schedule effects');
select is((select count(*) from public.service_schedule_effects),1::bigint,'Metadata edit does not reverse or reapply maintenance');

select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select is((select count(*) from public.organization_capabilities),3::bigint,'Reader sees own tenant settings');
select is((select count(*) from public.organization_capability_events),0::bigint,'Reader cannot see management audit');
select throws_ok($$select pg_temp.settings(3,'{"service":false}')$$, '42501', null, 'Reader cannot edit settings');
select is((select count(*) from public.meter_history('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001')),1::bigint,'Reader still sees disabled mileage history');
select is((select count(*) from public.maintenance_assignments),1::bigint,'Reader still sees disabled maintenance history');
select is((select count(*) from public.service_records),2::bigint,'Reader still sees service history');

select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select is((select count(*) from public.organization_capabilities),0::bigint,'Driver cannot read capability settings');
select throws_ok($$select pg_temp.settings(3,'{}')$$, '42501', null, 'Driver cannot edit settings');
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select is((select count(*) from public.organization_capabilities),0::bigint,'Revoked membership cannot read settings');
select throws_ok($$select pg_temp.settings(3,'{}')$$, '42501', null, 'Revoked owner cannot edit');

reset role;
update public.organizations set status='archived' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select throws_ok($$select pg_temp.settings(3,'{"service":false}')$$, '42501', null, 'Archived organization settings are read-only');
select is(public.save_organization_capabilities(current_setting('test.capability_org')::uuid,0,'{"service":false}'),1,'Signup organization can create retained audit history');
set local role service_role;
select throws_ok($$update public.organizations set capability_version=999$$, '42501', null, 'Service role cannot overwrite the configuration version');
select throws_ok($$insert into public.organizations (name,capability_version) values ('Bypass',1)$$, '23514', null, 'Direct provisioning cannot start at a nonzero version');
select throws_ok($$delete from public.organization_capability_events$$, '42501', null, 'Service role cannot erase audit history');
select throws_ok($$update public.organization_capabilities set enabled=true$$, '42501', null, 'Service role cannot bypass command and audit');

reset role;
delete from public.memberships where organization_id=current_setting('test.capability_org')::uuid;
select throws_ok($$delete from public.organizations where id=current_setting('test.capability_org')::uuid$$, '23503', null, 'Organizations with events require explicit audit retention review before deletion');
delete from public.organizations where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select is((select count(*) from public.organization_capabilities where organization_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),0::bigint,'Deleting an unused fixture organization cleans its default rows');
select * from finish();
rollback;
