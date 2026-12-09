-- Behaviour tests for supabase/migrations/0001_init.sql. Run with: npm run test:sql
-- Everything runs inside one transaction that is rolled back at the end.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.check(label text, ok boolean) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAILED: %', label; end if;
  raise notice 'ok  - %', label;
end $$;

-- 1. Event claiming: new, retry before finish, then done -> duplicate
do $$
declare r record;
begin
  select * into r from ghl_claim_event('h1', 'ContactCreate', 'locA', 'c1');
  perform pg_temp.check('first delivery is claimed', r.claimed and not r.already_processed);
  select * into r from ghl_claim_event('h1', 'ContactCreate', 'locA', 'c1');
  perform pg_temp.check('a retry of an unfinished delivery is claimed again', r.claimed and not r.already_processed);
  perform pg_temp.check('attempts counted', (select attempts from ghl_events where body_sha256 = 'h1') = 2);
  perform ghl_finish_event('h1', 'processed', null);
  select * into r from ghl_claim_event('h1', 'ContactCreate', 'locA', 'c1');
  perform pg_temp.check('a processed delivery is reported as duplicate', not r.claimed and r.already_processed);
  perform ghl_finish_event('h2', 'failed', 'x'); -- unknown hash: harmless
  perform ghl_claim_event('h3', 'ContactCreate', 'locA', 'c3');
  perform ghl_finish_event('h3', 'failed', 'boom');
  select * into r from ghl_claim_event('h3', 'ContactCreate', 'locA', 'c3');
  perform pg_temp.check('a failed delivery can be retried', r.claimed);
end $$;

-- 2. Contacts: create, partial update, stale update, explicit null
do $$
declare c record;
begin
  perform ghl_upsert_contact('{"location_id":"locA","id":"c1","email":"a@example.com","first_name":"Ann","tags":["lead","web"],"dnd":false,"ghl_updated_at":"2026-12-01T10:00:00Z","raw":{"type":"ContactCreate"}}');
  select * into c from ghl_contacts where location_id = 'locA' and id = 'c1';
  perform pg_temp.check('contact created with tags as an array', c.tags = array['lead','web'] and c.email = 'a@example.com');

  perform ghl_upsert_contact('{"location_id":"locA","id":"c1","tags":["lead","web","vip"],"ghl_updated_at":"2026-12-01T11:00:00Z","raw":{}}');
  select * into c from ghl_contacts where location_id = 'locA' and id = 'c1';
  perform pg_temp.check('partial update changes only the given column', c.tags = array['lead','web','vip'] and c.email = 'a@example.com' and c.first_name = 'Ann');

  perform ghl_upsert_contact('{"location_id":"locA","id":"c1","email":"old@example.com","ghl_updated_at":"2026-12-01T09:00:00Z","raw":{}}');
  select * into c from ghl_contacts where location_id = 'locA' and id = 'c1';
  perform pg_temp.check('an older update is ignored', c.email = 'a@example.com');

  perform ghl_upsert_contact('{"location_id":"locA","id":"c1","email":null,"ghl_updated_at":"2026-12-01T12:00:00Z","raw":{}}');
  select * into c from ghl_contacts where location_id = 'locA' and id = 'c1';
  perform pg_temp.check('an explicit null clears the column', c.email is null and c.first_name = 'Ann');
end $$;

-- 3. Soft delete is permanent against late events; unseen ids get a tombstone
do $$
declare c record;
begin
  perform ghl_mark_deleted('contact', 'locA', 'c1', '2026-12-02T00:00:00Z');
  perform ghl_upsert_contact('{"location_id":"locA","id":"c1","email":"late@example.com","ghl_updated_at":"2026-12-03T00:00:00Z","raw":{}}');
  select * into c from ghl_contacts where location_id = 'locA' and id = 'c1';
  perform pg_temp.check('deleted_at is not cleared by a later update', c.deleted_at is not null);

  perform ghl_mark_deleted('contact', 'locA', 'never-seen', '2026-12-02T00:00:00Z');
  perform ghl_upsert_contact('{"location_id":"locA","id":"never-seen","email":"x@example.com","raw":{}}');
  perform pg_temp.check('a delete before the create leaves the contact deleted',
    (select deleted_at is not null from ghl_contacts where location_id = 'locA' and id = 'never-seen'));
end $$;

-- 4. Opportunities and appointments
do $$
declare o record; a record;
begin
  perform ghl_upsert_opportunity('{"location_id":"locA","id":"o1","contact_id":"c1","name":"Kitchen","monetary_value":1250.5,"pipeline_id":"p","pipeline_stage_id":"s1","status":"open","raw":{}}');
  perform ghl_upsert_opportunity('{"location_id":"locA","id":"o1","pipeline_stage_id":"s2","status":"won","raw":{}}');
  select * into o from ghl_opportunities where location_id = 'locA' and id = 'o1';
  perform pg_temp.check('opportunity stage and status update, value kept', o.pipeline_stage_id = 's2' and o.status = 'won' and o.monetary_value = 1250.5);

  perform ghl_upsert_appointment('{"location_id":"locA","id":"a1","contact_id":"c1","title":"Call","status":"confirmed","start_time":"2026-12-10T16:00:00+05:30","users":["u1","u2"],"raw":{}}');
  select * into a from ghl_appointments where location_id = 'locA' and id = 'a1';
  perform pg_temp.check('appointment stored with an offset start time and users array',
    a.start_time = '2026-12-10T10:30:00Z'::timestamptz and a.users = '["u1","u2"]'::jsonb);
end $$;

-- 5. Locations are isolated
do $$
begin
  perform ghl_upsert_contact('{"location_id":"locB","id":"c1","email":"b@example.com","raw":{}}');
  perform pg_temp.check('the same id in two locations gives two rows',
    (select count(*) from ghl_contacts where id = 'c1') = 2);
end $$;

-- 6. Row level security: anon and authenticated can read nothing and cannot call the functions
do $$
declare n integer; denied boolean := false;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant select on ghl_contacts, ghl_events to anon';
    execute 'grant usage on schema public to anon';
    set local role anon;
    select count(*) into n from ghl_contacts;
    perform pg_temp.check('anon sees zero contacts (RLS, no policies)', n = 0);
    begin
      perform ghl_upsert_contact('{"location_id":"x","id":"y","raw":{}}');
    exception when insufficient_privilege then
      denied := true;
    end;
    perform pg_temp.check('anon cannot call the write functions', denied);
    reset role;
  else
    raise notice 'skip - no anon role in this database';
  end if;
end $$;

rollback;
\echo All SQL checks passed.
