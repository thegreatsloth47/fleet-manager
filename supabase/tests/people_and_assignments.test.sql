begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, email_confirmed_at) values
  ('04000000-0000-4000-8000-000000000001','owner@example.com',now()),
  ('04000000-0000-4000-8000-000000000002','admin@example.com',now()),
  ('04000000-0000-4000-8000-000000000003','driver@example.com',now()),
  ('04000000-0000-4000-8000-000000000004','unconfirmed@example.com',null),
  ('04000000-0000-4000-8000-000000000005','outsider@example.com',now()),
  ('04000000-0000-4000-8000-000000000006','other-owner@example.com',now());
insert into public.organizations (id,name) values
  ('04000000-0000-4000-8000-000000000010','Stage 1'),
  ('04000000-0000-4000-8000-000000000020','Foreign');
insert into public.memberships (organization_id,user_id,role) values
  ('04000000-0000-4000-8000-000000000010','04000000-0000-4000-8000-000000000001','owner'),
  ('04000000-0000-4000-8000-000000000010','04000000-0000-4000-8000-000000000002','admin'),
  ('04000000-0000-4000-8000-000000000020','04000000-0000-4000-8000-000000000006','owner');
insert into public.assets (id,organization_id,asset_type,name) values
  ('04000000-0000-4000-8000-000000000011','04000000-0000-4000-8000-000000000010','vehicle','Van'),
  ('04000000-0000-4000-8000-000000000021','04000000-0000-4000-8000-000000000020','vehicle','Foreign van');

create function pg_temp.org() returns uuid language sql immutable as $$select '04000000-0000-4000-8000-000000000010'::uuid$$;
create function pg_temp.vehicle() returns uuid language sql immutable as $$select '04000000-0000-4000-8000-000000000011'::uuid$$;
create temporary table invitations (name text primary key, id uuid, token text);
grant select, insert on invitations to authenticated;
create function pg_temp.issue(label text, email text, role_name text) returns void language sql as $$
  insert into pg_temp.invitations select label, invitation_id, token from public.issue_invitation(pg_temp.org(),email,role_name);
$$;
create function pg_temp.accept(label text) returns uuid language sql as $$
  select public.accept_invitation((select token from pg_temp.invitations where name=label));
$$;
create function pg_temp.actor(id_suffix integer) returns boolean language sql as $$
  select set_config('request.jwt.claim.sub','04000000-0000-4000-8000-' || lpad(id_suffix::text,12,'0'),true) is not null;
$$;

select ok(not has_table_privilege('service_role','public.memberships','INSERT,UPDATE,DELETE,TRUNCATE'),'Runtime service role cannot bypass membership commands');
select ok(not has_table_privilege('service_role','public.assets','UPDATE'),'Runtime service role cannot bypass attributed vehicle archival');
select ok(not has_column_privilege('authenticated','public.organization_invitations','token_digest','SELECT'),'Clients cannot read invitation digests');
select ok(not has_column_privilege('service_role','public.organization_invitations','token_digest','SELECT'),'Fixture role cannot read invitation digests');
select ok(not has_function_privilege('authenticated','public.people_manager(uuid,boolean)','EXECUTE'),'Authorization helper is private');
select ok(not has_function_privilege('authenticated','public.close_vehicle_assignments(uuid,uuid,uuid,timestamptz,text)','EXECUTE'),'Bulk close helper is private');
set local role anon;
select throws_ok($$select public.accept_invitation('')$$,'42501',null,'Anonymous redemption is denied');
set local role authenticated;
select pg_temp.actor(1);
select is((select count(*) from public.memberships),1::bigint,'Membership self-read policy retained');
select is((select count(*) from public.organization_members(pg_temp.org())),2::bigint,'Scoped manager directory sees members');
select throws_ok($$select public.organization_members('04000000-0000-4000-8000-000000000020')$$,'42501',null,'Foreign member directory denied');
select throws_ok($$select public.change_membership(pg_temp.org(),auth.uid(),0,'set_role','admin')$$,'PT409',null,'Last owner cannot be demoted');
select throws_ok($$select public.change_membership(pg_temp.org(),auth.uid(),0,'revoke')$$,'PT409',null,'Last owner cannot be revoked');
select lives_ok($$select pg_temp.issue('elevated','other-owner@example.com','owner')$$,'Owner may invite an owner');

