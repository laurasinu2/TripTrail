-- Run once in the matching Supabase project's SQL Editor.
begin;
create schema if not exists triptrail_private;
revoke all on schema triptrail_private from public;
grant usage on schema triptrail_private to authenticated;
create table public.tt_trips (
 id uuid primary key default gen_random_uuid(),
 admin_id uuid not null default auth.uid() references auth.users(id),
 data jsonb not null check (jsonb_typeof(data) = 'object' and not (data ? 'expenses')),
 revision integer not null default 0,
 created_at timestamptz not null default now()
);
create index tt_trips_admin_idx on public.tt_trips(admin_id);
create table public.tt_members (
 trip_id uuid not null references public.tt_trips(id) on delete cascade,
 user_id uuid not null references auth.users(id),
 primary key(trip_id,user_id)
);
create index tt_members_user_idx on public.tt_members(user_id,trip_id);
-- Private helpers avoid recursive membership policies; identity is always checked.
create function triptrail_private.is_admin(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists(select 1 from public.tt_trips where id=t and admin_id=auth.uid());
$$;
create function triptrail_private.is_member(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and (exists(select 1 from public.tt_trips where id=t and admin_id=auth.uid()) or exists(select 1 from public.tt_members where trip_id=t and user_id=auth.uid()));
$$;
revoke all on function triptrail_private.is_admin(uuid), triptrail_private.is_member(uuid) from public;
grant execute on function triptrail_private.is_admin(uuid), triptrail_private.is_member(uuid) to authenticated;
create table public.tt_expenses (
 trip_id uuid not null references public.tt_trips(id) on delete cascade,
 id text not null check(length(id) between 1 and 160),
 created_by uuid not null default auth.uid() references auth.users(id),
 payload jsonb not null check(jsonb_typeof(payload)='object' and payload ? 'amount' and jsonb_typeof(payload->'amount')='number' and (payload->>'amount')::numeric > 0),
 primary key(trip_id,id)
);
create index tt_expenses_author_idx on public.tt_expenses(created_by);
create table public.tt_suggestions (
 id uuid primary key default gen_random_uuid(),
 trip_id uuid not null references public.tt_trips(id) on delete cascade,
 created_by uuid not null default auth.uid() references auth.users(id),
 stop jsonb not null check(jsonb_typeof(stop)='object' and stop ?& array['name','lat','lng'] and jsonb_typeof(stop->'name')='string' and length(trim(stop->>'name'))>0 and jsonb_typeof(stop->'lat')='number' and jsonb_typeof(stop->'lng')='number' and (stop->>'lat')::numeric between -90 and 90 and (stop->>'lng')::numeric between -180 and 180),
 reason text not null check(length(trim(reason)) between 1 and 4000),
 estimated_cost numeric(12,2) not null check(estimated_cost>=0),
 status text not null default 'pending' check(status in ('pending','accepted','rejected')),
 created_at timestamptz not null default now()
);
create index tt_suggestions_trip_idx on public.tt_suggestions(trip_id,status);
create index tt_suggestions_author_idx on public.tt_suggestions(created_by);
alter table public.tt_trips enable row level security;
alter table public.tt_members enable row level security;
alter table public.tt_expenses enable row level security;
alter table public.tt_suggestions enable row level security;
revoke all on public.tt_trips,public.tt_members,public.tt_expenses,public.tt_suggestions from anon,authenticated;
grant select,insert,delete on public.tt_trips to authenticated;
grant update(data,revision) on public.tt_trips to authenticated;
grant select,insert,delete on public.tt_members to authenticated;
grant select,insert,delete on public.tt_expenses to authenticated;
grant update(payload) on public.tt_expenses to authenticated;
grant select,insert on public.tt_suggestions to authenticated;
grant update(status) on public.tt_suggestions to authenticated;
create policy trips_read on public.tt_trips for select to authenticated using(triptrail_private.is_member(id));
create policy trips_create on public.tt_trips for insert to authenticated with check(admin_id=(select auth.uid()));
create policy trips_edit on public.tt_trips for update to authenticated using(admin_id=(select auth.uid())) with check(admin_id=(select auth.uid()));
create policy trips_delete on public.tt_trips for delete to authenticated using(admin_id=(select auth.uid()));
create policy members_read on public.tt_members for select to authenticated using(triptrail_private.is_member(trip_id));
create policy members_add on public.tt_members for insert to authenticated with check(triptrail_private.is_admin(trip_id));
create policy members_remove on public.tt_members for delete to authenticated using(triptrail_private.is_admin(trip_id));
create policy expenses_read on public.tt_expenses for select to authenticated using(triptrail_private.is_member(trip_id));
create policy expenses_add on public.tt_expenses for insert to authenticated with check(triptrail_private.is_member(trip_id) and created_by=(select auth.uid()));
create policy expenses_edit on public.tt_expenses for update to authenticated using(triptrail_private.is_admin(trip_id)) with check(triptrail_private.is_admin(trip_id));
create policy expenses_delete on public.tt_expenses for delete to authenticated using(triptrail_private.is_admin(trip_id));
create policy suggestions_read on public.tt_suggestions for select to authenticated using(triptrail_private.is_member(trip_id));
create policy suggestions_add on public.tt_suggestions for insert to authenticated with check(triptrail_private.is_member(trip_id) and created_by=(select auth.uid()) and status='pending');
create policy suggestions_review on public.tt_suggestions for update to authenticated using(triptrail_private.is_admin(trip_id) and status='pending') with check(triptrail_private.is_admin(trip_id) and status in ('accepted','rejected'));
create function public.tt_save_trip(t uuid, expected_revision integer, trip_data jsonb, expenses jsonb, removed_ids text[]) returns integer
language plpgsql security invoker set search_path='' as $$
declare next_revision integer; e jsonb;
begin
 update public.tt_trips set data=trip_data,revision=revision+1 where id=t and revision=expected_revision returning revision into next_revision;
 if not found then raise exception 'Trip changed or access denied. Refresh before saving.'; end if;
 delete from public.tt_expenses where trip_id=t and id=any(removed_ids);
 for e in select value from jsonb_array_elements(expenses) loop
  insert into public.tt_expenses(trip_id,id,payload) values(t,e->>'id',e)
  on conflict(trip_id,id) do update set payload=excluded.payload;
 end loop;
 return next_revision;
end;
$$;
create function public.tt_review_stop(s uuid, accept_stop boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare suggestion public.tt_suggestions;
begin
 select * into suggestion from public.tt_suggestions where id=s for update;
 if not found or suggestion.status<>'pending' or not triptrail_private.is_admin(suggestion.trip_id) then raise exception 'Suggestion unavailable or access denied'; end if;
 if accept_stop then
  update public.tt_trips set data=jsonb_set(data,'{stops}',coalesce(data->'stops','[]'::jsonb)||jsonb_build_array(suggestion.stop||jsonb_build_object('id',suggestion.id::text,'notes',suggestion.reason,'estimatedCost',suggestion.estimated_cost))),revision=revision+1 where id=suggestion.trip_id;
 end if;
 update public.tt_suggestions set status=case when accept_stop then 'accepted' else 'rejected' end where id=s;
end;
$$;
revoke all on function public.tt_save_trip(uuid,integer,jsonb,jsonb,text[]),public.tt_review_stop(uuid,boolean) from public;
grant execute on function public.tt_save_trip(uuid,integer,jsonb,jsonb,text[]),public.tt_review_stop(uuid,boolean) to authenticated;
create function public.tt_create_trip(t uuid, trip_data jsonb, expenses jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare e jsonb;
begin
 insert into public.tt_trips(id,data) values(t,trip_data);
 for e in select value from jsonb_array_elements(expenses) loop
  insert into public.tt_expenses(trip_id,id,payload) values(t,e->>'id',e);
 end loop;
end;
$$;
revoke all on function public.tt_create_trip(uuid,jsonb,jsonb) from public;
grant execute on function public.tt_create_trip(uuid,jsonb,jsonb) to authenticated;
commit;

-- Existing installations: run this file once in the Supabase SQL Editor.
-- It adds functions only; existing tables and trip data remain intact.
begin;
create or replace function triptrail_private.resolve_account(t uuid, identifier text) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare account_id uuid;
begin
 if auth.uid() is null or not triptrail_private.is_admin(t) then
  raise exception 'Only the trip admin can add an account';
 end if;
 if trim(identifier) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  select id into account_id from auth.users where id=trim(identifier)::uuid;
 else
  select id into account_id from auth.users where lower(email)=lower(trim(identifier));
 end if;
 if account_id is null then raise exception 'Account not found. Enter the email or ID of an existing account.'; end if;
 return account_id;
end;
$$;
revoke all on function triptrail_private.resolve_account(uuid,text) from public;
grant execute on function triptrail_private.resolve_account(uuid,text) to authenticated;
create or replace function public.tt_save_trip_accounts(
 t uuid, expected_revision integer, trip_data jsonb, expenses jsonb,
 removed_ids text[], account_people jsonb
) returns void language plpgsql security invoker set search_path='' as $$
declare previous_data jsonb; person jsonb; account_id uuid; linked_ids uuid[]='{}';
begin
 if expected_revision is null then
  perform public.tt_create_trip(t,trip_data,expenses);
  previous_data='{"people":[]}';
 else
  select data into previous_data from public.tt_trips where id=t for update;
 end if;
 if not triptrail_private.is_admin(t) then raise exception 'Only the trip admin can add an account'; end if;
 for person in select value from jsonb_array_elements(account_people) loop
  if not exists(select 1 from jsonb_array_elements(trip_data->'people') p where p->>'id'=person->>'person_id') then
   raise exception 'Participant not found';
  end if;
  account_id=triptrail_private.resolve_account(t,person->>'account');
  if account_id=auth.uid() then raise exception 'Your account is already the trip admin'; end if;
  if account_id=any(linked_ids) then raise exception 'An account can only appear once in the people list'; end if;
  linked_ids=array_append(linked_ids,account_id);
  trip_data=jsonb_set(trip_data,'{people}',(
   select jsonb_agg(case when p->>'id'=person->>'person_id' then p||jsonb_build_object('accountId',account_id) else p end)
   from jsonb_array_elements(trip_data->'people') p
  ));
  insert into public.tt_members(trip_id,user_id) values(t,account_id) on conflict do nothing;
 end loop;
 -- Removing a linked participant also revokes their trip access, not their expense history.
 delete from public.tt_members where trip_id=t
 and user_id in (select (p->>'accountId')::uuid from jsonb_array_elements(previous_data->'people') p where p ? 'accountId')
 and user_id not in (select (p->>'accountId')::uuid from jsonb_array_elements(trip_data->'people') p where p ? 'accountId');
 if expected_revision is null then
  update public.tt_trips set data=trip_data where id=t;
 else
  perform public.tt_save_trip(t,expected_revision,trip_data,expenses,removed_ids);
 end if;
end;
$$;
revoke all on function public.tt_save_trip_accounts(uuid,integer,jsonb,jsonb,text[],jsonb) from public;
grant execute on function public.tt_save_trip_accounts(uuid,integer,jsonb,jsonb,text[],jsonb) to authenticated;
commit;

-- Existing installations: run once after schema.sql (and the participants update).
begin;
create table public.tt_suggestion_votes (
 suggestion_id uuid not null references public.tt_suggestions(id) on delete cascade,
 user_id uuid not null default auth.uid() references auth.users(id),
 approves boolean not null,
 display_name text not null check(length(trim(display_name)) between 1 and 80),
 avatar_url text check(length(avatar_url)<=2048),
 primary key(suggestion_id,user_id)
);
create index tt_suggestion_votes_user_idx on public.tt_suggestion_votes(user_id);
alter table public.tt_suggestion_votes enable row level security;
revoke all on public.tt_suggestion_votes from anon,authenticated;
grant select,insert,update on public.tt_suggestion_votes to authenticated;
create policy votes_read on public.tt_suggestion_votes for select to authenticated using(
 exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and triptrail_private.is_member(s.trip_id))
);
create policy votes_add on public.tt_suggestion_votes for insert to authenticated with check(
 user_id=(select auth.uid()) and exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and s.status='pending' and triptrail_private.is_member(s.trip_id))
);
create policy votes_edit on public.tt_suggestion_votes for update to authenticated using(
 user_id=(select auth.uid()) and exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and s.status='pending' and triptrail_private.is_member(s.trip_id))
) with check(
 user_id=(select auth.uid()) and exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and s.status='pending' and triptrail_private.is_member(s.trip_id))
);
-- Final decisions remain admin-only and retain the proposing account's identity.
create or replace function public.tt_review_stop(s uuid, accept_stop boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare suggestion public.tt_suggestions;
begin
 select * into suggestion from public.tt_suggestions where id=s for update;
 if not found or suggestion.status<>'pending' or not triptrail_private.is_admin(suggestion.trip_id) then raise exception 'Suggestion unavailable or access denied'; end if;
 if accept_stop then
  update public.tt_trips set data=jsonb_set(data,'{stops}',coalesce(data->'stops','[]'::jsonb)||jsonb_build_array(
   suggestion.stop||jsonb_build_object('id',suggestion.id::text,'createdBy',suggestion.created_by,'notes',concat_ws(E'\n',nullif(suggestion.stop->>'notes',''),suggestion.reason),'estimatedCost',suggestion.estimated_cost)
  )),revision=revision+1 where id=suggestion.trip_id;
 end if;
 update public.tt_suggestions set status=case when accept_stop then 'accepted' else 'rejected' end where id=s;
end;
$$;
revoke all on function public.tt_review_stop(uuid,boolean) from public;
grant execute on function public.tt_review_stop(uuid,boolean) to authenticated;
commit;

-- Run once on existing installations, after the previous account/voting updates.
begin;
create table public.tt_trip_cars (
 trip_id uuid primary key references public.tt_trips(id) on delete cascade,
 group_id uuid not null references public.tt_trips(id),
 created_at timestamptz not null default now()
);
create index tt_trip_cars_group_idx on public.tt_trip_cars(group_id);
alter table public.tt_trip_cars enable row level security;
revoke all on public.tt_trip_cars from anon,authenticated;
grant select,insert,delete on public.tt_trip_cars to authenticated;
create policy cars_read on public.tt_trip_cars for select to authenticated using(
 triptrail_private.is_admin(group_id) or triptrail_private.is_member(trip_id)
);
create policy cars_add on public.tt_trip_cars for insert to authenticated with check(
 triptrail_private.is_admin(group_id) and triptrail_private.is_admin(trip_id)
);
create policy cars_remove on public.tt_trip_cars for delete to authenticated using(triptrail_private.is_admin(group_id));
-- Members retain access to exactly one car within a group, even through direct API calls.
create function triptrail_private.check_car_membership() returns trigger
language plpgsql security definer set search_path='' as $$
declare g uuid;
begin
 if auth.uid() is null or not triptrail_private.is_admin(new.trip_id) then raise exception 'Only the admin can assign cars'; end if;
 select group_id into g from public.tt_trip_cars where trip_id=new.trip_id;
 if g is not null then perform pg_advisory_xact_lock(hashtextextended(g::text,0)); end if;
 if g is not null and exists(
  select 1 from public.tt_members m join public.tt_trip_cars c on c.trip_id=m.trip_id
  where c.group_id=g and m.user_id=new.user_id and m.trip_id<>new.trip_id
 ) then raise exception 'This account already has a car. Move the person using Cars.'; end if;
 return new;
end;
$$;
revoke all on function triptrail_private.check_car_membership() from public;
create trigger tt_member_car_check before insert on public.tt_members for each row execute function triptrail_private.check_car_membership();
create function public.tt_save_trip_cars(t uuid, expected_revisions jsonb, cars jsonb, assignments jsonb, initial_data jsonb default null, initial_expenses jsonb default '[]') returns void
language plpgsql security invoker set search_path='' as $$
declare g uuid; source_data jsonb; roster jsonb='[]'; v_car jsonb; v_person jsonb; m record;
 cid uuid; target uuid; doc jsonb; active_people jsonb; historical_people jsonb; shares jsonb; account_id uuid;
begin
 if initial_data is not null then perform public.tt_create_trip(t,initial_data,initial_expenses); end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) into g;
 if not triptrail_private.is_admin(g) then raise exception 'Only the trip admin can manage cars'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g::text,0));
 -- Lock the group before creating cars or changing membership.
 perform id from public.tt_trips where id=g for update;
 perform tr.id from public.tt_trips tr where tr.id in(select trip_id from public.tt_trip_cars where group_id=g) order by tr.id for update;
 select data into source_data from public.tt_trips where id=t;
 if source_data is null then raise exception 'Trip not found'; end if;
 if jsonb_typeof(cars)<>'array' or jsonb_array_length(cars)=0 or jsonb_typeof(assignments)<>'array' then raise exception 'Cars and assignments are required'; end if;
 if (select count(*) from jsonb_array_elements(cars))<>(select count(distinct value->>'id') from jsonb_array_elements(cars)) then raise exception 'Duplicate car'; end if;
 if exists(select 1 from jsonb_array_elements(cars) x where length(trim(coalesce(x->>'name','')))=0) then raise exception 'Each car needs a name'; end if;
 if (select count(*) from jsonb_array_elements(cars))<>(select count(distinct lower(trim(value->>'name'))) from jsonb_array_elements(cars)) then raise exception 'Car names must be distinct'; end if;
 insert into public.tt_trip_cars(trip_id,group_id) values(g,g) on conflict do nothing;
 for m in select tr.id,tr.revision,tr.data from public.tt_trips tr join public.tt_trip_cars cg on cg.trip_id=tr.id where cg.group_id=g loop
  if (expected_revisions->>m.id::text)::integer is distinct from m.revision then raise exception 'Cars changed. Refresh before saving.'; end if;
  if not exists(select 1 from jsonb_array_elements(cars) x where x->>'id'=m.id::text) then raise exception 'Existing cars cannot be removed; their history must be preserved'; end if;
  for v_person in select value from jsonb_array_elements(coalesce(m.data->'people','[]')) where coalesce((value->>'inactive')::boolean,false)=false loop
   if not exists(select 1 from jsonb_array_elements(roster) x where x->>'id'=v_person->>'id') then roster=roster||jsonb_build_array(v_person); end if;
  end loop;
 end loop;
 for m in select mem.user_id from public.tt_members mem join public.tt_trip_cars cg on cg.trip_id=mem.trip_id where cg.group_id=g loop
  if not exists(select 1 from jsonb_array_elements(roster) x where x->>'accountId'=m.user_id::text) then
   roster=roster||jsonb_build_array(jsonb_build_object('id',m.user_id::text,'accountId',m.user_id,'name','Cuenta '||left(m.user_id::text,6),'share',0));
  end if;
 end loop;
 -- Trip ownership is separate from the people list; the admin must be assignable too.
 if not exists(select 1 from jsonb_array_elements(roster) p where p->>'accountId'=auth.uid()::text) then
  if exists(select 1 from jsonb_array_elements(roster) p where coalesce(p->>'accountId','')='' and lower(trim(p->>'name')) in ('yo','admin')) then
   select jsonb_agg(case when p->>'id'=first_own.person_id then p||jsonb_build_object('accountId',auth.uid()) else p end) into roster
   from jsonb_array_elements(roster) p cross join lateral (
    select x->>'id' person_id from jsonb_array_elements(roster) x where coalesce(x->>'accountId','')='' and lower(trim(x->>'name')) in ('yo','admin') limit 1
   ) first_own;
  else
   roster=roster||jsonb_build_array(jsonb_build_object('id',auth.uid()::text,'accountId',auth.uid(),'name','Admin','share',0));
  end if;
 end if;
 if jsonb_array_length(assignments)<>jsonb_array_length(roster)
 or (select count(distinct x->>'person_id') from jsonb_array_elements(assignments) x)<>jsonb_array_length(roster)
 or exists(select 1 from jsonb_array_elements(assignments) x where not exists(select 1 from jsonb_array_elements(roster) p where p->>'id'=x->>'person_id') or not exists(select 1 from jsonb_array_elements(cars) c where c->>'id'=x->>'car_id')) then
  raise exception 'Assign every person to exactly one car';
 end if;
 if (select count(*) from jsonb_array_elements(roster) p where p ? 'accountId')<>(select count(distinct p->>'accountId') from jsonb_array_elements(roster) p where p ? 'accountId') then raise exception 'An account can only have one person'; end if;
 for v_car in select value from jsonb_array_elements(cars) loop
  cid=(v_car->>'id')::uuid;
  if not exists(select 1 from public.tt_trip_cars where trip_id=cid and group_id=g) then
   if exists(select 1 from public.tt_trips where id=cid) then raise exception 'Car ID already in use'; end if;
   doc=(source_data-'routeCache')||jsonb_build_object('id',cid,'people','[]'::jsonb,'settlements','[]'::jsonb,'budget',0,'budgetByCategory','{}'::jsonb,'attachmentIds','[]'::jsonb);
   insert into public.tt_trips(id,data) values(cid,doc);
   insert into public.tt_trip_cars(trip_id,group_id) values(cid,g);
  end if;
 end loop;
 -- Snapshot legacy splits before changing active passengers, preserving historical balances.
 for v_car in select value from jsonb_array_elements(cars) loop
  cid=(v_car->>'id')::uuid;
  select data into doc from public.tt_trips where id=cid;
  select coalesce(jsonb_agg(jsonb_build_object('personId',p->>'id','percent',coalesce(p->'share','0'))),'[]') into shares from jsonb_array_elements(coalesce(doc->'people','[]')) p;
  update public.tt_expenses set payload=jsonb_set(payload,'{shares}',shares) where trip_id=cid and coalesce(jsonb_array_length(payload->'shares'),0)=0;
  select coalesce(jsonb_agg(p),'[]') into active_people from jsonb_array_elements(roster) p where exists(select 1 from jsonb_array_elements(assignments) a where a->>'person_id'=p->>'id' and a->>'car_id'=cid::text);
  select coalesce(jsonb_agg((p-'accountId')||jsonb_build_object('inactive',true)),'[]') into historical_people
  from jsonb_array_elements(coalesce(doc->'people','[]')) p
  where not exists(select 1 from jsonb_array_elements(active_people) a where a->>'id'=p->>'id') and (
   exists(select 1 from public.tt_expenses e where e.trip_id=cid and (e.payload->>'paidBy'=p->>'id' or exists(select 1 from jsonb_array_elements(coalesce(e.payload->'shares','[]')) sh where sh->>'personId'=p->>'id')))
   or exists(select 1 from jsonb_array_elements(coalesce(doc->'settlements','[]')) s where s->>'from'=p->>'id' or s->>'to'=p->>'id')
  );
  doc=jsonb_set(jsonb_set(doc,'{people}',active_people||historical_people),'{car}',coalesce(doc->'car','{}')||jsonb_build_object('name',trim(v_car->>'name')));
  update public.tt_trips set data=doc,revision=revision+1 where id=cid;
 end loop;
 delete from public.tt_members where trip_id in(select trip_id from public.tt_trip_cars where group_id=g);
 for v_person in select value from jsonb_array_elements(roster) where value ? 'accountId' loop
  account_id=(v_person->>'accountId')::uuid;
  select (a->>'car_id')::uuid into target from jsonb_array_elements(assignments) a where a->>'person_id'=v_person->>'id';
  if account_id<>auth.uid() then insert into public.tt_members(trip_id,user_id) values(target,account_id); end if;
 end loop;
