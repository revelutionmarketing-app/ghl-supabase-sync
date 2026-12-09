-- GHL to Supabase sync: schema, row level security and the write functions.
-- Run this once in the Supabase SQL editor (or `supabase db push`).
--
-- Model: every row is keyed by (location_id, id). location_id is the HighLevel sub-account, so one
-- deployment can serve many accounts. Nothing is hard deleted: a Delete event sets deleted_at.

-- Every incoming webhook body is logged once (sha256 of the raw bytes). This is what makes retries
-- and duplicate deliveries safe.
create table if not exists ghl_events (
  id           bigint generated always as identity primary key,
  body_sha256  text not null unique,
  event_type   text not null,
  location_id  text,
  entity_id    text,
  status       text not null default 'received'
               check (status in ('received', 'processed', 'ignored', 'failed')),
  attempts     integer not null default 1,
  error        text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists ghl_events_received_idx on ghl_events (received_at desc);
create index if not exists ghl_events_status_idx on ghl_events (status) where status <> 'processed';

create table if not exists ghl_contacts (
  location_id text not null,
  id          text not null,
  email text,
  phone text,
  first_name text,
  last_name text,
  name text,
  company_name text,
  source text,
  tags text[],
  assigned_to text,
  dnd boolean,
  country text,
  city text,
  state text,
  postal_code text,
  address1 text,
  website text,
  date_of_birth timestamptz,
  additional_emails jsonb,
  additional_phones jsonb,
  custom_fields jsonb,
  ghl_created_at timestamptz,
  ghl_updated_at timestamptz,
  raw         jsonb,
  deleted_at  timestamptz,
  synced_at   timestamptz not null default now(),
  primary key (location_id, id)
);

create table if not exists ghl_opportunities (
  location_id text not null,
  id          text not null,
  contact_id text,
  name text,
  monetary_value numeric,
  pipeline_id text,
  pipeline_stage_id text,
  status text,
  source text,
  assigned_to text,
  ghl_created_at timestamptz,
  ghl_updated_at timestamptz,
  raw         jsonb,
  deleted_at  timestamptz,
  synced_at   timestamptz not null default now(),
  primary key (location_id, id)
);

create table if not exists ghl_appointments (
  location_id text not null,
  id          text not null,
  contact_id text,
  calendar_id text,
  title text,
  status text,
  assigned_user_id text,
  address text,
  notes text,
  source text,
  group_id text,
  users jsonb,
  start_time timestamptz,
  end_time timestamptz,
  ghl_created_at timestamptz,
  ghl_updated_at timestamptz,
  raw         jsonb,
  deleted_at  timestamptz,
  synced_at   timestamptz not null default now(),
  primary key (location_id, id)
);

create index if not exists ghl_contacts_email_idx on ghl_contacts (location_id, lower(email));
create index if not exists ghl_contacts_phone_idx on ghl_contacts (location_id, phone);
create index if not exists ghl_opportunities_stage_idx on ghl_opportunities (location_id, pipeline_id, pipeline_stage_id);
create index if not exists ghl_opportunities_contact_idx on ghl_opportunities (location_id, contact_id);
create index if not exists ghl_appointments_start_idx on ghl_appointments (location_id, start_time);
create index if not exists ghl_appointments_contact_idx on ghl_appointments (location_id, contact_id);

-- Row level security on, with NO policies: the anon and authenticated roles can read nothing.
-- Only the server (service role key) touches these tables.
alter table ghl_events        enable row level security;
alter table ghl_contacts      enable row level security;
alter table ghl_opportunities enable row level security;
alter table ghl_appointments  enable row level security;

-- Claim an incoming body. Returns claimed=false + already_processed=true for a delivery we have
-- already handled. A delivery that failed earlier is claimed again so the retry can finish the job.
create or replace function ghl_claim_event(p_hash text, p_type text, p_location text, p_entity_id text)
returns table (claimed boolean, already_processed boolean)
language plpgsql as $$
declare
  v_status text;
begin
  insert into ghl_events (body_sha256, event_type, location_id, entity_id)
  values (p_hash, p_type, p_location, p_entity_id)
  on conflict (body_sha256) do nothing;
  if found then
    return query select true, false;
    return;
  end if;

  select status into v_status from ghl_events where body_sha256 = p_hash for update;
  if v_status in ('processed', 'ignored') then
    return query select false, true;
  else
    update ghl_events set attempts = attempts + 1 where body_sha256 = p_hash;
    return query select true, false;
  end if;
end $$;

create or replace function ghl_finish_event(p_hash text, p_status text, p_error text)
returns void language sql as $$
  update ghl_events
     set status = p_status, error = p_error, processed_at = now()
   where body_sha256 = p_hash;
$$;

-- Soft delete. Creates a tombstone if the row was never seen, so a late create cannot revive it.
create or replace function ghl_mark_deleted(p_entity text, p_location text, p_id text, p_at timestamptz)
returns void language plpgsql as $$
begin
  if p_entity = 'contact' then
    insert into ghl_contacts (location_id, id, deleted_at) values (p_location, p_id, p_at)
    on conflict (location_id, id) do update set deleted_at = coalesce(ghl_contacts.deleted_at, excluded.deleted_at), synced_at = now();
  elsif p_entity = 'opportunity' then
    insert into ghl_opportunities (location_id, id, deleted_at) values (p_location, p_id, p_at)
    on conflict (location_id, id) do update set deleted_at = coalesce(ghl_opportunities.deleted_at, excluded.deleted_at), synced_at = now();
  elsif p_entity = 'appointment' then
    insert into ghl_appointments (location_id, id, deleted_at) values (p_location, p_id, p_at)
    on conflict (location_id, id) do update set deleted_at = coalesce(ghl_appointments.deleted_at, excluded.deleted_at), synced_at = now();
  else
    raise exception 'unknown entity %', p_entity;
  end if;
end $$;

-- Insert or update one contact. p is a JSON object with snake_case keys; only the keys present are changed,
-- so a partial update never blanks other columns. An update older than the stored ghl_updated_at is
-- ignored (out of order delivery). deleted_at is never cleared here.
create or replace function ghl_upsert_contact(p jsonb)
returns void language plpgsql as $$
begin
  insert into ghl_contacts (location_id, id, email, phone, first_name, last_name, name, company_name, source, tags, assigned_to, dnd, country, city, state, postal_code, address1, website, date_of_birth, additional_emails, additional_phones, custom_fields, ghl_created_at, ghl_updated_at, raw, synced_at)
  select r.location_id, r.id, r.email, r.phone, r.first_name, r.last_name, r.name, r.company_name, r.source, r.tags, r.assigned_to, r.dnd, r.country, r.city, r.state, r.postal_code, r.address1, r.website, r.date_of_birth, r.additional_emails, r.additional_phones, r.custom_fields, r.ghl_created_at, r.ghl_updated_at, r.raw, now()
    from jsonb_populate_record(null::ghl_contacts, p) r
  on conflict (location_id, id) do update set
      email = case when p ? 'email' then excluded.email else ghl_contacts.email end,
      phone = case when p ? 'phone' then excluded.phone else ghl_contacts.phone end,
      first_name = case when p ? 'first_name' then excluded.first_name else ghl_contacts.first_name end,
      last_name = case when p ? 'last_name' then excluded.last_name else ghl_contacts.last_name end,
      name = case when p ? 'name' then excluded.name else ghl_contacts.name end,
      company_name = case when p ? 'company_name' then excluded.company_name else ghl_contacts.company_name end,
      source = case when p ? 'source' then excluded.source else ghl_contacts.source end,
      tags = case when p ? 'tags' then excluded.tags else ghl_contacts.tags end,
      assigned_to = case when p ? 'assigned_to' then excluded.assigned_to else ghl_contacts.assigned_to end,
      dnd = case when p ? 'dnd' then excluded.dnd else ghl_contacts.dnd end,
      country = case when p ? 'country' then excluded.country else ghl_contacts.country end,
      city = case when p ? 'city' then excluded.city else ghl_contacts.city end,
      state = case when p ? 'state' then excluded.state else ghl_contacts.state end,
      postal_code = case when p ? 'postal_code' then excluded.postal_code else ghl_contacts.postal_code end,
      address1 = case when p ? 'address1' then excluded.address1 else ghl_contacts.address1 end,
      website = case when p ? 'website' then excluded.website else ghl_contacts.website end,
      date_of_birth = case when p ? 'date_of_birth' then excluded.date_of_birth else ghl_contacts.date_of_birth end,
      additional_emails = case when p ? 'additional_emails' then excluded.additional_emails else ghl_contacts.additional_emails end,
      additional_phones = case when p ? 'additional_phones' then excluded.additional_phones else ghl_contacts.additional_phones end,
      custom_fields = case when p ? 'custom_fields' then excluded.custom_fields else ghl_contacts.custom_fields end,
      ghl_created_at = case when p ? 'ghl_created_at' then excluded.ghl_created_at else ghl_contacts.ghl_created_at end,
      ghl_updated_at = case when p ? 'ghl_updated_at' then excluded.ghl_updated_at else ghl_contacts.ghl_updated_at end,
      raw = excluded.raw,
      synced_at = now()
  where ghl_contacts.ghl_updated_at is null
     or excluded.ghl_updated_at is null
     or excluded.ghl_updated_at >= ghl_contacts.ghl_updated_at;
end $$;

-- Insert or update one opportunity. p is a JSON object with snake_case keys; only the keys present are changed,
-- so a partial update never blanks other columns. An update older than the stored ghl_updated_at is
-- ignored (out of order delivery). deleted_at is never cleared here.
create or replace function ghl_upsert_opportunity(p jsonb)
returns void language plpgsql as $$
begin
  insert into ghl_opportunities (location_id, id, contact_id, name, monetary_value, pipeline_id, pipeline_stage_id, status, source, assigned_to, ghl_created_at, ghl_updated_at, raw, synced_at)
  select r.location_id, r.id, r.contact_id, r.name, r.monetary_value, r.pipeline_id, r.pipeline_stage_id, r.status, r.source, r.assigned_to, r.ghl_created_at, r.ghl_updated_at, r.raw, now()
    from jsonb_populate_record(null::ghl_opportunities, p) r
  on conflict (location_id, id) do update set
      contact_id = case when p ? 'contact_id' then excluded.contact_id else ghl_opportunities.contact_id end,
      name = case when p ? 'name' then excluded.name else ghl_opportunities.name end,
      monetary_value = case when p ? 'monetary_value' then excluded.monetary_value else ghl_opportunities.monetary_value end,
      pipeline_id = case when p ? 'pipeline_id' then excluded.pipeline_id else ghl_opportunities.pipeline_id end,
      pipeline_stage_id = case when p ? 'pipeline_stage_id' then excluded.pipeline_stage_id else ghl_opportunities.pipeline_stage_id end,
      status = case when p ? 'status' then excluded.status else ghl_opportunities.status end,
      source = case when p ? 'source' then excluded.source else ghl_opportunities.source end,
      assigned_to = case when p ? 'assigned_to' then excluded.assigned_to else ghl_opportunities.assigned_to end,
      ghl_created_at = case when p ? 'ghl_created_at' then excluded.ghl_created_at else ghl_opportunities.ghl_created_at end,
      ghl_updated_at = case when p ? 'ghl_updated_at' then excluded.ghl_updated_at else ghl_opportunities.ghl_updated_at end,
      raw = excluded.raw,
      synced_at = now()
  where ghl_opportunities.ghl_updated_at is null
     or excluded.ghl_updated_at is null
     or excluded.ghl_updated_at >= ghl_opportunities.ghl_updated_at;
end $$;

-- Insert or update one appointment. p is a JSON object with snake_case keys; only the keys present are changed,
-- so a partial update never blanks other columns. An update older than the stored ghl_updated_at is
-- ignored (out of order delivery). deleted_at is never cleared here.
create or replace function ghl_upsert_appointment(p jsonb)
returns void language plpgsql as $$
begin
  insert into ghl_appointments (location_id, id, contact_id, calendar_id, title, status, assigned_user_id, address, notes, source, group_id, users, start_time, end_time, ghl_created_at, ghl_updated_at, raw, synced_at)
  select r.location_id, r.id, r.contact_id, r.calendar_id, r.title, r.status, r.assigned_user_id, r.address, r.notes, r.source, r.group_id, r.users, r.start_time, r.end_time, r.ghl_created_at, r.ghl_updated_at, r.raw, now()
    from jsonb_populate_record(null::ghl_appointments, p) r
  on conflict (location_id, id) do update set
      contact_id = case when p ? 'contact_id' then excluded.contact_id else ghl_appointments.contact_id end,
      calendar_id = case when p ? 'calendar_id' then excluded.calendar_id else ghl_appointments.calendar_id end,
      title = case when p ? 'title' then excluded.title else ghl_appointments.title end,
      status = case when p ? 'status' then excluded.status else ghl_appointments.status end,
      assigned_user_id = case when p ? 'assigned_user_id' then excluded.assigned_user_id else ghl_appointments.assigned_user_id end,
      address = case when p ? 'address' then excluded.address else ghl_appointments.address end,
      notes = case when p ? 'notes' then excluded.notes else ghl_appointments.notes end,
      source = case when p ? 'source' then excluded.source else ghl_appointments.source end,
      group_id = case when p ? 'group_id' then excluded.group_id else ghl_appointments.group_id end,
      users = case when p ? 'users' then excluded.users else ghl_appointments.users end,
      start_time = case when p ? 'start_time' then excluded.start_time else ghl_appointments.start_time end,
      end_time = case when p ? 'end_time' then excluded.end_time else ghl_appointments.end_time end,
      ghl_created_at = case when p ? 'ghl_created_at' then excluded.ghl_created_at else ghl_appointments.ghl_created_at end,
      ghl_updated_at = case when p ? 'ghl_updated_at' then excluded.ghl_updated_at else ghl_appointments.ghl_updated_at end,
      raw = excluded.raw,
      synced_at = now()
  where ghl_appointments.ghl_updated_at is null
     or excluded.ghl_updated_at is null
     or excluded.ghl_updated_at >= ghl_appointments.ghl_updated_at;
end $$;

-- Only the server may call these functions.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on function ghl_claim_event(text, text, text, text) from public, anon, authenticated;
    revoke all on function ghl_finish_event(text, text, text) from public, anon, authenticated;
    revoke all on function ghl_mark_deleted(text, text, text, timestamptz) from public, anon, authenticated;
    revoke all on function ghl_upsert_contact(jsonb) from public, anon, authenticated;
    revoke all on function ghl_upsert_opportunity(jsonb) from public, anon, authenticated;
    revoke all on function ghl_upsert_appointment(jsonb) from public, anon, authenticated;
    grant execute on function ghl_claim_event(text, text, text, text) to service_role;
    grant execute on function ghl_finish_event(text, text, text) to service_role;
    grant execute on function ghl_mark_deleted(text, text, text, timestamptz) to service_role;
    grant execute on function ghl_upsert_contact(jsonb) to service_role;
    grant execute on function ghl_upsert_opportunity(jsonb) to service_role;
    grant execute on function ghl_upsert_appointment(jsonb) to service_role;
  end if;
end $$;
