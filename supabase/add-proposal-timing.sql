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