end;
$$;
create function public.tt_review_stop_cars(s uuid, accept_stop boolean, car_trips uuid[]) returns void
language plpgsql security invoker set search_path='' as $$
declare suggestion public.tt_suggestions; g uuid; target uuid;
begin
 select * into suggestion from public.tt_suggestions where id=s for update;
 if not found or suggestion.status<>'pending' or not triptrail_private.is_admin(suggestion.trip_id) then raise exception 'Suggestion unavailable or access denied'; end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=suggestion.trip_id),suggestion.trip_id) into g;
 if not triptrail_private.is_admin(g) then raise exception 'Only the trip admin can decide'; end if;
 if accept_stop then
  if coalesce(cardinality(car_trips),0)=0 then raise exception 'Choose at least one car'; end if;
  if exists(select 1 from unnest(car_trips) c where not (c=g or exists(select 1 from public.tt_trip_cars where trip_id=c and group_id=g))) then raise exception 'Choose cars from this trip only'; end if;
  perform id from public.tt_trips where id=any(car_trips) order by id for update;
  for target in select distinct unnest(car_trips) loop
   update public.tt_trips set data=jsonb_set(data,'{stops}',coalesce(data->'stops','[]'::jsonb)||jsonb_build_array(suggestion.stop||jsonb_build_object('id',suggestion.id::text,'createdBy',suggestion.created_by,'notes',concat_ws(E'\n',nullif(suggestion.stop->>'notes',''),suggestion.reason),'estimatedCost',suggestion.estimated_cost))),revision=revision+1 where id=target;
  end loop;
 end if;
 update public.tt_suggestions set status=case when accept_stop then 'accepted' else 'rejected' end where id=s;
