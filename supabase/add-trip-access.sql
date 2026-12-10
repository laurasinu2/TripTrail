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
