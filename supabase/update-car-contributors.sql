-- Existing multi-car installations: update admin participation without recreating tables.
begin;
create or replace function public.tt_save_trip_cars(t uuid, expected_revisions jsonb, cars jsonb, assignments jsonb, initial_data jsonb default null, initial_expenses jsonb default '[]') returns void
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
revoke all on function public.tt_save_trip_cars(uuid,jsonb,jsonb,jsonb,jsonb,jsonb) from public;
grant execute on function public.tt_save_trip_cars(uuid,jsonb,jsonb,jsonb,jsonb,jsonb) to authenticated;
commit;
