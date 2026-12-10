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
