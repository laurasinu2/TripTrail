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
