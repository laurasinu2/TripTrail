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