select pg_temp.actor(2);
select throws_ok($$select pg_temp.issue('forbidden','driver@example.com','admin')$$,'42501',null,'Admins cannot invite another admin');
select throws_ok($$select public.cancel_invitation(pg_temp.org(),(select id from invitations where name='elevated'))$$,'42501',null,'Admin cannot cancel owner invitation');
select throws_ok($$select public.resend_invitation(pg_temp.org(),(select id from invitations where name='elevated'))$$,'42501',null,'Admin cannot rotate owner invitation');
select throws_ok($$select public.change_membership(pg_temp.org(),auth.uid(),0,'revoke')$$,'42501',null,'Admin cannot change memberships');
select lives_ok($$select pg_temp.issue('old',' DRIVER@example.com ','driver')$$,'Admin can invite a driver');
select is((select count(*) from public.organization_invitations where email='driver@example.com' and expires_at-issued_at=interval '168 hours'),1::bigint,'Email normalized and expiry exactly seven days');
select throws_ok($$select pg_temp.issue('duplicate','driver@example.com','read_only')$$,'PT409',null,'Cannot create a second unresolved invitation');
insert into invitations select 'rotated', invitation_id, token from public.resend_invitation(pg_temp.org(), (select id from invitations where name='old'));
select ok((select count(distinct token)=2 and min(length(token))=64 from invitations where name in ('old','rotated')),'Rotation replaces the 32-byte token');
select lives_ok($$select pg_temp.issue('unconfirmed','unconfirmed@example.com','read_only')$$,'Admin can invite a reader');
select lives_ok($$select pg_temp.issue('cancelled','outsider@example.com','read_only')$$,'Cancellation fixture created');
select public.cancel_invitation(pg_temp.org(),(select id from invitations where name='cancelled'));
select lives_ok($$select pg_temp.issue('expired','outsider@example.com','read_only')$$,'Cancellation allows a new invitation');
reset role;
update public.organization_invitations set issued_at = now() - interval '192 hours', expires_at = now() - interval '24 hours'
  where id=(select id from invitations where name='expired');
set local role authenticated;

select pg_temp.actor(5);
select set_config('request.jwt.claims','{"email":"driver@example.com"}',true);
select throws_ok($$select pg_temp.accept('expired')$$,'42501',null,'Matching email cannot redeem expired invitation');
select pg_temp.actor(2);
insert into invitations select 'expired_rotated',invitation_id,token
  from public.resend_invitation(pg_temp.org(), (select id from invitations where name='expired'));
select is((select count(*) from public.organization_invitations where email='outsider@example.com'
  and accepted_at is null and cancelled_at is null and generation=2 and expires_at>clock_timestamp()),1::bigint,
  'Expired invitation rotates in place with one new live generation');
select throws_ok($$select pg_temp.issue('duplicate_after_expiry','outsider@example.com','driver')$$,'PT409',null,'Rotation does not permit a duplicate active invitation');
reset role;
update public.organization_invitations set issued_at = now() - interval '192 hours', expires_at = now() - interval '24 hours'
  where id=(select id from invitations where name='expired_rotated');
set local role authenticated;
select lives_ok($$select public.cancel_invitation(pg_temp.org(),(select id from invitations where name='expired_rotated'))$$,'An expired invitation can be cancelled');
select lives_ok($$select pg_temp.issue('replacement','outsider@example.com','read_only')$$,'A cancelled expired invitation allows a fresh issue');
select is((select count(*) from public.organization_invitations where email='outsider@example.com'
  and accepted_at is null and cancelled_at is null),1::bigint,'Reissue after cancellation leaves exactly one open invitation');
select pg_temp.actor(5);
select throws_ok($$select pg_temp.accept('expired_rotated')$$,'42501',null,'Cancelled expired token stays unusable');
select throws_ok($$select pg_temp.accept('rotated')$$,'42501',null,'Other confirmed email cannot use the invitation');
select throws_ok($$select pg_temp.accept('cancelled')$$,'42501',null,'Matching email cannot use a cancelled invitation');
select pg_temp.actor(4);
select throws_ok($$select pg_temp.accept('unconfirmed')$$,'42501',null,'Unconfirmed email cannot use invitation');
select pg_temp.actor(3);
select throws_ok($$select pg_temp.accept('old')$$,'42501',null,'Superseded token is rejected');
reset role;
update auth.users set email='driver-changed@example.com' where id='04000000-0000-4000-8000-000000000003';
set local role authenticated;
select throws_ok($$select pg_temp.accept('rotated')$$,'42501',null,'Current confirmed email change prevents using an invitation to the previous address, even with the old JWT email');
reset role;
update auth.users set email='driver@example.com',email_confirmed_at=null where id='04000000-0000-4000-8000-000000000003';
set local role authenticated;
select throws_ok($$select pg_temp.accept('rotated')$$,'42501',null,'Changing back to an unconfirmed matching address does not grant access');
reset role;
update auth.users set email_confirmed_at=now() where id='04000000-0000-4000-8000-000000000003';
set local role authenticated;
select is(pg_temp.accept('rotated'),pg_temp.org(),'Confirmed matching recipient redeems once');
select throws_ok($$select pg_temp.accept('rotated')$$,'42501',null,'Consumed token cannot be replayed');
select is((select role from public.memberships),'driver','Assigned role comes from the invitation');
select is((select count(*) from public.assets),0::bigint,'Driver still cannot read vehicles');

