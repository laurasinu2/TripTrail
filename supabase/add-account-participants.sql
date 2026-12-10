-- Existing installations: run this file once in the Supabase SQL Editor.
-- It adds functions only; existing tables and trip data remain intact.
begin;
create or replace function triptrail_private.resolve_account(t uuid, identifier text) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare account_id uuid;
begin
 if auth.uid() is null or not triptrail_private.is_admin(t) then
  raise exception 'Only the trip admin can add an account';
 end if;
 if trim(identifier) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  select id into account_id from auth.users where id=trim(identifier)::uuid;
 else
  select id into account_id from auth.users where lower(email)=lower(trim(identifier));
 end if;
 if account_id is null then raise exception 'Account not found. Enter the email or ID of an existing account.'; end if;
 return account_id;
end;
$$;
revoke all on function triptrail_private.resolve_account(uuid,text) from public;
grant execute on function triptrail_private.resolve_account(uuid,text) to authenticated;
create or replace function public.tt_save_trip_accounts(
 t uuid, expected_revision integer, trip_data jsonb, expenses jsonb,
 removed_ids text[], account_people jsonb
) returns void language plpgsql security invoker set search_path='' as $$
declare previous_data jsonb; person jsonb; account_id uuid; linked_ids uuid[]='{}';
begin
 if expected_revision is null then
  perform public.tt_create_trip(t,trip_data,expenses);
  previous_data='{"people":[]}';
 else
  select data into previous_data from public.tt_trips where id=t for update;
 end if;
 if not triptrail_private.is_admin(t) then raise exception 'Only the trip admin can add an account'; end if;
 for person in select value from jsonb_array_elements(account_people) loop
  if not exists(select 1 from jsonb_array_elements(trip_data->'people') p where p->>'id'=person->>'person_id') then
   raise exception 'Participant not found';
  end if;
  account_id=triptrail_private.resolve_account(t,person->>'account');
  if account_id=auth.uid() then raise exception 'Your account is already the trip admin'; end if;
  if account_id=any(linked_ids) then raise exception 'An account can only appear once in the people list'; end if;
  linked_ids=array_append(linked_ids,account_id);
  trip_data=jsonb_set(trip_data,'{people}',(
   select jsonb_agg(case when p->>'id'=person->>'person_id' then p||jsonb_build_object('accountId',account_id) else p end)
   from jsonb_array_elements(trip_data->'people') p
  ));
  insert into public.tt_members(trip_id,user_id) values(t,account_id) on conflict do nothing;
 end loop;
 -- Removing a linked participant also revokes their trip access, not their expense history.
 delete from public.tt_members where trip_id=t
 and user_id in (select (p->>'accountId')::uuid from jsonb_array_elements(previous_data->'people') p where p ? 'accountId')
 and user_id not in (select (p->>'accountId')::uuid from jsonb_array_elements(trip_data->'people') p where p ? 'accountId');
 if expected_revision is null then
  update public.tt_trips set data=trip_data where id=t;
 else
  perform public.tt_save_trip(t,expected_revision,trip_data,expenses,removed_ids);
 end if;
end;
$$;
revoke all on function public.tt_save_trip_accounts(uuid,integer,jsonb,jsonb,text[],jsonb) from public;
grant execute on function public.tt_save_trip_accounts(uuid,integer,jsonb,jsonb,text[],jsonb) to authenticated;
commit;
