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
