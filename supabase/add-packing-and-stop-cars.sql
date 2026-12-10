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
