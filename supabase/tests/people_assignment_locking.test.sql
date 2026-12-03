begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Same disposable authenticated Docker connection as the F03 concurrency suite.
select dblink_connect(session_name, format(
  'host=%s port=%s dbname=%L user=postgres password=postgres options=-cstatement_timeout=10000',
  host(inet_server_addr()), current_setting('port'), current_database()
)) from unnest(array['first', 'second']) as session_name;
select dblink_exec('first', $remote$
  begin;
  insert into auth.users (id,email,email_confirmed_at) values
    ('04100000-0000-4000-8000-000000000001','first@example.com',now()),
    ('04100000-0000-4000-8000-000000000002','second@example.com',now()),
    ('04100000-0000-4000-8000-000000000003','invite@example.com',now());
  insert into public.organizations (id,name) values ('04100000-0000-4000-8000-000000000010','People concurrency');
  insert into public.memberships (organization_id,user_id,role) values
    ('04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000001','owner'),
    ('04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000002','owner');
  insert into public.assets (id,organization_id,asset_type,name) values
    ('04100000-0000-4000-8000-000000000011','04100000-0000-4000-8000-000000000010','vehicle','Van');
  insert into public.operators (id,organization_id,name) values
    ('04100000-0000-4000-8000-000000000012','04100000-0000-4000-8000-000000000010','Operator'),
    ('04100000-0000-4000-8000-000000000015','04100000-0000-4000-8000-000000000010','Retiring operator');
  -- Deterministic disposable token, so no generated bearer token crosses the
  -- connection boundary or appears in a test result.
  insert into public.organization_invitations (id, organization_id, email, role, issuer_id, token_digest, issued_at, expires_at)
    select '04100000-0000-4000-8000-000000000013','04100000-0000-4000-8000-000000000010',
      'invite@example.com','driver','04100000-0000-4000-8000-000000000002',
      sha256(convert_to(repeat('0',64),'UTF8')), now(),now()+interval '168 hours';
  insert into public.organization_invitations (id, organization_id, email, role, issuer_id, token_digest, issued_at, expires_at)
    select '04100000-0000-4000-8000-000000000014','04100000-0000-4000-8000-000000000010',
      'another-invite@example.com','driver','04100000-0000-4000-8000-000000000002',
      sha256(convert_to(repeat('1',64),'UTF8')), now(),now()+interval '168 hours';
  -- The second invitation uses a different fixture address to preserve uniqueness.
  insert into auth.users (id,email,email_confirmed_at) values
    ('04100000-0000-4000-8000-000000000004','another-invite@example.com',now());
  commit;
$remote$);

create function pg_temp.actor(session_name text, suffix integer) returns text language sql as $$
  select dblink_exec(session_name, format('set role authenticated; set request.jwt.claim.sub=%L',
    '04100000-0000-4000-8000-' || lpad(suffix::text,12,'0')));
$$;
create temporary table people_pids (session_name text, pid integer);
insert into people_pids
select name, p.pid from unnest(array['first','second']) as name
cross join lateral dblink(name, 'select pg_backend_pid()') as p(pid integer);
create function pg_temp.second_waits_for_first() returns boolean language plpgsql as $$
declare
  waiter integer := (select pid from people_pids where session_name='second');
  blocker integer := (select pid from people_pids where session_name='first');
begin
  for attempt in 1..100 loop
    if blocker = any(pg_blocking_pids(waiter)) then return true; end if;
    perform pg_sleep(0.02);
  end loop;
  return false;
end;
$$;

