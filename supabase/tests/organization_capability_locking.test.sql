-- Two real Postgres sessions against the local Supabase test database.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;
select plan(12);

-- Connect to the disposable Supabase container on the same Docker network
-- used by pg_prove. Loopback uses trust, which dblink disallows for this role.
select dblink_connect(connection, format(
  'host=%s port=%s dbname=%L user=postgres password=postgres options=-cstatement_timeout=10000',
  host(inet_server_addr()), current_setting('port'), current_database()
)) from unnest(array['domain', 'config']) as connection;
select dblink_exec('domain', $remote$
  begin;
  insert into auth.users (id) values ('65000000-0000-4000-8000-000000000001');
  insert into public.organizations (id, name) values ('65000000-0000-4000-8000-000000000002', 'Capability concurrency fixture');
  insert into public.memberships (organization_id, user_id, role)
    values ('65000000-0000-4000-8000-000000000002','65000000-0000-4000-8000-000000000001','owner');
  insert into public.assets (id, organization_id, asset_type, name)
    values ('65000000-0000-4000-8000-000000000003','65000000-0000-4000-8000-000000000002','vehicle','Lock test');
  commit;
$remote$);
select dblink_exec(connection, $remote$
  set role authenticated;
  set request.jwt.claim.sub = '65000000-0000-4000-8000-000000000001';
$remote$) from unnest(array['domain', 'config']) as connection;

create temporary table capability_test_pids (connection text, pid integer);
insert into capability_test_pids
select name, remote.pid from unnest(array['domain', 'config']) as name
cross join lateral dblink(name, 'select pg_backend_pid()') as remote(pid integer);
create function pg_temp.wait_for_capability_lock(waiting text, blocking text)
returns boolean language plpgsql as $$
declare
  waiter integer := (select pid from capability_test_pids where connection = waiting);
  blocker integer := (select pid from capability_test_pids where connection = blocking);
begin
  for attempt in 1..100 loop
    if blocker = any(pg_blocking_pids(waiter)) then return true; end if;
    perform pg_sleep(0.02);
  end loop;
  return false;
end;
$$;
create temporary table capability_test_commands (name text, statement text);
insert into capability_test_commands values
  ('baseline', $remote$select public.record_meter_command(
    '65000000-0000-4000-8000-000000000002','65000000-0000-4000-8000-000000000003',
    '{"command_id":"65000000-0000-4000-8000-000000000004","action":"baseline","unit":"mi","observed_at":"2020-01-01T00:00:00Z","physical":"100","baseline_usage":"100"}'
  )$remote$),
  ('disable', $remote$select public.save_organization_capabilities(
    '65000000-0000-4000-8000-000000000002', 0, '{"meters":false,"maintenance":false}'
  )$remote$);

-- First a domain write holds the shared lock until its transaction finishes.
select dblink_exec('domain', 'begin');
select is(result.id, '65000000-0000-4000-8000-000000000004'::uuid, 'The first write ran while mileage was enabled')
from dblink('domain', (select statement from capability_test_commands where name = 'baseline')) as result(id uuid);
select dblink_exec('config', 'begin');
select dblink_send_query('config', (select statement from capability_test_commands where name = 'disable'));
select ok(pg_temp.wait_for_capability_lock('config', 'domain'), 'Disable waits for the in-flight domain transaction');
select dblink_exec('domain', 'rollback');
select is(result.version, 1, 'Disable completes once the domain lock is released')
from dblink_get_result('config') as result(version integer);
select * from dblink_get_result('config') as result(version integer);
select dblink_exec('config', 'rollback');

-- Then the settings transaction wins and the waiting writer reads the
-- committed flag after acquiring its lock, even though it began earlier.
select dblink_exec('config', 'begin');
select * from dblink('config', (select statement from capability_test_commands where name = 'disable')) as result(version integer);
select dblink_send_query('domain', (select statement from capability_test_commands where name = 'baseline'));
select ok(pg_temp.wait_for_capability_lock('domain', 'config'), 'Domain write waits for an in-flight disable');
select dblink_exec('config', 'commit');
select * from dblink_get_result('domain', false) as result(id uuid);
select ok(position('Organization capability is disabled: meters' in dblink_error_message('domain')) > 0, 'Waiting writer sees the committed disabled state');
select * from dblink_get_result('domain', false) as result(id uuid);
select is((select count(*) from public.meter_entries where organization_id='65000000-0000-4000-8000-000000000002'), 0::bigint, 'The blocked command did not leave a meter entry');

-- Revocation updates only the membership row. Exercise both orderings
-- against settings, which locks organization first, then membership.
insert into capability_test_commands values
  ('settings', $remote$select public.save_organization_capabilities(
    '65000000-0000-4000-8000-000000000002', 1, '{"service":false}'
  )$remote$),
  ('revoke', $remote$update public.memberships set status='revoked'
    where organization_id='65000000-0000-4000-8000-000000000002'
    and user_id='65000000-0000-4000-8000-000000000001'
    returning status$remote$);
select dblink_exec('domain', 'reset role');
select dblink_exec('config', 'begin');
select is(result.version, 2, 'Settings has the membership locked until commit')
from dblink('config', (select statement from capability_test_commands where name = 'settings')) as result(version integer);
select dblink_exec('domain', 'begin');
select dblink_send_query('domain', (select statement from capability_test_commands where name = 'revoke'));
select ok(pg_temp.wait_for_capability_lock('domain', 'config'), 'Revocation waits for the in-flight settings write');
select dblink_exec('config', 'rollback');
select is(result.status, 'revoked', 'Revocation succeeds after settings releases its lock')
from dblink_get_result('domain') as result(status text);
select * from dblink_get_result('domain') as result(status text);
select dblink_exec('domain', 'rollback');

select dblink_exec('domain', 'begin');
select * from dblink('domain', (select statement from capability_test_commands where name = 'revoke')) as result(status text);
select dblink_send_query('config', (select statement from capability_test_commands where name = 'settings'));
select ok(pg_temp.wait_for_capability_lock('config', 'domain'), 'Settings waits for the revoker instead of using the stale membership');
select dblink_exec('domain', 'commit');
select * from dblink_get_result('config', false) as result(version integer);
select ok(position('Organization management access required' in dblink_error_message('config')) > 0, 'Waiting editor loses access after revocation commits');
select * from dblink_get_result('config', false) as result(version integer);
select is((select capability_version from public.organizations where id='65000000-0000-4000-8000-000000000002'),1,'Rejected settings did not advance the version');

-- Explicit removal by database owner is limited to this disposable test fixture.
-- Application and service roles have no permission to erase these events.
select dblink_exec('config', $remote$
  reset role;
  begin;
  delete from public.organization_capability_events where organization_id='65000000-0000-4000-8000-000000000002';
  delete from public.assets where id='65000000-0000-4000-8000-000000000003';
  delete from public.memberships where organization_id='65000000-0000-4000-8000-000000000002';
  delete from public.organizations where id='65000000-0000-4000-8000-000000000002';
  delete from auth.users where id='65000000-0000-4000-8000-000000000001';
  commit;
$remote$);
select dblink_disconnect(connection) from unnest(array['domain', 'config']) as connection;
select * from finish();
rollback;