select pg_temp.actor(1);
select set_config('test.operator',public.save_operator(pg_temp.org(),null,'Operator A')::text,true);
select set_config('test.other_operator',public.save_operator(pg_temp.org(),null,'Operator B')::text,true);
select throws_ok($$select public.set_operator_member(pg_temp.org(),current_setting('test.operator')::uuid,'04000000-0000-4000-8000-000000000006')$$,'P0002',null,'Foreign membership cannot link');
select throws_ok($$select public.set_operator_member(pg_temp.org(),current_setting('test.operator')::uuid,'04000000-0000-4000-8000-000000000003')$$,'22023',null,'Login link changes require a reason');
select public.set_operator_member(pg_temp.org(),current_setting('test.operator')::uuid,'04000000-0000-4000-8000-000000000003','Confirmed operator login');
select ok((select actor_id=auth.uid() and previous_member_user_id is null and new_member_user_id='04000000-0000-4000-8000-000000000003'
  and previous_name='Operator A' and new_name=previous_name and reason='Confirmed operator login' and recorded_at is not null
  from public.operator_identity_events where action='link'),'Initial link records attributable before and after identity');
select throws_ok($$select public.save_operator(pg_temp.org(),current_setting('test.operator')::uuid,'Corrected Operator',chr(9))$$,'22023',null,'Whitespace-only identity reason rejected');
select is(public.save_operator(pg_temp.org(),current_setting('test.operator')::uuid,'Corrected Operator','Correct spelling'),
  current_setting('test.operator')::uuid,'Name correction keeps the persistent operator ID');
select ok((select actor_id=auth.uid() and previous_name='Operator A' and new_name='Corrected Operator'
  and previous_member_user_id=new_member_user_id and reason='Correct spelling' and recorded_at is not null
  from public.operator_identity_events where action='rename'),'Name correction records old and new names, membership and actor');
select throws_ok($$delete from public.operator_identity_events$$,'42501',null,'Operators have append-only identity history');

select set_config('test.assignment',public.start_assignment(pg_temp.org(),pg_temp.vehicle(),current_setting('test.operator')::uuid)::text,true);
select set_config('test.other_assignment',public.start_assignment(pg_temp.org(),pg_temp.vehicle(),current_setting('test.other_operator')::uuid)::text,true);
select throws_ok($$select public.start_assignment(pg_temp.org(),pg_temp.vehicle(),current_setting('test.operator')::uuid)$$,'23P01',null,'Overlapping pair is denied by database constraint');
select throws_ok($$select public.start_assignment(pg_temp.org(),'04000000-0000-4000-8000-000000000021',current_setting('test.operator')::uuid)$$,'P0002',null,'Foreign asset denied');
select throws_ok($$select public.correct_assignment_dates(pg_temp.org(),current_setting('test.assignment')::uuid,1,'2020-01-01',null,'  ')$$,'22023',null,'Correction reason is mandatory');
select is(public.correct_assignment_dates(pg_temp.org(),current_setting('test.assignment')::uuid,1,'2020-01-01',null,'Corrected log'),2,'Correct live assignment history without changing operational opening');
select ok((select opened_at > effective_start and closed_at is null from public.vehicle_assignments where id=current_setting('test.assignment')::uuid),'Correction only changed historical dates');
select is((select count(*) from public.assignment_events where action='correct' and previous_start > new_start and reason='Corrected log'),1::bigint,'Correction preserves original and new effective dates');

select lives_ok($$select pg_temp.issue('existing','driver@example.com','owner')$$,'Invitation for existing member cannot change their role');
select pg_temp.actor(3);
select throws_ok($$select pg_temp.accept('existing')$$,'42501',null,'Existing membership cannot be overwritten');
select pg_temp.actor(1);
select is(public.change_membership(pg_temp.org(),'04000000-0000-4000-8000-000000000003',0,'revoke'),1,'Owner revokes the driver');
select ok((select member_user_id is null from public.operators where id=current_setting('test.operator')::uuid),'Revocation unlinks the login');
select ok((select actor_id=auth.uid() and previous_member_user_id='04000000-0000-4000-8000-000000000003'
  and new_member_user_id is null and previous_name='Corrected Operator' and new_name=previous_name
  and reason='Membership revoked' and recorded_at is not null
  from public.operator_identity_events where action='membership_revoked'),'Revocation preserves attributable login history');