end;
$$;
create function public.tt_delete_trip_cars(t uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare g uuid; ids uuid[];
begin
 select coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) into g;
 if not triptrail_private.is_admin(g) then raise exception 'Only the admin can delete this trip'; end if;
 perform id from public.tt_trips where id=g for update;
 select array_agg(trip_id) into ids from public.tt_trip_cars where group_id=g;
 delete from public.tt_trip_cars where group_id=g;
 delete from public.tt_trips where id=any(coalesce(ids,array[g]));
end;
$$;
revoke all on function public.tt_save_trip_cars(uuid,jsonb,jsonb,jsonb,jsonb,jsonb),public.tt_review_stop_cars(uuid,boolean,uuid[]),public.tt_delete_trip_cars(uuid) from public;
grant execute on function public.tt_save_trip_cars(uuid,jsonb,jsonb,jsonb,jsonb,jsonb),public.tt_review_stop_cars(uuid,boolean,uuid[]),public.tt_delete_trip_cars(uuid) to authenticated;
commit;

-- Run once after the multi-car updates. Receipts stay in a private Storage bucket.
begin;
create function triptrail_private.bill_group(t uuid) returns uuid language sql stable security definer set search_path='' as $$
 select case when auth.uid() is not null and triptrail_private.is_member(t) then coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) else null end;
