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