select pg_temp.actor(3);
select is((select count(*) from public.memberships),0::bigint,'Revoked member loses access with unchanged Auth identity');
select throws_ok($$select pg_temp.accept('existing')$$,'42501',null,'Invite never reactivates revoked membership');
select pg_temp.actor(1);
select throws_ok($$select public.change_membership(pg_temp.org(),'04000000-0000-4000-8000-000000000003',0,'reactivate','driver')$$,'PT409',null,'Stale reactivation is rejected');
select is(public.change_membership(pg_temp.org(),'04000000-0000-4000-8000-000000000003',1,'reactivate','driver'),2,'Owner explicitly reactivates');
select ok((select member_user_id is null from public.operators where id=current_setting('test.operator')::uuid),'Reactivation restores no operator links');

select throws_ok($$select public.archive_operator(pg_temp.org(),current_setting('test.operator')::uuid,'Left fleet')$$,'PT409',null,'Active assignments must be closed before retiring a person record');
select is(public.archive_vehicle(pg_temp.org(),pg_temp.vehicle()),pg_temp.vehicle(),'Archive closes the vehicle');
select is((select count(*) from public.vehicle_assignments where closed_at is not null),2::bigint,'Archive closes all active assignments');
select is((select count(*) from public.assignment_events e
  join public.vehicle_assignments v on (v.organization_id,v.id)=(e.organization_id,e.assignment_id)
  join public.assets a on (a.organization_id,a.id)=(v.organization_id,v.asset_id)
  where e.action='archive' and e.actor_id=auth.uid() and e.reason='Vehicle archived'
    and e.new_end=v.effective_end and v.closed_at=a.archived_at and e.recorded_at>=v.closed_at),
  2::bigint,'Every archive close records the standard reason, actor and matching timestamps');
select public.archive_vehicle(pg_temp.org(),pg_temp.vehicle());
select is((select count(*) from public.assignment_events where action='archive'),2::bigint,'Repeat archive creates no events');
select throws_ok($$select public.correct_assignment_dates(pg_temp.org(),current_setting('test.assignment')::uuid,3,'2020-01-01',null,'Try reopening')$$,'22023',null,'Correction cannot reopen a closed assignment');
select throws_ok($$delete from public.assignment_events$$,'42501',null,'History is append-only for clients');

select is(public.change_membership(pg_temp.org(),'04000000-0000-4000-8000-000000000002',0,'set_role','read_only'),1,'Owner demotes invitation issuer');
select ok((select cancelled_at is not null from public.organization_invitations where id=(select id from invitations where name='unconfirmed')),'Loss of authority cancels outstanding invitations');
reset role;
update public.assets set archived_at=null where id=pg_temp.vehicle();
set local role authenticated;
select is((select count(*) from public.vehicle_assignments where closed_at is null),0::bigint,'Restoring the vehicle never reopens assignments');
select set_config('test.reassigned',public.start_assignment(pg_temp.org(),pg_temp.vehicle(),current_setting('test.operator')::uuid)::text,true);
select throws_ok($$select public.correct_assignment_dates(pg_temp.org(),current_setting('test.reassigned')::uuid,1,'2019-01-01',null,'Overlapping correction')$$,'23P01',null,'Corrected historical dates cannot overlap a prior period');
select is(public.end_assignment(pg_temp.org(),current_setting('test.reassigned')::uuid,1),2,'Manager closes an assignment with a current version');
select is((select count(*) from public.assignment_events where action='end' and actor_id=auth.uid()),1::bigint,'Manual close is attributable');
select is(public.archive_operator(pg_temp.org(),current_setting('test.operator')::uuid,'Retired from fleet'),
  current_setting('test.operator')::uuid,'Retiring the operator preserves the person ID');
select ok((select new_archived_at is not null and previous_archived_at is null and reason='Retired from fleet'
  and actor_id=auth.uid() from public.operator_identity_events where action='archive'),'Retirement is auditable');
select throws_ok($$select public.save_operator(pg_temp.org(),current_setting('test.operator')::uuid,'New person','Reuse slot')$$,'P0002',null,'Retired operator cannot be renamed for reuse');
select throws_ok($$select public.set_operator_member(pg_temp.org(),current_setting('test.operator')::uuid,auth.uid(),'Reuse slot')$$,'P0002',null,'Retired operator cannot acquire a new login');
select throws_ok($$select public.start_assignment(pg_temp.org(),pg_temp.vehicle(),current_setting('test.operator')::uuid)$$,'P0002',null,'Retired operator cannot receive new assignments');
select is((select count(*) from public.vehicle_assignments where operator_id=current_setting('test.operator')::uuid),2::bigint,'Retirement preserves the original person’s assignment history');
reset role;
select throws_ok($$insert into public.operators(organization_id,name,member_user_id) values (pg_temp.org(),'Bad link','04000000-0000-4000-8000-000000000006')$$,'23503',null,'Tenant FK blocks foreign operator links even for privileged inserts');
select * from finish();
rollback;