select pg_temp.actor('first',1);
select pg_temp.actor('second',2);
select dblink_exec('first','begin');
select is(result.version,1,'First owner can demote themselves while another owner exists')
from dblink('first',$remote$select public.change_membership(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000001',0,'set_role','admin')$remote$) as result(version integer);
select dblink_send_query('second',$remote$select public.change_membership(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000002',0,'revoke')$remote$);
select ok(pg_temp.second_waits_for_first(),'Competing owner removal waits on organization lock');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(version integer);
select ok(position('last active owner' in dblink_error_message('second')) > 0,'Waiting removal rechecks last-owner invariant');
select * from dblink_get_result('second',false) as result(version integer);

select pg_temp.actor('first',2);
select pg_temp.actor('second',3);
select dblink_exec('first','begin');
select dblink_exec('first',$remote$do $cmd$begin
  perform public.resend_invitation('04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000013');
end$cmd$;$remote$);
select dblink_send_query('second',$remote$select public.accept_invitation(repeat('0',64))$remote$);
select ok(pg_temp.second_waits_for_first(),'Redemption waits for in-flight rotation');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(organization_id uuid);
select ok(position('Invitation is unavailable' in dblink_error_message('second')) > 0,'Waiting redemption cannot use the old digest');
select * from dblink_get_result('second',false) as result(organization_id uuid);

select pg_temp.actor('second',4);
select dblink_exec('first','begin');
select dblink_exec('first',$remote$do $cmd$begin
  perform public.cancel_invitation('04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000014');
end$cmd$;$remote$);
select dblink_send_query('second',$remote$select public.accept_invitation(repeat('1',64))$remote$);
select ok(pg_temp.second_waits_for_first(),'Redemption waits for in-flight cancellation');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(organization_id uuid);
select ok(position('Invitation is unavailable' in dblink_error_message('second')) > 0,'Waiting redemption cannot accept a cancelled invitation');
select * from dblink_get_result('second',false) as result(organization_id uuid);

select pg_temp.actor('second',2);
select dblink_exec('first','begin');
select * from dblink('first',$remote$select public.archive_operator(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000015','Retired')$remote$) as result(operator_id uuid);
select dblink_send_query('second',$remote$select public.start_assignment(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000011','04100000-0000-4000-8000-000000000015')$remote$);
select ok(pg_temp.second_waits_for_first(),'Assignment start waits for operator retirement');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(assignment_id uuid);
select ok(position('Active operator not found' in dblink_error_message('second')) > 0,'Waiting assignment cannot open for a retired operator');
select * from dblink_get_result('second',false) as result(assignment_id uuid);

select pg_temp.actor('second',2);
select dblink_exec('first','begin');
select * from dblink('first',$remote$select public.archive_vehicle(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000011')$remote$) as result(asset_id uuid);
select dblink_send_query('second',$remote$select public.start_assignment(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000011','04100000-0000-4000-8000-000000000012')$remote$);
select ok(pg_temp.second_waits_for_first(),'Assignment start waits for archive on vehicle lock');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(assignment_id uuid);
select ok(position('Active vehicle not found' in dblink_error_message('second')) > 0,'Waiting assignment cannot open on archived vehicle');
select * from dblink_get_result('second',false) as result(assignment_id uuid);

select pg_temp.actor('second',1);
select dblink_exec('first','begin');
select * from dblink('first',$remote$select public.change_membership(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000001',1,'revoke')$remote$) as result(version integer);
select dblink_send_query('second',$remote$select public.set_operator_member(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000012',auth.uid())$remote$);
select ok(pg_temp.second_waits_for_first(),'Link waits for revocation under the organization lock');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(link_result text);
select ok(position('Organization management access required' in dblink_error_message('second')) > 0,'Waiting editor cannot link after revocation');
select * from dblink_get_result('second',false) as result(link_result text);
select is((select count(*) from public.vehicle_assignments where organization_id='04100000-0000-4000-8000-000000000010'),0::bigint,'Racing start leaves no assignment');

-- The legacy vehicle RPC must also take the organization lock before writing.
select * from dblink('first',$remote$select public.change_membership(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000001',2,'reactivate','admin')$remote$) as result(version integer);
select dblink_exec('first','begin');
select * from dblink('first',$remote$select public.change_membership(
  '04100000-0000-4000-8000-000000000010','04100000-0000-4000-8000-000000000001',3,'revoke')$remote$) as result(version integer);
select dblink_send_query('second',$remote$select public.save_vehicle(
  '04100000-0000-4000-8000-000000000010',null,'Race writer','active',
  null,null,null,null,null,null,null)$remote$);
select ok(pg_temp.second_waits_for_first(),'Vehicle write waits for membership revocation');
select dblink_exec('first','commit');
select * from dblink_get_result('second',false) as result(asset_id uuid);
select ok(position('Organization management access required' in dblink_error_message('second')) > 0,'Waiting vehicle writer rechecks membership');
select * from dblink_get_result('second',false) as result(asset_id uuid);
select is((select count(*) from public.assets where organization_id='04100000-0000-4000-8000-000000000010'),1::bigint,'Revoked vehicle writer left no new asset');

select dblink_exec('first',$remote$
  reset role;
  begin;
  delete from public.organization_invitations where organization_id='04100000-0000-4000-8000-000000000010';
  delete from public.operator_identity_events where organization_id='04100000-0000-4000-8000-000000000010';
  delete from public.operators where organization_id='04100000-0000-4000-8000-000000000010';
  delete from public.assets where organization_id='04100000-0000-4000-8000-000000000010';
  delete from public.memberships where organization_id='04100000-0000-4000-8000-000000000010';
  delete from public.organizations where id='04100000-0000-4000-8000-000000000010';
  delete from auth.users where id in ('04100000-0000-4000-8000-000000000001','04100000-0000-4000-8000-000000000002','04100000-0000-4000-8000-000000000003','04100000-0000-4000-8000-000000000004');
  commit;
$remote$);
select dblink_disconnect(session_name) from unnest(array['first','second']) as session_name;
select * from finish();
rollback;
