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