$$;
create function triptrail_private.in_bill_group(g uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (triptrail_private.is_member(g) or exists(select 1 from public.tt_members m join public.tt_trip_cars c on c.trip_id=m.trip_id where c.group_id=g and m.user_id=auth.uid()));
$$;
revoke all on function triptrail_private.bill_group(uuid),triptrail_private.in_bill_group(uuid) from public;
grant execute on function triptrail_private.bill_group(uuid),triptrail_private.in_bill_group(uuid) to authenticated;
create table public.tt_shared_expenses (
 id uuid primary key,
 group_id uuid not null references public.tt_trips(id) on delete cascade,
 origin_trip_id uuid not null references public.tt_trips(id) on delete cascade,
 admin_id uuid not null references auth.users(id),
 created_by uuid not null default auth.uid() references auth.users(id),
 version integer not null,
 payload jsonb not null,
 created_at timestamptz not null default now()
);
create index tt_shared_expenses_group_idx on public.tt_shared_expenses(group_id);
create index tt_shared_expenses_origin_idx on public.tt_shared_expenses(origin_trip_id);
create index tt_shared_expenses_admin_idx on public.tt_shared_expenses(admin_id);
create index tt_shared_expenses_author_idx on public.tt_shared_expenses(created_by);
create index tt_expenses_shared_idx on public.tt_expenses((payload->>'globalExpenseId'));
alter table public.tt_shared_expenses enable row level security;
revoke all on public.tt_shared_expenses from anon,authenticated;
grant select,delete on public.tt_shared_expenses to authenticated;
create policy shared_bills_read on public.tt_shared_expenses for select to authenticated using(triptrail_private.in_bill_group(group_id));
create policy shared_bills_delete on public.tt_shared_expenses for delete to authenticated using(admin_id=(select auth.uid()));
create function triptrail_private.expense_people(t uuid, whole_trip boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare g uuid; result jsonb;
begin
 g=triptrail_private.bill_group(t);
 if g is null then raise exception 'Trip access denied'; end if;
 select coalesce(jsonb_agg(person order by person->>'name'),'[]') into result from (
  select distinct on (p->>'id') jsonb_build_object('id',p->>'id','name',p->>'name','weight',coalesce(p->'share','0'),'carId',tr.id) person
  from public.tt_trips tr cross join lateral jsonb_array_elements(coalesce(tr.data->'people','[]')) p
  where (tr.id=t or whole_trip and (tr.id=g or exists(select 1 from public.tt_trip_cars c where c.trip_id=tr.id and c.group_id=g)))
  and coalesce((p->>'inactive')::boolean,false)=false order by p->>'id',tr.id
 ) roster;
 return result;
end;
$$;
create function public.tt_expense_people(t uuid, whole_trip boolean) returns jsonb language sql stable security invoker set search_path='' as $$ select triptrail_private.expense_people(t,whole_trip); $$;
revoke all on function triptrail_private.expense_people(uuid,boolean),public.tt_expense_people(uuid,boolean) from public;
grant execute on function triptrail_private.expense_people(uuid,boolean),public.tt_expense_people(uuid,boolean) to authenticated;
-- Allocate integer cents using largest remainders. No client-supplied percentages are used.
create function triptrail_private.allocate_bill(people jsonb, included text[], cents bigint) returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare total numeric; result jsonb;
begin
 if cents<=0 or coalesce(cardinality(included),0)=0 or cardinality(included)<>(select count(distinct x) from unnest(included) x) then raise exception 'Choose at least one distinct participant'; end if;
 if exists(select 1 from unnest(included) i where not exists(select 1 from jsonb_array_elements(people) p where p->>'id'=i)) then raise exception 'A participant is no longer available. Refresh the bill.'; end if;
 if exists(select 1 from jsonb_array_elements(people) p where p->>'id'=any(included) and (p->>'weight')::numeric<0) then raise exception 'Invalid admin split weights'; end if;
 select sum((p->>'weight')::numeric) into total from jsonb_array_elements(people) p where p->>'id'=any(included);
 if coalesce(total,0)<=0 then raise exception 'The admin must configure a positive split for the included people'; end if;
 with weighted as (
  select p, cents*(p->>'weight')::numeric/total exact from jsonb_array_elements(people) p where p->>'id'=any(included)
 ), ranked as (
  select p,floor(exact)::bigint base,row_number() over(order by exact-floor(exact) desc,(p->>'id') collate "C") rank,sum(floor(exact)) over() assigned from weighted
 ) select jsonb_agg(p||jsonb_build_object('cents',base+case when rank<=cents-assigned then 1 else 0 end) order by p->>'id') into result from ranked;
 return result;
end;
$$;
revoke all on function triptrail_private.allocate_bill(jsonb,text[],bigint) from public;
create function triptrail_private.cleanup_shared_bill() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.uid()<>old.admin_id then raise exception 'Only the admin can delete shared bills'; end if;
 delete from public.tt_expenses where payload->>'globalExpenseId'=old.id::text;
 return old;
end;
$$;
revoke all on function triptrail_private.cleanup_shared_bill() from public;
create trigger tt_shared_bill_cleanup after delete on public.tt_shared_expenses for each row execute function triptrail_private.cleanup_shared_bill();
create function triptrail_private.receipt_used(path text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (exists(select 1 from public.tt_expenses where payload->>'receiptPath'=path) or exists(select 1 from public.tt_shared_expenses where payload->>'receiptPath'=path));
$$;
create function triptrail_private.can_read_receipt(path text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (
 exists(select 1 from public.tt_expenses e where e.payload->>'receiptPath'=path and triptrail_private.is_member(e.trip_id))
 or exists(select 1 from public.tt_shared_expenses e where e.payload->>'receiptPath'=path and triptrail_private.in_bill_group(e.group_id))
 );
$$;
revoke all on function triptrail_private.receipt_used(text),triptrail_private.can_read_receipt(text) from public;
grant execute on function triptrail_private.receipt_used(text),triptrail_private.can_read_receipt(text) to authenticated;
create function triptrail_private.save_bill(t uuid, expense_id text, bill_id uuid, expected_version integer, details jsonb, included_people text[], whole_trip boolean) returns void
language plpgsql security definer set search_path='' as $$
declare g uuid; owner_id uuid; author uuid; old_global public.tt_shared_expenses; old_local public.tt_expenses;
 old_payload jsonb; old_scope boolean=false; old_version integer=0; origin uuid; people jsonb; selected jsonb; prior jsonb;
 cents bigint; amount numeric; payload jsonb; ledger jsonb; allocations jsonb='[]'; car record; shares jsonb; payer jsonb; path text;
begin
 g=triptrail_private.bill_group(t);
 if g is null then raise exception 'Trip access denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g::text,0));
 select admin_id into owner_id from public.tt_trips where id=g;
 select * into old_global from public.tt_shared_expenses where id=bill_id for update;
 if found then
  if old_global.group_id<>g or auth.uid()<>old_global.admin_id then raise exception 'Only the trip admin can edit this bill'; end if;
  old_payload=old_global.payload;old_version=old_global.version;old_scope=true;author=old_global.created_by;origin=old_global.origin_trip_id;
 else
  select * into old_local from public.tt_expenses where trip_id=t and id=expense_id for update;
  if found then
   if not triptrail_private.is_admin(t) or old_local.payload ? 'globalExpenseId' then raise exception 'Only the admin can edit an existing bill'; end if;
   old_payload=old_local.payload;old_version=coalesce((old_payload->>'version')::integer,0);author=old_local.created_by;
  else author=auth.uid(); end if;
  origin=t;
 end if;
 if expected_version is distinct from old_version then raise exception 'This bill changed. Refresh before saving.'; end if;
 if jsonb_typeof(details->'amount') is distinct from 'number' then raise exception 'Invalid amount'; end if;
 amount=(details->>'amount')::numeric;
 if amount<=0 or amount>9999999999.99 or amount*100<>trunc(amount*100) then raise exception 'Use a positive amount with at most two decimal places'; end if;
 cents=(amount*100)::bigint;
 if length(trim(coalesce(details->>'title','')))=0 or length(details->>'title')>200 or length(coalesce(details->>'notes',''))>4000 then raise exception 'Check the title and notes'; end if;
 if coalesce(details->>'date','')!~ '^\d{4}-\d{2}-\d{2}$' or to_char((details->>'date')::date,'YYYY-MM-DD')<>details->>'date' then raise exception 'Choose a valid bill date'; end if;
 people=triptrail_private.expense_people(t,whole_trip);
 -- Preserve the saved split and car allocation for an unchanged participant selection.
 if old_payload is not null and old_scope=whole_trip then
  prior=coalesce(old_payload->'participants',old_payload->'splitWeights');
  if prior is null and not old_scope then
   select coalesce(jsonb_agg(jsonb_build_object('id',sh->>'personId','name',p->>'name','weight',sh->'percent','carId',t)),'[]') into prior
   from jsonb_array_elements(coalesce(old_payload->'shares','[]')) sh
   join public.tt_trips tr on tr.id=t cross join lateral jsonb_array_elements(tr.data->'people') p where p->>'id'=sh->>'personId';
  end if;
  if prior is not null and (select array_agg(p->>'id' order by p->>'id') from jsonb_array_elements(prior) p)=(select array_agg(i order by i) from unnest(included_people) i) then
   people=prior;
  end if;
 end if;
 selected=triptrail_private.allocate_bill(people,included_people,cents);
 select p into payer from jsonb_array_elements(triptrail_private.expense_people(t,whole_trip)) p where p->>'id'=details->>'paidBy';
 if payer is null and old_payload is not null and old_payload->>'paidBy'=details->>'paidBy' then payer=jsonb_build_object('id',details->>'paidBy','name',coalesce(old_payload->>'payerName',(select p->>'name' from public.tt_trips tr cross join lateral jsonb_array_elements(tr.data->'people') p where tr.id=t and p->>'id'=details->>'paidBy'),'Pagador anterior'),'carId',coalesce(old_payload->>'payerCarId',t::text)); end if;
 if payer is null then raise exception 'Choose an available payer'; end if;
 path=nullif(details->>'receiptPath','');
 if path is not null and path is distinct from old_payload->>'receiptPath' then
  if split_part(path,'/',1)<>t::text or not exists(select 1 from storage.objects o where o.bucket_id='trip-receipts' and o.name=path and o.owner_id=auth.uid()::text) then raise exception 'Upload the receipt to this car first'; end if;
 end if;
 payload=jsonb_build_object('title',trim(details->>'title'),'amount',amount,'category',coalesce(nullif(details->>'category',''),'Otro'),'date',details->>'date','paidBy',details->>'paidBy','payerName',payer->>'name','payerCarId',payer->>'carId','notes',coalesce(details->>'notes',''),'receiptPath',path,'version',old_version+1,'wholeTrip',whole_trip);
 if old_scope then delete from public.tt_shared_expenses where id=bill_id;
 elsif old_local.id is not null then delete from public.tt_expenses where trip_id=t and id=expense_id; end if;
 if whole_trip then
  payload=payload||jsonb_build_object('participants',selected);
  for car in select p->>'carId' id,sum((p->>'cents')::bigint)::bigint cost from jsonb_array_elements(selected) p group by p->>'carId' loop
   if car.cost>0 then
    select jsonb_agg(jsonb_build_object('personId',p->>'id','percent',(p->>'cents')::numeric*100/car.cost,'amountCents',(p->>'cents')::bigint)) into shares from jsonb_array_elements(selected) p where p->>'carId'=car.id;
    ledger=payload-'participants'||jsonb_build_object('id','shared:'||bill_id::text,'amount',car.cost::numeric/100,'globalTotal',amount,'globalExpenseId',bill_id,'shares',shares);
    allocations=allocations||jsonb_build_array(jsonb_build_object('tripId',car.id,'payload',ledger));
   end if;
  end loop;
  insert into public.tt_shared_expenses(id,group_id,origin_trip_id,admin_id,created_by,version,payload) values(bill_id,g,origin,owner_id,author,old_version+1,payload||jsonb_build_object('allocations',allocations));
  insert into public.tt_expenses(trip_id,id,created_by,payload) select (a->>'tripId')::uuid,'shared:'||bill_id::text,author,a->'payload' from jsonb_array_elements(allocations) a;
 else
  select jsonb_agg(jsonb_build_object('personId',p->>'id','percent',(p->>'cents')::numeric*100/cents,'amountCents',(p->>'cents')::bigint)) into shares from jsonb_array_elements(selected) p;
  payload=payload||jsonb_build_object('id',expense_id,'shares',shares,'splitWeights',selected);
  insert into public.tt_expenses(trip_id,id,created_by,payload) values(t,expense_id,author,payload);
 end if;
end;
$$;
create function public.tt_save_bill(t uuid, expense_id text, bill_id uuid, expected_version integer, details jsonb, included_people text[], whole_trip boolean) returns void
language sql security invoker set search_path='' as $$ select triptrail_private.save_bill(t,expense_id,bill_id,expected_version,details,included_people,whole_trip); $$;
revoke all on function triptrail_private.save_bill(uuid,text,uuid,integer,jsonb,text[],boolean),public.tt_save_bill(uuid,text,uuid,integer,jsonb,text[],boolean) from public;
grant execute on function triptrail_private.save_bill(uuid,text,uuid,integer,jsonb,text[],boolean),public.tt_save_bill(uuid,text,uuid,integer,jsonb,text[],boolean) to authenticated;
-- Shared ledger copies cannot be independently edited/deleted through the old API.
create function triptrail_private.protect_bill_ledger() returns trigger language plpgsql security definer set search_path='' as $$
declare expected jsonb; header public.tt_shared_expenses; people jsonb; included text[]; allocated jsonb; shares jsonb; cost bigint; path text;
begin
 if tg_op='DELETE' then
  if old.payload ? 'globalExpenseId' and exists(select 1 from public.tt_shared_expenses where id=(old.payload->>'globalExpenseId')::uuid) then raise exception 'Delete the shared bill instead of one car allocation'; end if;
  return old;
 end if;
 if new.payload ? 'globalExpenseId' then
  select * into header from public.tt_shared_expenses where id=(new.payload->>'globalExpenseId')::uuid;
  select a->'payload' into expected from jsonb_array_elements(header.payload->'allocations') a where a->>'tripId'=new.trip_id::text;
  if expected is null or expected<>new.payload or new.id<>'shared:'||header.id::text or new.created_by<>header.created_by then raise exception 'Shared bill allocations are server-managed'; end if;
 else
  path=nullif(new.payload->>'receiptPath','');
  if path is not null and (split_part(path,'/',1)<>new.trip_id::text or not exists(select 1 from storage.objects o where o.bucket_id='trip-receipts' and o.name=path)) then raise exception 'Invalid receipt path'; end if;
  if tg_op='INSERT' and not triptrail_private.is_admin(new.trip_id) then
   if not triptrail_private.is_member(new.trip_id) then raise exception 'Trip access denied'; end if;
   people=triptrail_private.expense_people(new.trip_id,false);
   if not exists(select 1 from jsonb_array_elements(people) p where p->>'id'=new.payload->>'paidBy') then raise exception 'Choose an available payer'; end if;
   select coalesce(array_agg(sh->>'personId'),(select array_agg(p->>'id') from jsonb_array_elements(people) p)) into included from jsonb_array_elements(coalesce(new.payload->'shares','[]')) sh;
   cost=((new.payload->>'amount')::numeric*100)::bigint;
   if (new.payload->>'amount')::numeric*100<>cost then raise exception 'Use at most two decimal places'; end if;
   allocated=triptrail_private.allocate_bill(people,included,cost);
   select jsonb_agg(jsonb_build_object('personId',p->>'id','percent',(p->>'cents')::numeric*100/cost,'amountCents',(p->>'cents')::bigint)) into shares from jsonb_array_elements(allocated) p;
   if path is not null and not exists(select 1 from storage.objects o where o.bucket_id='trip-receipts' and o.name=path and o.owner_id=auth.uid()::text) then raise exception 'Receipt ownership mismatch'; end if;
   new.payload=new.payload||jsonb_build_object('shares',shares,'splitWeights',allocated,'wholeTrip',false,'payerName',(select p->>'name' from jsonb_array_elements(people) p where p->>'id'=new.payload->>'paidBy'),'payerCarId',new.trip_id);
  end if;
 end if;
 return new;
end;
$$;
revoke all on function triptrail_private.protect_bill_ledger() from public;
create trigger tt_bill_ledger_guard before insert or update or delete on public.tt_expenses for each row execute function triptrail_private.protect_bill_ledger();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('trip-receipts','trip-receipts',false,10485760,array['image/jpeg','image/png','image/webp']) on conflict(id) do update set public=false,file_size_limit=10485760,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
create policy tt_receipts_read on storage.objects for select to authenticated using(bucket_id='trip-receipts' and (triptrail_private.can_read_receipt(name) or owner_id=(select auth.uid()::text) and not triptrail_private.receipt_used(name)));
create policy tt_receipts_add on storage.objects for insert to authenticated with check(bucket_id='trip-receipts' and owner_id=(select auth.uid()::text) and split_part(name,'/',1) ~* '^[0-9a-f-]{36}$' and triptrail_private.is_member(split_part(name,'/',1)::uuid));
create policy tt_receipts_remove on storage.objects for delete to authenticated using(bucket_id='trip-receipts' and owner_id=(select auth.uid()::text) and not triptrail_private.receipt_used(name));
commit;

-- Packing and stop assignment. Existing installations use add-packing-and-stop-cars.sql.
begin;
create or replace function triptrail_private.packing_item(t uuid, action text, item jsonb) returns void language plpgsql security definer set search_path='' as $$
declare d jsonb;items jsonb;v jsonb;s jsonb;entry jsonb;matched boolean:=false;result jsonb:='[]';sid text;
begin
 if auth.uid() is null or not triptrail_private.is_member(t) then raise exception 'Trip access required' using errcode='42501';end if;
 select data into d from public.tt_trips where id=t for update;items:=coalesce(d->'packingItems','[]');
 if jsonb_typeof(items)<>'array' or jsonb_typeof(item)<>'object' then raise exception 'Invalid packing data';end if;
 if action='add' then
  if jsonb_typeof(item->'items') is distinct from 'array' or jsonb_array_length(item->'items') not between 1 and 50 or jsonb_array_length(items)+jsonb_array_length(item->'items')>1000 then raise exception 'Add 1 to 50 items, up to 1000 per car';end if;
  sid:=nullif(item->>'stopId','');
  if sid is not null then select value into s from jsonb_array_elements(coalesce(d->'stops','[]')) where value->>'id'=sid;if s is null then raise exception 'Activity no longer exists';end if;end if;
  for v in select value from jsonb_array_elements(item->'items') loop
   if jsonb_typeof(v->'title') is distinct from 'string' or length(trim(v->>'title')) not between 1 and 160 then raise exception 'Item name must have 1 to 160 characters';end if;
   entry:=jsonb_build_object('id',gen_random_uuid()::text,'title',trim(v->>'title'),'packed',false,'stopId',sid,'stopName',s->>'name','createdBy',auth.uid());items:=items||jsonb_build_array(entry);
  end loop;
 elsif action in ('check','remove') then
  for v in select value from jsonb_array_elements(items) loop
   if v->>'id'=item->>'id' then
    matched:=true;
    if action='remove' then if not triptrail_private.is_admin(t) and v->>'createdBy' is distinct from auth.uid()::text then raise exception 'Only the author or admin can remove this item' using errcode='42501';end if;continue;end if;
    if jsonb_typeof(item->'packed') is distinct from 'boolean' then raise exception 'Invalid packed status';end if;v:=jsonb_set(v,'{packed}',item->'packed');
   end if;
   result:=result||jsonb_build_array(v);
  end loop;
  if not matched then raise exception 'Item no longer exists';end if;items:=result;
 else raise exception 'Unsupported packing action';end if;
 update public.tt_trips set data=jsonb_set(data,'{packingItems}',items),revision=revision+1 where id=t;
end$$;
create or replace function public.tt_packing_item(t uuid, action text, item jsonb) returns void language sql security invoker set search_path='' as $$select triptrail_private.packing_item(t,action,item)$$;
create or replace function public.tt_set_stop_cars(t uuid, stop_data jsonb, car_trips uuid[], expected_revisions jsonb, source_data jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare g uuid;r record;sid text;stops jsonb;d jsonb;old_stop jsonb;target_stop jsonb;selected boolean;geometry_changed boolean;
begin
 if auth.uid() is null or not triptrail_private.is_admin(t) then raise exception 'Only the admin can assign stops' using errcode='42501';end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) into g;
 if not triptrail_private.is_admin(g) then raise exception 'Trip admin required' using errcode='42501';end if;
 if jsonb_typeof(stop_data)<>'object' or length(coalesce(stop_data->>'id','')) not between 1 and 160 or length(trim(coalesce(stop_data->>'name','')))=0 or jsonb_typeof(stop_data->'lat') is distinct from 'number' or jsonb_typeof(stop_data->'lng') is distinct from 'number' then raise exception 'Invalid stop';end if;
 if (stop_data->>'lat')::numeric not between -90 and 90 or (stop_data->>'lng')::numeric not between -180 and 180 then raise exception 'Invalid coordinates';end if;
 if coalesce(cardinality(car_trips),0)=0 or exists(select from unnest(car_trips) c where c is null or not(c=g or exists(select from public.tt_trip_cars where trip_id=c and group_id=g))) then raise exception 'Select at least one car from this trip';end if;
 if jsonb_typeof(source_data->'stops') is distinct from 'array' then raise exception 'Invalid source stops';end if;
 perform pg_advisory_xact_lock(hashtext('triptrail-stop-cars'),hashtext(g::text));
 perform id from public.tt_trips where id=g or id in(select trip_id from public.tt_trip_cars where group_id=g) order by id for update;
 sid:=stop_data->>'id';
 for r in select id,data,revision from public.tt_trips where id=g or id in(select trip_id from public.tt_trip_cars where group_id=g) order by id loop
  if not triptrail_private.is_admin(r.id) then raise exception 'Car admin required' using errcode='42501';end if;
  if (expected_revisions->>r.id::text)::integer is distinct from r.revision then raise exception 'Trip changed. Refresh before assigning cars' using errcode='40001';end if;
  select value into old_stop from jsonb_array_elements(coalesce(r.data->'stops','[]')) where value->>'id'=sid;
  selected:=r.id=any(car_trips);if not selected and old_stop is null and r.id<>t then continue;end if;
  target_stop:=stop_data;
  if r.id<>t then
   target_stop:=target_stop-'kmFromPrevious'-'routeKmFromPrevious'-'routeDurationFromPrevious';
   if old_stop is not null then target_stop:=target_stop||jsonb_strip_nulls(jsonb_build_object('kmFromPrevious',old_stop->'kmFromPrevious','routeKmFromPrevious',old_stop->'routeKmFromPrevious','routeDurationFromPrevious',old_stop->'routeDurationFromPrevious'));end if;
  end if;
  d:=r.data;
  if r.id=t then d:=jsonb_set(d,'{stops}',source_data->'stops');if source_data ? 'stopOrder' then d:=jsonb_set(d,'{stopOrder}',source_data->'stopOrder');end if;end if;
  select coalesce(jsonb_agg(case when value->>'id'=sid then target_stop else value end order by ordinal),'[]') into stops from jsonb_array_elements(coalesce(d->'stops','[]')) with ordinality e(value,ordinal) where selected or value->>'id'<>sid;
  if selected and not exists(select from jsonb_array_elements(stops) where value->>'id'=sid) then stops:=stops||jsonb_build_array(target_stop);end if;
  if selected and coalesce((stop_data->>'isDeparture')::boolean,false) then select jsonb_agg(case when value->>'id'<>sid then value-'isDeparture' else value end order by ordinal) into stops from jsonb_array_elements(stops) with ordinality e(value,ordinal);end if;
  geometry_changed:=selected is distinct from (old_stop is not null) or selected and (old_stop->'lat' is distinct from stop_data->'lat' or old_stop->'lng' is distinct from stop_data->'lng') or (select jsonb_agg(value->'id') from jsonb_array_elements(coalesce(r.data->'stops','[]'))) is distinct from (select jsonb_agg(value->'id') from jsonb_array_elements(stops));
  d:=jsonb_set(d,'{stops}',stops);if geometry_changed then d:=d-'routeCache';end if;
  update public.tt_trips set data=d,revision=revision+1 where id=r.id;
 end loop;
end$$;
revoke all on function triptrail_private.packing_item(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function triptrail_private.packing_item(uuid,text,jsonb) to authenticated;
revoke all on function public.tt_packing_item(uuid,text,jsonb),public.tt_set_stop_cars(uuid,jsonb,uuid[],jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.tt_packing_item(uuid,text,jsonb),public.tt_set_stop_cars(uuid,jsonb,uuid[],jsonb,jsonb) to authenticated;
commit;

-- Authors may edit pending proposal timing; acceptance stays admin-only.
begin;
create or replace function triptrail_private.edit_stop_proposal(s uuid, stop_data jsonb, new_reason text, new_cost numeric) returns void language plpgsql security definer set search_path='' as $$
declare proposal public.tt_suggestions;
begin
 select * into proposal from public.tt_suggestions where id=s for update;
 if auth.uid() is null or proposal.id is null or proposal.created_by<>auth.uid() or not triptrail_private.is_member(proposal.trip_id) then raise exception 'Only the proposer can edit this suggestion' using errcode='42501';end if;
 if proposal.status<>'pending' then raise exception 'This suggestion is no longer pending' using errcode='40001';end if;
 if jsonb_typeof(stop_data)<>'object' or length(trim(coalesce(new_reason,''))) not between 1 and 4000 or new_cost is null or new_cost<0 then raise exception 'Invalid suggestion';end if;
 update public.tt_suggestions set stop=stop_data,reason=trim(new_reason),estimated_cost=new_cost where id=s;
end$$;
create or replace function public.tt_edit_stop_proposal(s uuid, stop_data jsonb, new_reason text, new_cost numeric) returns void language sql security invoker set search_path='' as $$select triptrail_private.edit_stop_proposal(s,stop_data,new_reason,new_cost)$$;
revoke all on function triptrail_private.edit_stop_proposal(uuid,jsonb,text,numeric),public.tt_edit_stop_proposal(uuid,jsonb,text,numeric) from public,anon,authenticated;
grant execute on function triptrail_private.edit_stop_proposal(uuid,jsonb,text,numeric),public.tt_edit_stop_proposal(uuid,jsonb,text,numeric) to authenticated;
commit;

-- Undated ideas remain pending. Only admins may assign a day to another user's proposal.
begin;
create or replace function triptrail_private.schedule_stop_proposal(s uuid, proposal_day date) returns void
language plpgsql security definer set search_path='' as $$
declare proposal public.tt_suggestions; day_text text;
begin
 select * into proposal from public.tt_suggestions where id=s for update;
 if auth.uid() is null or proposal.id is null or not triptrail_private.is_admin(proposal.trip_id) then
  raise exception 'Only the trip admin can schedule a suggestion' using errcode='42501';
 end if;
 if proposal.status<>'pending' then raise exception 'This suggestion is no longer pending' using errcode='40001'; end if;
 if proposal_day is null or proposal_day not between date '0001-01-01' and date '9999-12-31' then raise exception 'Choose a valid proposal day'; end if;
 day_text:=to_char(proposal_day,'YYYY-MM-DD');
 update public.tt_suggestions set stop=(stop-'insertAfter'-'nextDeparture'-'routeKmFromPrevious'-'routeDurationFromPrevious'-'kmFromPrevious')||
  jsonb_build_object('date',day_text,'time','','dayAnchor',day_text,'timeAnchor','auto','arrivalAnchor',null,'departureAnchor',null,'legDeparture',null,'arrivalPending',false)
 where id=s;
end$$;
create or replace function public.tt_schedule_stop_proposal(s uuid, proposal_day date) returns void
language sql security invoker set search_path='' as $$select triptrail_private.schedule_stop_proposal(s,proposal_day)$$;
revoke all on function triptrail_private.schedule_stop_proposal(uuid,date),public.tt_schedule_stop_proposal(uuid,date) from public,anon,authenticated;
grant execute on function triptrail_private.schedule_stop_proposal(uuid,date),public.tt_schedule_stop_proposal(uuid,date) to authenticated;

-- Reject undated acceptance at the database boundary, including the single- and multi-car RPCs.
-- Their writes to tt_trips roll back in the same transaction if this trigger rejects the update.
create or replace function triptrail_private.require_scheduled_suggestion() returns trigger
language plpgsql security invoker set search_path='' as $$
declare day_text text;
begin
 if new.status='accepted' and old.status is distinct from new.status then
  day_text:=new.stop->>'date';
  if day_text is null or day_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
   raise exception 'Assign a day before accepting this suggestion' using errcode='22023';
  end if;
  if to_char(day_text::date,'YYYY-MM-DD')<>day_text then
   raise exception 'Choose a valid proposal day' using errcode='22023';
  end if;
 end if;
 return new;
end$$;
revoke all on function triptrail_private.require_scheduled_suggestion() from public,anon,authenticated;
drop trigger if exists require_scheduled_suggestion on public.tt_suggestions;
create trigger require_scheduled_suggestion before update of status on public.tt_suggestions
for each row execute function triptrail_private.require_scheduled_suggestion();
commit;

-- Suggestions and votes are shared within a trip group, not just the originating car.
begin;
create or replace function triptrail_private.can_access_group_proposal(t uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and triptrail_private.in_bill_group(
  coalesce((select group_id from public.tt_trip_cars where trip_id=t),t)
 );
$$;
revoke all on function triptrail_private.can_access_group_proposal(uuid) from public,anon,authenticated;
grant execute on function triptrail_private.can_access_group_proposal(uuid) to authenticated;

-- Only group/car identifiers are shared here; tt_trips, expenses and members keep their own RLS.
drop policy if exists cars_read on public.tt_trip_cars;
create policy cars_read on public.tt_trip_cars for select to authenticated
using (triptrail_private.in_bill_group(group_id));
drop policy if exists suggestions_read on public.tt_suggestions;
create policy suggestions_read on public.tt_suggestions for select to authenticated
using (triptrail_private.can_access_group_proposal(trip_id));
drop policy if exists votes_read on public.tt_suggestion_votes;
create policy votes_read on public.tt_suggestion_votes for select to authenticated using (
 exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and triptrail_private.can_access_group_proposal(s.trip_id))
);
drop policy if exists votes_add on public.tt_suggestion_votes;
create policy votes_add on public.tt_suggestion_votes for insert to authenticated with check (
 user_id=(select auth.uid()) and exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and s.status='pending' and triptrail_private.can_access_group_proposal(s.trip_id))
);
drop policy if exists votes_edit on public.tt_suggestion_votes;
create policy votes_edit on public.tt_suggestion_votes for update to authenticated using (
 user_id=(select auth.uid()) and exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and s.status='pending' and triptrail_private.can_access_group_proposal(s.trip_id))
) with check (
 user_id=(select auth.uid()) and exists(select 1 from public.tt_suggestions s where s.id=suggestion_id and s.status='pending' and triptrail_private.can_access_group_proposal(s.trip_id))
);

-- The author can still edit a pending suggestion after moving to another car in the same trip.
create or replace function triptrail_private.edit_stop_proposal(s uuid, stop_data jsonb, new_reason text, new_cost numeric) returns void
language plpgsql security definer set search_path='' as $$
declare proposal public.tt_suggestions;
begin
 select * into proposal from public.tt_suggestions where id=s for update;
 if auth.uid() is null or proposal.id is null or proposal.created_by<>auth.uid() or not triptrail_private.can_access_group_proposal(proposal.trip_id) then raise exception 'Only the proposer can edit this suggestion' using errcode='42501';end if;
 if proposal.status<>'pending' then raise exception 'This suggestion is no longer pending' using errcode='40001';end if;
 if jsonb_typeof(stop_data)<>'object' or length(trim(coalesce(new_reason,''))) not between 1 and 4000 or new_cost is null or new_cost<0 then raise exception 'Invalid suggestion';end if;
 update public.tt_suggestions set stop=stop_data,reason=trim(new_reason),estimated_cost=new_cost where id=s;
end$$;
revoke all on function triptrail_private.edit_stop_proposal(uuid,jsonb,text,numeric) from public,anon,authenticated;
grant execute on function triptrail_private.edit_stop_proposal(uuid,jsonb,text,numeric) to authenticated;
commit;


-- Run once after the existing car and group proposal migrations.
-- A link identifies a trip; only administrator approval grants membership.
begin;
create table if not exists public.tt_access_requests (
 trip_id uuid not null references public.tt_trips(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 email text not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 assigned_trip_id uuid references public.tt_trips(id) on delete set null,
 created_at timestamptz not null default now(),
 decided_at timestamptz,
 primary key(trip_id,user_id)
);
alter table public.tt_access_requests enable row level security;
revoke all on public.tt_access_requests from public,anon,authenticated;
grant select on public.tt_access_requests to authenticated;
drop policy if exists access_requests_read on public.tt_access_requests;
create policy access_requests_read on public.tt_access_requests for select to authenticated
using(user_id=(select auth.uid()) or triptrail_private.is_admin(trip_id));
create or replace function triptrail_private.request_trip_access(t uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); actor_email text; g uuid;
begin
 if actor is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then
  raise exception 'Debes iniciar sesión' using errcode='42501';
 end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) into g;
 if not exists(select 1 from public.tt_trips where id=g) then raise exception 'Invitación no disponible'; end if;
 select email into actor_email from auth.users where id=actor;
 if actor_email is null then raise exception 'Se requiere una cuenta con email'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g::text,0));
 if triptrail_private.in_bill_group(g) then return; end if;
 insert into public.tt_access_requests(trip_id,user_id,email) values(g,actor,actor_email)
 on conflict(trip_id,user_id) do nothing;
end;
$$;
create or replace function triptrail_private.decide_trip_access(t uuid,requester uuid,approve boolean,car uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_request public.tt_access_requests; person_id text; doc jsonb; member_car uuid;
begin
 if auth.uid() is null or not triptrail_private.is_admin(t) or approve is null then
  raise exception 'Solo el administrador puede autorizar accesos' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(t::text,0));
 select * into v_request from public.tt_access_requests where trip_id=t and user_id=requester for update;
 if not found or v_request.status<>'pending' then raise exception 'La solicitud ya no está pendiente'; end if;
 if not approve then
  update public.tt_access_requests set status='rejected',decided_at=now() where trip_id=t and user_id=requester;
  return;
 end if;
 if car is null or not triptrail_private.is_admin(car)
 or coalesce((select group_id from public.tt_trip_cars where trip_id=car),car)<>t then
  raise exception 'Selecciona un coche de este viaje' using errcode='42501';
 end if;
 select m.trip_id into member_car from public.tt_members m where m.user_id=requester
 and (m.trip_id=t or exists(select 1 from public.tt_trip_cars c where c.trip_id=m.trip_id and c.group_id=t)) limit 1;
 if member_car is not null then
  update public.tt_access_requests set status='approved',assigned_trip_id=member_car,decided_at=now() where trip_id=t and user_id=requester;
  return;
 end if;
 select data into doc from public.tt_trips where id=car for update;
 if doc is null then raise exception 'Coche no disponible'; end if;
 insert into public.tt_members(trip_id,user_id) values(car,requester) on conflict do nothing;
 if not exists(select 1 from jsonb_array_elements(coalesce(doc->'people','[]'::jsonb)) p where p->>'accountId'=requester::text and coalesce((p->>'inactive')::boolean,false)=false) then
  person_id:=gen_random_uuid()::text;
  update public.tt_trips set data=jsonb_set(doc,'{people}',coalesce(doc->'people','[]'::jsonb)||jsonb_build_array(jsonb_build_object('id',person_id,'accountId',requester,'name',left(split_part(v_request.email,'@',1),80),'share',0))),revision=revision+1 where id=car;
 end if;
 update public.tt_access_requests set status='approved',assigned_trip_id=car,decided_at=now() where trip_id=t and user_id=requester;
end;
$$;
create or replace function public.tt_request_trip_access(t uuid) returns void
language sql security invoker set search_path='' as $$ select triptrail_private.request_trip_access(t) $$;
create or replace function public.tt_decide_trip_access(t uuid,requester uuid,approve boolean,car uuid) returns void
language sql security invoker set search_path='' as $$ select triptrail_private.decide_trip_access(t,requester,approve,car) $$;
revoke all on function triptrail_private.request_trip_access(uuid),triptrail_private.decide_trip_access(uuid,uuid,boolean,uuid),public.tt_request_trip_access(uuid),public.tt_decide_trip_access(uuid,uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function triptrail_private.request_trip_access(uuid),triptrail_private.decide_trip_access(uuid,uuid,boolean,uuid),public.tt_request_trip_access(uuid),public.tt_decide_trip_access(uuid,uuid,boolean,uuid) to authenticated;
commit;


begin;
create or replace function triptrail_private.edit_packing(t uuid, action text, payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare d jsonb; items jsonb; containers jsonb; v jsonb; g jsonb; r jsonb; result jsonb:='[]'; sid text; cid text; ident text; title text; actor uuid:=auth.uid(); admin boolean; matched boolean:=false; selected jsonb; links jsonb; k text; new_items jsonb;
begin
 if actor is null or not triptrail_private.is_member(t) then raise exception 'Trip access required' using errcode='42501';end if;
 admin:=triptrail_private.is_admin(t);
 select data into d from public.tt_trips where id=t for update;
 if d is null or jsonb_typeof(payload) is distinct from 'object' then raise exception 'Invalid packing data';end if;
 items:=coalesce(d->'packingItems','[]');containers:=coalesce(d->'packingContainers','[]');
 ident:=payload->>'id';cid:=nullif(payload->>'containerId','');sid:=nullif(payload->>'stopId','');
 if cid is not null and not exists(select 1 from jsonb_array_elements(containers) x where x->>'id'=cid)
 and not exists(select 1 from jsonb_array_elements(items) x where (case when x ? 'containerId' then x->>'containerId' when nullif(x->>'stopId','') is not null then 'activity:'||(x->>'stopId') end)=cid) then raise exception 'Container no longer exists';end if;
 if action='container-create' then
  title:=trim(payload->>'name');
  if coalesce(length(title),0) not between 1 and 160 or coalesce(length(ident),0) not between 1 and 160 or ident like 'activity:%' or jsonb_array_length(containers)>=100 or exists(select 1 from jsonb_array_elements(containers) x where x->>'id'=ident) then raise exception 'Invalid container';end if;
  containers:=containers||jsonb_build_array(jsonb_build_object('id',ident,'name',title,'createdBy',actor));
 elsif action in ('container-rename','container-remove') then
  select value into g from jsonb_array_elements(containers) where value->>'id'=ident;
  if g is null or (not admin and g->>'createdBy' is distinct from actor::text) then raise exception 'Only author or admin can edit container' using errcode='42501';end if;
  select coalesce(jsonb_agg(value order by ordinal),'[]') into containers from jsonb_array_elements(containers) with ordinality e(value,ordinal) where value->>'id'<>ident;
  if action='container-rename' then
   title:=trim(payload->>'name');if coalesce(length(title),0) not between 1 and 160 then raise exception 'Invalid container name';end if;
   containers:=containers||jsonb_build_array(g||jsonb_build_object('name',title));
  else
   for v in select value from jsonb_array_elements(items) loop
    k:=case when v ? 'containerId' then v->>'containerId' when nullif(v->>'stopId','') is not null then 'activity:'||(v->>'stopId') end;
    if k=ident then
     if not admin and v->>'createdBy' is distinct from actor::text then raise exception 'Container contains other users items' using errcode='42501';end if;
     v:=v||jsonb_build_object('containerId',null);
    end if;
    result:=result||jsonb_build_array(v);
   end loop;
   items:=result;
  end if;
 elsif action='item-edit' then
  title:=trim(payload->>'title');if coalesce(length(title),0) not between 1 and 160 then raise exception 'Invalid item name';end if;
  for v in select value from jsonb_array_elements(items) loop
   if v->>'id'=ident then
    if not admin and v->>'createdBy' is distinct from actor::text then raise exception 'Only author or admin can edit item' using errcode='42501';end if;
    matched:=true;v:=v||jsonb_build_object('title',title,'containerId',cid);
   end if;
   result:=result||jsonb_build_array(v);
  end loop;
  if not matched then raise exception 'Item no longer exists';end if;items:=result;
 elsif action in ('add-items','stop-items') then
  new_items:=coalesce(payload->'items','[]');
  if jsonb_typeof(new_items) is distinct from 'array' or jsonb_array_length(new_items)>50 or jsonb_array_length(items)+jsonb_array_length(new_items)>1000 then raise exception 'Item limit exceeded';end if;
  if action='stop-items' then
   if sid is null or not exists(select 1 from jsonb_array_elements(coalesce(d->'stops','[]')) x where x->>'id'=sid) then raise exception 'Activity no longer exists';end if;
   selected:=payload->'selectedIds';
   if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>1000 or exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string' or not exists(select 1 from jsonb_array_elements(items) i where i->>'id'=(x#>>'{}'))) then raise exception 'Invalid selected items';end if;
   for v in select value from jsonb_array_elements(items) loop
    links:=case when jsonb_typeof(v->'stopIds')='array' then v->'stopIds' when nullif(v->>'stopId','') is not null then jsonb_build_array(v->>'stopId') else '[]'::jsonb end;
    if selected ? (v->>'id') then
     if not (links ? sid) then links:=links||jsonb_build_array(sid);end if;
    else links:=links-sid;end if;
    result:=result||jsonb_build_array(v||jsonb_build_object('stopIds',links));
   end loop;
   items:=result;
  else sid:=null;end if;
  for r in select value from jsonb_array_elements(new_items) loop
   title:=trim(r->>'title');ident:=r->>'id';
   if coalesce(length(title),0) not between 1 and 160 or coalesce(length(ident),0) not between 1 and 160 or exists(select 1 from jsonb_array_elements(items) x where x->>'id'=ident) then raise exception 'Invalid item';end if;
   items:=items||jsonb_build_array(jsonb_build_object('id',ident,'title',title,'packed',false,'containerId',cid,'stopId',sid,'stopName',(select x->>'name' from jsonb_array_elements(coalesce(d->'stops','[]')) x where x->>'id'=sid limit 1),'stopIds',case when sid is null then '[]'::jsonb else jsonb_build_array(sid) end,'createdBy',actor));
  end loop;
 else raise exception 'Unsupported packing action';end if;
 update public.tt_trips set data=jsonb_set(jsonb_set(d,'{packingItems}',items),'{packingContainers}',containers),revision=revision+1 where id=t;
end;
$$;
create or replace function public.tt_edit_packing(t uuid,action text,payload jsonb) returns void language sql security invoker set search_path='' as $$select triptrail_private.edit_packing(t,action,payload)$$;
revoke all on function triptrail_private.edit_packing(uuid,text,jsonb),public.tt_edit_packing(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function triptrail_private.edit_packing(uuid,text,jsonb),public.tt_edit_packing(uuid,text,jsonb) to authenticated;
commit;


-- One catalog per trip group. Car-only rows are filtered on the server.
begin;
create table if not exists triptrail_private.packing_catalog (
 group_id uuid primary key references public.tt_trips(id) on delete cascade,
 items jsonb not null default '[]' check(jsonb_typeof(items)='array'),
 containers jsonb not null default '[]' check(jsonb_typeof(containers)='array')
);
alter table triptrail_private.packing_catalog enable row level security;
revoke all on triptrail_private.packing_catalog from public,anon,authenticated;
create or replace function triptrail_private.packing_group_access(t uuid, action text, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g uuid; a uuid:=auth.uid(); admin boolean; doc triptrail_private.packing_catalog; r record; v jsonb; x jsonb; grp jsonb; it jsonb; ct jsonb; result jsonb; vi jsonb; vg jsonb; ids jsonb; links jsonb; sid text; cid text; ident text; title text; scope text; old_scope text; prefix text; oldid text; cscope text; item_scope text;
begin
 if a is null or not triptrail_private.is_member(t) then raise exception 'Trip access required' using errcode='42501';end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) into g;
 admin:=triptrail_private.is_admin(g);
 if jsonb_typeof(payload) is distinct from 'object' then raise exception 'Invalid packing payload';end if;
 perform pg_advisory_xact_lock(hashtext('triptrail-packing-catalog'),hashtext(g::text));
 select * into doc from triptrail_private.packing_catalog where group_id=g for update;
 if not found then
  it:='[]';ct:='[]';
  for r in select tr.id,tr.data from public.tt_trips tr where tr.id=g or exists(select 1 from public.tt_trip_cars tc where tc.group_id=g and tc.trip_id=tr.id) order by tr.id loop
   prefix:=r.id::text||':';
   for v in select value from jsonb_array_elements(coalesce(r.data->'packingContainers','[]')) loop
    if nullif(v->>'id','') is not null then
     ct:=ct||jsonb_build_array(v||jsonb_build_object('id',prefix||(v->>'id'),'scopeCarId',r.id));
    end if;
   end loop;
   for v in select value from jsonb_array_elements(coalesce(r.data->'packingItems','[]')) loop
    oldid:=coalesce(nullif(v->>'id',''),gen_random_uuid()::text);
    cid:=case when v ? 'containerId' then nullif(v->>'containerId','') when nullif(v->>'stopId','') is not null then 'activity:'||(v->>'stopId') end;
    if cid is not null and not exists(select 1 from jsonb_array_elements(ct) z where z->>'id'=prefix||cid) then
     ct:=ct||jsonb_build_array(jsonb_build_object('id',prefix||cid,'name',coalesce(nullif(v->>'stopName',''),'Actividad'),'createdBy',v->'createdBy','scopeCarId',r.id));
    end if;
    links:=case when jsonb_typeof(v->'stopIds')='array' then v->'stopIds' when nullif(v->>'stopId','') is not null then jsonb_build_array(v->>'stopId') else '[]'::jsonb end;
    it:=it||jsonb_build_array(v||jsonb_build_object('id',prefix||oldid,'containerId',case when cid is not null then prefix||cid end,'stopIds',links,'scopeCarId',r.id));
   end loop;
  end loop;
  insert into triptrail_private.packing_catalog(group_id,items,containers) values(g,it,ct);
 else it:=doc.items;ct:=doc.containers;end if;
 select coalesce(jsonb_agg(z order by ord),'[]') into vg from jsonb_array_elements(ct) with ordinality q(z,ord) where z->>'scopeCarId' is null or z->>'scopeCarId'=t::text;
 select coalesce(jsonb_agg(z order by ord),'[]') into vi from jsonb_array_elements(it) with ordinality q(z,ord) where (z->>'scopeCarId' is null or z->>'scopeCarId'=t::text) and (z->>'containerId' is null or exists(select 1 from jsonb_array_elements(vg) k where k->>'id'=z->>'containerId'));
 if action='read' then return jsonb_build_object('packingItems',vi,'packingContainers',vg);end if;
 ident:=payload->>'id';cid:=nullif(payload->>'containerId','');sid:=payload->>'stopId';
 if payload ? 'scope' and coalesce(payload->>'scope','') not in ('shared','car') then raise exception 'Invalid scope';end if;
 scope:=case when payload->>'scope'='car' then t::text else null end;
 if cid is not null and not exists(select 1 from jsonb_array_elements(vg) k where k->>'id'=cid) then raise exception 'Container not accessible';end if;
 select z into grp from jsonb_array_elements(vg) z where z->>'id'=cid;
 cscope:=grp->>'scopeCarId';
 if action='container-create' then
  title:=trim(payload->>'name');
  if coalesce(length(title),0) not between 1 and 160 or coalesce(length(ident),0) not between 1 and 200 or exists(select 1 from jsonb_array_elements(ct) z where z->>'id'=ident) or jsonb_array_length(ct)>=500 then raise exception 'Invalid container';end if;
  ct:=ct||jsonb_build_array(jsonb_build_object('id',ident,'name',title,'scopeCarId',scope,'createdBy',a));
 elsif action in ('container-rename','container-remove') then
  select z into grp from jsonb_array_elements(vg) z where z->>'id'=ident;
  if grp is null or not admin and grp->>'createdBy' is distinct from a::text then raise exception 'Container access denied' using errcode='42501';end if;
  if not (payload ? 'scope') then scope:=grp->>'scopeCarId';end if;
  if action='container-rename' then
   title:=trim(payload->>'name');if coalesce(length(title),0) not between 1 and 160 then raise exception 'Invalid container name';end if;
   if scope is not null and exists(select 1 from jsonb_array_elements(it) z where z->>'containerId'=ident and z->>'scopeCarId' is not null and z->>'scopeCarId'<>scope) then raise exception 'Move objects exclusive to other cars before restricting this container';end if;
   if scope is distinct from grp->>'scopeCarId' and not admin and exists(select 1 from jsonb_array_elements(it) z where z->>'containerId'=ident and z->>'createdBy' is distinct from a::text) then raise exception 'Only admin may change scope of a container with other users items' using errcode='42501';end if;
   select coalesce(jsonb_agg(case when z->>'id'=ident then z||jsonb_build_object('name',title,'scopeCarId',scope) else z end order by ord),'[]') into ct from jsonb_array_elements(ct) with ordinality q(z,ord);
  else
   if not admin and exists(select 1 from jsonb_array_elements(it) z where z->>'containerId'=ident and z->>'createdBy' is distinct from a::text) then raise exception 'Container contains other users items' using errcode='42501';end if;
   select coalesce(jsonb_agg(case when z->>'containerId'=ident then z||jsonb_build_object('containerId',null,'scopeCarId',coalesce(z->>'scopeCarId',grp->>'scopeCarId')) else z end order by ord),'[]') into it from jsonb_array_elements(it) with ordinality q(z,ord);
   select coalesce(jsonb_agg(z order by ord),'[]') into ct from jsonb_array_elements(ct) with ordinality q(z,ord) where z->>'id'<>ident;
  end if;
 elsif action in ('item-edit','move-items','remove','check') then
  ids:=case when action='move-items' then payload->'ids' else jsonb_build_array(ident) end;
  if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids) not between 1 and 1000 or exists(select 1 from jsonb_array_elements(ids) z where jsonb_typeof(z)<>'string' or not exists(select 1 from jsonb_array_elements(vi) i where i->>'id'=(z#>>'{}'))) then raise exception 'Invalid or inaccessible items';end if;
  if action<>'check' and not admin and exists(select 1 from jsonb_array_elements(vi) z where ids ? (z->>'id') and z->>'createdBy' is distinct from a::text) then raise exception 'Only author or admin may edit item' using errcode='42501';end if;
  if action='item-edit' then title:=trim(payload->>'title');if coalesce(length(title),0) not between 1 and 160 then raise exception 'Invalid item name';end if;end if;
  if action='check' and jsonb_typeof(payload->'packed') is distinct from 'boolean' then raise exception 'Invalid packed status';end if;
  result:='[]';
  for v in select value from jsonb_array_elements(it) loop
   if ids ? (v->>'id') then
    if action='remove' then continue;
    elsif action='check' then v:=v||jsonb_build_object('packed',payload->'packed');
    else
     select z into x from jsonb_array_elements(ct) z where z->>'id'=v->>'containerId';
     old_scope:=case when cid is not distinct from v->>'containerId' then v->>'scopeCarId' else coalesce(v->>'scopeCarId',x->>'scopeCarId') end;
     item_scope:=case when action='item-edit' and payload ? 'scope' then scope else old_scope end;
     if cscope is not null and item_scope is not null and cscope<>item_scope then raise exception 'Incompatible container and item scope';end if;
     v:=v||jsonb_build_object('containerId',cid,'scopeCarId',item_scope);
     if action='item-edit' then v:=v||jsonb_build_object('title',title);end if;
    end if;
   end if;
   result:=result||jsonb_build_array(v);
  end loop;
  it:=result;
 elsif action in ('add-items','stop-items') then
  ids:=coalesce(payload->'items','[]');
  if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids)>50 or jsonb_array_length(it)+jsonb_array_length(ids)>5000 then raise exception 'Item limit exceeded';end if;
  if action='stop-items' then
   if not exists(select 1 from public.tt_trips tr cross join lateral jsonb_array_elements(coalesce(tr.data->'stops','[]')) z where tr.id=t and z->>'id'=sid) then raise exception 'Activity no longer exists';end if;
   x:=payload->'selectedIds';
   if jsonb_typeof(x) is distinct from 'array' or jsonb_array_length(x)>5000 or exists(select 1 from jsonb_array_elements(x) z where jsonb_typeof(z)<>'string' or not exists(select 1 from jsonb_array_elements(vi) i where i->>'id'=(z#>>'{}'))) then raise exception 'Invalid selection';end if;
   result:='[]';
   for v in select value from jsonb_array_elements(it) loop
    if exists(select 1 from jsonb_array_elements(vi) z where z->>'id'=v->>'id') then
     links:=coalesce(v->'stopIds','[]');
     if x ? (v->>'id') then if not (links ? sid) then links:=links||jsonb_build_array(sid);end if;else links:=links-sid;end if;
     v:=v||jsonb_build_object('stopIds',links);
    end if;
    result:=result||jsonb_build_array(v);
   end loop;
   it:=result;
  else sid:=null;end if;
  for v in select value from jsonb_array_elements(ids) loop
   title:=trim(v->>'title');ident:=v->>'id';
   if coalesce(length(title),0) not between 1 and 160 or coalesce(length(ident),0) not between 1 and 200 or exists(select 1 from jsonb_array_elements(it) z where z->>'id'=ident) then raise exception 'Invalid item';end if;
   it:=it||jsonb_build_array(jsonb_build_object('id',ident,'title',title,'packed',false,'containerId',cid,'scopeCarId',scope,'createdBy',a,'stopIds',case when sid is null then '[]'::jsonb else jsonb_build_array(sid) end));
  end loop;
 else raise exception 'Unsupported packing action';end if;
 update triptrail_private.packing_catalog set items=it,containers=ct where group_id=g;
 select coalesce(jsonb_agg(z order by ord),'[]') into vg from jsonb_array_elements(ct) with ordinality q(z,ord) where z->>'scopeCarId' is null or z->>'scopeCarId'=t::text;
 select coalesce(jsonb_agg(z order by ord),'[]') into vi from jsonb_array_elements(it) with ordinality q(z,ord) where (z->>'scopeCarId' is null or z->>'scopeCarId'=t::text) and (z->>'containerId' is null or exists(select 1 from jsonb_array_elements(vg) k where k->>'id'=z->>'containerId'));
 return jsonb_build_object('packingItems',vi,'packingContainers',vg);
end;
$$;
create or replace function public.tt_packing_group(t uuid,action text,payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select triptrail_private.packing_group_access(t,action,payload)$$;
revoke all on function triptrail_private.packing_group_access(uuid,text,jsonb),public.tt_packing_group(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function triptrail_private.packing_group_access(uuid,text,jsonb),public.tt_packing_group(uuid,text,jsonb) to authenticated;
commit;


-- One catalog per trip group. Car-only rows are filtered on the server.
begin;
create table if not exists triptrail_private.packing_catalog (
 group_id uuid primary key references public.tt_trips(id) on delete cascade,
 items jsonb not null default '[]' check(jsonb_typeof(items)='array'),
 containers jsonb not null default '[]' check(jsonb_typeof(containers)='array')
);
alter table triptrail_private.packing_catalog enable row level security;
revoke all on triptrail_private.packing_catalog from public,anon,authenticated;
create or replace function triptrail_private.packing_group_access(t uuid, action text, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g uuid; a uuid:=auth.uid(); admin boolean; doc triptrail_private.packing_catalog; r record; v jsonb; x jsonb; grp jsonb; it jsonb; ct jsonb; result jsonb; vi jsonb; vg jsonb; ids jsonb; links jsonb; sid text; cid text; ident text; title text; scope text; old_scope text; prefix text; oldid text; cscope text; item_scope text;
begin
 if a is null or not triptrail_private.is_member(t) then raise exception 'Trip access required' using errcode='42501';end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) into g;
 admin:=triptrail_private.is_admin(g);
 if jsonb_typeof(payload) is distinct from 'object' then raise exception 'Invalid packing payload';end if;
 if action='proposal-items' then
  sid:=payload->>'stopId';
  perform 1 from public.tt_suggestions s
   where s.id::text=sid and s.status='pending'
   and coalesce((select group_id from public.tt_trip_cars where trip_id=s.trip_id),s.trip_id)=g
   for update;
  if not found then raise exception 'Proposal unavailable or already decided';end if;
 end if;
 perform pg_advisory_xact_lock(hashtext('triptrail-packing-catalog'),hashtext(g::text));
 select * into doc from triptrail_private.packing_catalog where group_id=g for update;
 if not found then
  it:='[]';ct:='[]';
  for r in select tr.id,tr.data from public.tt_trips tr where tr.id=g or exists(select 1 from public.tt_trip_cars tc where tc.group_id=g and tc.trip_id=tr.id) order by tr.id loop
   prefix:=r.id::text||':';
   for v in select value from jsonb_array_elements(coalesce(r.data->'packingContainers','[]')) loop
    if nullif(v->>'id','') is not null then
     ct:=ct||jsonb_build_array(v||jsonb_build_object('id',prefix||(v->>'id'),'scopeCarId',r.id));
    end if;
   end loop;
   for v in select value from jsonb_array_elements(coalesce(r.data->'packingItems','[]')) loop
    oldid:=coalesce(nullif(v->>'id',''),gen_random_uuid()::text);
    cid:=case when v ? 'containerId' then nullif(v->>'containerId','') when nullif(v->>'stopId','') is not null then 'activity:'||(v->>'stopId') end;
    if cid is not null and not exists(select 1 from jsonb_array_elements(ct) z where z->>'id'=prefix||cid) then
     ct:=ct||jsonb_build_array(jsonb_build_object('id',prefix||cid,'name',coalesce(nullif(v->>'stopName',''),'Actividad'),'createdBy',v->'createdBy','scopeCarId',r.id));
    end if;
    links:=case when jsonb_typeof(v->'stopIds')='array' then v->'stopIds' when nullif(v->>'stopId','') is not null then jsonb_build_array(v->>'stopId') else '[]'::jsonb end;
    it:=it||jsonb_build_array(v||jsonb_build_object('id',prefix||oldid,'containerId',case when cid is not null then prefix||cid end,'stopIds',links,'scopeCarId',r.id));
   end loop;
  end loop;
  insert into triptrail_private.packing_catalog(group_id,items,containers) values(g,it,ct);
 else it:=doc.items;ct:=doc.containers;end if;
 select coalesce(jsonb_agg(z order by ord),'[]') into vg from jsonb_array_elements(ct) with ordinality q(z,ord) where z->>'scopeCarId' is null or z->>'scopeCarId'=t::text;
 select coalesce(jsonb_agg(z order by ord),'[]') into vi from jsonb_array_elements(it) with ordinality q(z,ord) where (z->>'scopeCarId' is null or z->>'scopeCarId'=t::text) and (z->>'containerId' is null or exists(select 1 from jsonb_array_elements(vg) k where k->>'id'=z->>'containerId'));
 if action='read' then return jsonb_build_object('packingItems',vi,'packingContainers',vg);end if;
 ident:=payload->>'id';cid:=nullif(payload->>'containerId','');sid:=payload->>'stopId';
 if payload ? 'scope' and coalesce(payload->>'scope','') not in ('shared','car') then raise exception 'Invalid scope';end if;
 scope:=case when payload->>'scope'='car' then t::text else null end;
 if cid is not null and not exists(select 1 from jsonb_array_elements(vg) k where k->>'id'=cid) then raise exception 'Container not accessible';end if;
 select z into grp from jsonb_array_elements(vg) z where z->>'id'=cid;
 cscope:=grp->>'scopeCarId';
 if action='container-create' then
  title:=trim(payload->>'name');
  if coalesce(length(title),0) not between 1 and 160 or coalesce(length(ident),0) not between 1 and 200 or exists(select 1 from jsonb_array_elements(ct) z where z->>'id'=ident) or jsonb_array_length(ct)>=500 then raise exception 'Invalid container';end if;
  ct:=ct||jsonb_build_array(jsonb_build_object('id',ident,'name',title,'scopeCarId',scope,'createdBy',a));
 elsif action in ('container-rename','container-remove') then
  select z into grp from jsonb_array_elements(vg) z where z->>'id'=ident;
  if grp is null or not admin and grp->>'createdBy' is distinct from a::text then raise exception 'Container access denied' using errcode='42501';end if;
  if not (payload ? 'scope') then scope:=grp->>'scopeCarId';end if;
  if action='container-rename' then
   title:=trim(payload->>'name');if coalesce(length(title),0) not between 1 and 160 then raise exception 'Invalid container name';end if;
   if scope is not null and exists(select 1 from jsonb_array_elements(it) z where z->>'containerId'=ident and z->>'scopeCarId' is not null and z->>'scopeCarId'<>scope) then raise exception 'Move objects exclusive to other cars before restricting this container';end if;
   if scope is distinct from grp->>'scopeCarId' and not admin and exists(select 1 from jsonb_array_elements(it) z where z->>'containerId'=ident and z->>'createdBy' is distinct from a::text) then raise exception 'Only admin may change scope of a container with other users items' using errcode='42501';end if;
   select coalesce(jsonb_agg(case when z->>'id'=ident then z||jsonb_build_object('name',title,'scopeCarId',scope) else z end order by ord),'[]') into ct from jsonb_array_elements(ct) with ordinality q(z,ord);
  else
   if not admin and exists(select 1 from jsonb_array_elements(it) z where z->>'containerId'=ident and z->>'createdBy' is distinct from a::text) then raise exception 'Container contains other users items' using errcode='42501';end if;
   select coalesce(jsonb_agg(case when z->>'containerId'=ident then z||jsonb_build_object('containerId',null,'scopeCarId',coalesce(z->>'scopeCarId',grp->>'scopeCarId')) else z end order by ord),'[]') into it from jsonb_array_elements(it) with ordinality q(z,ord);
   select coalesce(jsonb_agg(z order by ord),'[]') into ct from jsonb_array_elements(ct) with ordinality q(z,ord) where z->>'id'<>ident;
  end if;
 elsif action in ('item-edit','move-items','remove','check') then
  ids:=case when action='move-items' then payload->'ids' else jsonb_build_array(ident) end;
  if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids) not between 1 and 1000 or exists(select 1 from jsonb_array_elements(ids) z where jsonb_typeof(z)<>'string' or not exists(select 1 from jsonb_array_elements(vi) i where i->>'id'=(z#>>'{}'))) then raise exception 'Invalid or inaccessible items';end if;
  if action<>'check' and not admin and exists(select 1 from jsonb_array_elements(vi) z where ids ? (z->>'id') and z->>'createdBy' is distinct from a::text) then raise exception 'Only author or admin may edit item' using errcode='42501';end if;
  if action='item-edit' then title:=trim(payload->>'title');if coalesce(length(title),0) not between 1 and 160 then raise exception 'Invalid item name';end if;end if;
  if action='check' and jsonb_typeof(payload->'packed') is distinct from 'boolean' then raise exception 'Invalid packed status';end if;
  result:='[]';
  for v in select value from jsonb_array_elements(it) loop
   if ids ? (v->>'id') then
    if action='remove' then continue;
    elsif action='check' then v:=v||jsonb_build_object('packed',payload->'packed');
    else
     select z into x from jsonb_array_elements(ct) z where z->>'id'=v->>'containerId';
     old_scope:=case when cid is not distinct from v->>'containerId' then v->>'scopeCarId' else coalesce(v->>'scopeCarId',x->>'scopeCarId') end;
     item_scope:=case when action='item-edit' and payload ? 'scope' then scope else old_scope end;
     if cscope is not null and item_scope is not null and cscope<>item_scope then raise exception 'Incompatible container and item scope';end if;
     v:=v||jsonb_build_object('containerId',cid,'scopeCarId',item_scope);
     if action='item-edit' then v:=v||jsonb_build_object('title',title);end if;
    end if;
   end if;
   result:=result||jsonb_build_array(v);
  end loop;
  it:=result;
 elsif action in ('add-items','stop-items','proposal-items') then
  ids:=coalesce(payload->'items','[]');
  if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids)>50 or jsonb_array_length(it)+jsonb_array_length(ids)>5000 then raise exception 'Item limit exceeded';end if;
  if action in ('stop-items','proposal-items') then
   if action='stop-items' and not exists(select 1 from public.tt_trips tr cross join lateral jsonb_array_elements(coalesce(tr.data->'stops','[]')) z where tr.id=t and z->>'id'=sid) then raise exception 'Activity no longer exists';end if;
   x:=payload->'selectedIds';
   if jsonb_typeof(x) is distinct from 'array' or jsonb_array_length(x)>5000 or exists(select 1 from jsonb_array_elements(x) z where jsonb_typeof(z)<>'string' or not exists(select 1 from jsonb_array_elements(vi) i where i->>'id'=(z#>>'{}'))) then raise exception 'Invalid selection';end if;
   result:='[]';
   for v in select value from jsonb_array_elements(it) loop
    if exists(select 1 from jsonb_array_elements(vi) z where z->>'id'=v->>'id') then
     links:=coalesce(v->'stopIds','[]');
     if x ? (v->>'id') then if not (links ? sid) then links:=links||jsonb_build_array(sid);end if;else links:=links-sid;end if;
     v:=v||jsonb_build_object('stopIds',links);
    end if;
    result:=result||jsonb_build_array(v);
   end loop;
   it:=result;
  else sid:=null;end if;
  for v in select value from jsonb_array_elements(ids) loop
   title:=trim(v->>'title');ident:=v->>'id';
   if coalesce(length(title),0) not between 1 and 160 or coalesce(length(ident),0) not between 1 and 200 or exists(select 1 from jsonb_array_elements(it) z where z->>'id'=ident) then raise exception 'Invalid item';end if;
   it:=it||jsonb_build_array(jsonb_build_object('id',ident,'title',title,'packed',false,'containerId',cid,'scopeCarId',scope,'createdBy',a,'stopIds',case when sid is null then '[]'::jsonb else jsonb_build_array(sid) end));
  end loop;
 else raise exception 'Unsupported packing action';end if;
 update triptrail_private.packing_catalog set items=it,containers=ct where group_id=g;
 select coalesce(jsonb_agg(z order by ord),'[]') into vg from jsonb_array_elements(ct) with ordinality q(z,ord) where z->>'scopeCarId' is null or z->>'scopeCarId'=t::text;
 select coalesce(jsonb_agg(z order by ord),'[]') into vi from jsonb_array_elements(it) with ordinality q(z,ord) where (z->>'scopeCarId' is null or z->>'scopeCarId'=t::text) and (z->>'containerId' is null or exists(select 1 from jsonb_array_elements(vg) k where k->>'id'=z->>'containerId'));
 return jsonb_build_object('packingItems',vi,'packingContainers',vg);
end;
$$;
create or replace function public.tt_packing_group(t uuid,action text,payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select triptrail_private.packing_group_access(t,action,payload)$$;
revoke all on function triptrail_private.packing_group_access(uuid,text,jsonb),public.tt_packing_group(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function triptrail_private.packing_group_access(uuid,text,jsonb),public.tt_packing_group(uuid,text,jsonb) to authenticated;

-- Pure cleanup: unrelated and general (unlinked) items remain byte-for-byte unchanged.
-- No data is removed on a vote or on acceptance.
create or replace function triptrail_private.unlink_rejected_proposal(items jsonb, sid text)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(case when links ? sid then
   (case when v->>'stopId'=sid then v-'stopId'-'stopName' else v end)||jsonb_build_object('stopIds',links-sid)
   else v end order by ord),'[]'::jsonb)
 from jsonb_array_elements(items) with ordinality q(v,ord)
 cross join lateral (select case when jsonb_typeof(v->'stopIds')='array' then v->'stopIds'
   when nullif(v->>'stopId','') is not null then jsonb_build_array(v->>'stopId') else '[]'::jsonb end as links) l
 where not (links ? sid and jsonb_array_length(links-sid)=0);
$$;
revoke all on function triptrail_private.unlink_rejected_proposal(jsonb,text) from public,anon,authenticated;

create or replace function triptrail_private.cleanup_rejected_proposal_packing()
returns trigger language plpgsql security definer set search_path='' as $$
declare g uuid;
begin
 if old.status<>'pending' or new.status<>'rejected' then return new;end if;
 select coalesce((select group_id from public.tt_trip_cars where trip_id=old.trip_id),old.trip_id) into g;
 -- Same lock as catalog writes; rejection and cleanup commit together.
 perform pg_advisory_xact_lock(hashtext('triptrail-packing-catalog'),hashtext(g::text));
 update triptrail_private.packing_catalog
 set items=triptrail_private.unlink_rejected_proposal(items,old.id::text)
 where group_id=g;
 return new;
end;
$$;
revoke all on function triptrail_private.cleanup_rejected_proposal_packing() from public,anon,authenticated;
drop trigger if exists cleanup_rejected_proposal_packing on public.tt_suggestions;
create trigger cleanup_rejected_proposal_packing after update of status on public.tt_suggestions
for each row when (old.status='pending' and new.status='rejected')
execute function triptrail_private.cleanup_rejected_proposal_packing();

commit;
