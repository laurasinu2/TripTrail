-- Run once after the multi-car updates. Receipts stay in a private Storage bucket.
begin;
create function triptrail_private.bill_group(t uuid) returns uuid language sql stable security definer set search_path='' as $$
 select case when auth.uid() is not null and triptrail_private.is_member(t) then coalesce((select group_id from public.tt_trip_cars where trip_id=t),t) else null end;
$$;
create function triptrail_private.in_bill_group(g uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (triptrail_private.is_member(g) or exists(select 1 from public.tt_members m join public.tt_trip_cars c on c.trip_id=m.trip_id where c.group_id=g and m.user_id=auth.uid()));
$$;
revoke all on function triptrail_private.bill_group(uuid),triptrail_private.in_bill_group(uuid) from public;
grant execute on function triptrail_private.bill_group(uuid),triptrail_private.in_bill_group(uuid) to authenticated;
create table public.tt_shared_expenses (
 id uuid primary key,
 group_id uuid not null references public.tt_trips(id) on delete cascade,
 origin_trip_id uuid not null references public.tt_trips(id) on delete cascade,
 admin_id uuid not null references auth.users(id),
 created_by uuid not null default auth.uid() references auth.users(id),
 version integer not null,
 payload jsonb not null,
 created_at timestamptz not null default now()
);
create index tt_shared_expenses_group_idx on public.tt_shared_expenses(group_id);
create index tt_shared_expenses_origin_idx on public.tt_shared_expenses(origin_trip_id);
create index tt_shared_expenses_admin_idx on public.tt_shared_expenses(admin_id);
create index tt_shared_expenses_author_idx on public.tt_shared_expenses(created_by);
create index tt_expenses_shared_idx on public.tt_expenses((payload->>'globalExpenseId'));
alter table public.tt_shared_expenses enable row level security;
revoke all on public.tt_shared_expenses from anon,authenticated;
grant select,delete on public.tt_shared_expenses to authenticated;
create policy shared_bills_read on public.tt_shared_expenses for select to authenticated using(triptrail_private.in_bill_group(group_id));
create policy shared_bills_delete on public.tt_shared_expenses for delete to authenticated using(admin_id=(select auth.uid()));
create function triptrail_private.expense_people(t uuid, whole_trip boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare g uuid; result jsonb;
begin
 g=triptrail_private.bill_group(t);
 if g is null then raise exception 'Trip access denied'; end if;
 select coalesce(jsonb_agg(person order by person->>'name'),'[]') into result from (
  select distinct on (p->>'id') jsonb_build_object('id',p->>'id','name',p->>'name','weight',coalesce(p->'share','0'),'carId',tr.id) person
  from public.tt_trips tr cross join lateral jsonb_array_elements(coalesce(tr.data->'people','[]')) p
  where (tr.id=t or whole_trip and (tr.id=g or exists(select 1 from public.tt_trip_cars c where c.trip_id=tr.id and c.group_id=g)))
  and coalesce((p->>'inactive')::boolean,false)=false order by p->>'id',tr.id
 ) roster;
 return result;
end;
$$;
create function public.tt_expense_people(t uuid, whole_trip boolean) returns jsonb language sql stable security invoker set search_path='' as $$ select triptrail_private.expense_people(t,whole_trip); $$;
revoke all on function triptrail_private.expense_people(uuid,boolean),public.tt_expense_people(uuid,boolean) from public;
grant execute on function triptrail_private.expense_people(uuid,boolean),public.tt_expense_people(uuid,boolean) to authenticated;
-- Allocate integer cents using largest remainders. No client-supplied percentages are used.
create function triptrail_private.allocate_bill(people jsonb, included text[], cents bigint) returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare total numeric; result jsonb;
begin
 if cents<=0 or coalesce(cardinality(included),0)=0 or cardinality(included)<>(select count(distinct x) from unnest(included) x) then raise exception 'Choose at least one distinct participant'; end if;
 if exists(select 1 from unnest(included) i where not exists(select 1 from jsonb_array_elements(people) p where p->>'id'=i)) then raise exception 'A participant is no longer available. Refresh the bill.'; end if;
 if exists(select 1 from jsonb_array_elements(people) p where p->>'id'=any(included) and (p->>'weight')::numeric<0) then raise exception 'Invalid admin split weights'; end if;
 select sum((p->>'weight')::numeric) into total from jsonb_array_elements(people) p where p->>'id'=any(included);
 if coalesce(total,0)<=0 then raise exception 'The admin must configure a positive split for the included people'; end if;
 with weighted as (
  select p, cents*(p->>'weight')::numeric/total exact from jsonb_array_elements(people) p where p->>'id'=any(included)
 ), ranked as (
  select p,floor(exact)::bigint base,row_number() over(order by exact-floor(exact) desc,(p->>'id') collate "C") rank,sum(floor(exact)) over() assigned from weighted
 ) select jsonb_agg(p||jsonb_build_object('cents',base+case when rank<=cents-assigned then 1 else 0 end) order by p->>'id') into result from ranked;
 return result;
end;
$$;
revoke all on function triptrail_private.allocate_bill(jsonb,text[],bigint) from public;
create function triptrail_private.cleanup_shared_bill() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.uid()<>old.admin_id then raise exception 'Only the admin can delete shared bills'; end if;
 delete from public.tt_expenses where payload->>'globalExpenseId'=old.id::text;
 return old;
end;
$$;
revoke all on function triptrail_private.cleanup_shared_bill() from public;
create trigger tt_shared_bill_cleanup after delete on public.tt_shared_expenses for each row execute function triptrail_private.cleanup_shared_bill();
create function triptrail_private.receipt_used(path text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (exists(select 1 from public.tt_expenses where payload->>'receiptPath'=path) or exists(select 1 from public.tt_shared_expenses where payload->>'receiptPath'=path));
$$;
create function triptrail_private.can_read_receipt(path text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (
 exists(select 1 from public.tt_expenses e where e.payload->>'receiptPath'=path and triptrail_private.is_member(e.trip_id))
 or exists(select 1 from public.tt_shared_expenses e where e.payload->>'receiptPath'=path and triptrail_private.in_bill_group(e.group_id))
 );
$$;
revoke all on function triptrail_private.receipt_used(text),triptrail_private.can_read_receipt(text) from public;
grant execute on function triptrail_private.receipt_used(text),triptrail_private.can_read_receipt(text) to authenticated;
create function triptrail_private.save_bill(t uuid, expense_id text, bill_id uuid, expected_version integer, details jsonb, included_people text[], whole_trip boolean) returns void
language plpgsql security definer set search_path='' as $$
declare g uuid; owner_id uuid; author uuid; old_global public.tt_shared_expenses; old_local public.tt_expenses;
 old_payload jsonb; old_scope boolean=false; old_version integer=0; origin uuid; people jsonb; selected jsonb; prior jsonb;
 cents bigint; amount numeric; payload jsonb; ledger jsonb; allocations jsonb='[]'; car record; shares jsonb; payer jsonb; path text;
begin
 g=triptrail_private.bill_group(t);
 if g is null then raise exception 'Trip access denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g::text,0));
 select admin_id into owner_id from public.tt_trips where id=g;
 select * into old_global from public.tt_shared_expenses where id=bill_id for update;
 if found then
  if old_global.group_id<>g or auth.uid()<>old_global.admin_id then raise exception 'Only the trip admin can edit this bill'; end if;
  old_payload=old_global.payload;old_version=old_global.version;old_scope=true;author=old_global.created_by;origin=old_global.origin_trip_id;
 else
  select * into old_local from public.tt_expenses where trip_id=t and id=expense_id for update;
  if found then
   if not triptrail_private.is_admin(t) or old_local.payload ? 'globalExpenseId' then raise exception 'Only the admin can edit an existing bill'; end if;
   old_payload=old_local.payload;old_version=coalesce((old_payload->>'version')::integer,0);author=old_local.created_by;
  else author=auth.uid(); end if;
  origin=t;
 end if;
 if expected_version is distinct from old_version then raise exception 'This bill changed. Refresh before saving.'; end if;
 if jsonb_typeof(details->'amount') is distinct from 'number' then raise exception 'Invalid amount'; end if;
 amount=(details->>'amount')::numeric;
 if amount<=0 or amount>9999999999.99 or amount*100<>trunc(amount*100) then raise exception 'Use a positive amount with at most two decimal places'; end if;
 cents=(amount*100)::bigint;
 if length(trim(coalesce(details->>'title','')))=0 or length(details->>'title')>200 or length(coalesce(details->>'notes',''))>4000 then raise exception 'Check the title and notes'; end if;
 if coalesce(details->>'date','')!~ '^\d{4}-\d{2}-\d{2}$' or to_char((details->>'date')::date,'YYYY-MM-DD')<>details->>'date' then raise exception 'Choose a valid bill date'; end if;
 people=triptrail_private.expense_people(t,whole_trip);
 -- Preserve the saved split and car allocation for an unchanged participant selection.
 if old_payload is not null and old_scope=whole_trip then
  prior=coalesce(old_payload->'participants',old_payload->'splitWeights');
  if prior is null and not old_scope then
   select coalesce(jsonb_agg(jsonb_build_object('id',sh->>'personId','name',p->>'name','weight',sh->'percent','carId',t)),'[]') into prior
   from jsonb_array_elements(coalesce(old_payload->'shares','[]')) sh
   join public.tt_trips tr on tr.id=t cross join lateral jsonb_array_elements(tr.data->'people') p where p->>'id'=sh->>'personId';
  end if;
  if prior is not null and (select array_agg(p->>'id' order by p->>'id') from jsonb_array_elements(prior) p)=(select array_agg(i order by i) from unnest(included_people) i) then
   people=prior;
  end if;
 end if;
 selected=triptrail_private.allocate_bill(people,included_people,cents);
 select p into payer from jsonb_array_elements(triptrail_private.expense_people(t,whole_trip)) p where p->>'id'=details->>'paidBy';
 if payer is null and old_payload is not null and old_payload->>'paidBy'=details->>'paidBy' then payer=jsonb_build_object('id',details->>'paidBy','name',coalesce(old_payload->>'payerName',(select p->>'name' from public.tt_trips tr cross join lateral jsonb_array_elements(tr.data->'people') p where tr.id=t and p->>'id'=details->>'paidBy'),'Pagador anterior'),'carId',coalesce(old_payload->>'payerCarId',t::text)); end if;
 if payer is null then raise exception 'Choose an available payer'; end if;
 path=nullif(details->>'receiptPath','');
 if path is not null and path is distinct from old_payload->>'receiptPath' then
  if split_part(path,'/',1)<>t::text or not exists(select 1 from storage.objects o where o.bucket_id='trip-receipts' and o.name=path and o.owner_id=auth.uid()::text) then raise exception 'Upload the receipt to this car first'; end if;
 end if;
 payload=jsonb_build_object('title',trim(details->>'title'),'amount',amount,'category',coalesce(nullif(details->>'category',''),'Otro'),'date',details->>'date','paidBy',details->>'paidBy','payerName',payer->>'name','payerCarId',payer->>'carId','notes',coalesce(details->>'notes',''),'receiptPath',path,'version',old_version+1,'wholeTrip',whole_trip);
 if old_scope then delete from public.tt_shared_expenses where id=bill_id;
 elsif old_local.id is not null then delete from public.tt_expenses where trip_id=t and id=expense_id; end if;
 if whole_trip then
  payload=payload||jsonb_build_object('participants',selected);
  for car in select p->>'carId' id,sum((p->>'cents')::bigint)::bigint cost from jsonb_array_elements(selected) p group by p->>'carId' loop
   if car.cost>0 then
    select jsonb_agg(jsonb_build_object('personId',p->>'id','percent',(p->>'cents')::numeric*100/car.cost,'amountCents',(p->>'cents')::bigint)) into shares from jsonb_array_elements(selected) p where p->>'carId'=car.id;
    ledger=payload-'participants'||jsonb_build_object('id','shared:'||bill_id::text,'amount',car.cost::numeric/100,'globalTotal',amount,'globalExpenseId',bill_id,'shares',shares);
    allocations=allocations||jsonb_build_array(jsonb_build_object('tripId',car.id,'payload',ledger));
   end if;
  end loop;
  insert into public.tt_shared_expenses(id,group_id,origin_trip_id,admin_id,created_by,version,payload) values(bill_id,g,origin,owner_id,author,old_version+1,payload||jsonb_build_object('allocations',allocations));
  insert into public.tt_expenses(trip_id,id,created_by,payload) select (a->>'tripId')::uuid,'shared:'||bill_id::text,author,a->'payload' from jsonb_array_elements(allocations) a;
 else
  select jsonb_agg(jsonb_build_object('personId',p->>'id','percent',(p->>'cents')::numeric*100/cents,'amountCents',(p->>'cents')::bigint)) into shares from jsonb_array_elements(selected) p;
  payload=payload||jsonb_build_object('id',expense_id,'shares',shares,'splitWeights',selected);
  insert into public.tt_expenses(trip_id,id,created_by,payload) values(t,expense_id,author,payload);
 end if;
end;
$$;
create function public.tt_save_bill(t uuid, expense_id text, bill_id uuid, expected_version integer, details jsonb, included_people text[], whole_trip boolean) returns void
language sql security invoker set search_path='' as $$ select triptrail_private.save_bill(t,expense_id,bill_id,expected_version,details,included_people,whole_trip); $$;
revoke all on function triptrail_private.save_bill(uuid,text,uuid,integer,jsonb,text[],boolean),public.tt_save_bill(uuid,text,uuid,integer,jsonb,text[],boolean) from public;
grant execute on function triptrail_private.save_bill(uuid,text,uuid,integer,jsonb,text[],boolean),public.tt_save_bill(uuid,text,uuid,integer,jsonb,text[],boolean) to authenticated;
-- Shared ledger copies cannot be independently edited/deleted through the old API.
create function triptrail_private.protect_bill_ledger() returns trigger language plpgsql security definer set search_path='' as $$
declare expected jsonb; header public.tt_shared_expenses; people jsonb; included text[]; allocated jsonb; shares jsonb; cost bigint; path text;
begin
 if tg_op='DELETE' then
  if old.payload ? 'globalExpenseId' and exists(select 1 from public.tt_shared_expenses where id=(old.payload->>'globalExpenseId')::uuid) then raise exception 'Delete the shared bill instead of one car allocation'; end if;
  return old;
 end if;
 if new.payload ? 'globalExpenseId' then
  select * into header from public.tt_shared_expenses where id=(new.payload->>'globalExpenseId')::uuid;
  select a->'payload' into expected from jsonb_array_elements(header.payload->'allocations') a where a->>'tripId'=new.trip_id::text;
  if expected is null or expected<>new.payload or new.id<>'shared:'||header.id::text or new.created_by<>header.created_by then raise exception 'Shared bill allocations are server-managed'; end if;
 else
  path=nullif(new.payload->>'receiptPath','');
  if path is not null and (split_part(path,'/',1)<>new.trip_id::text or not exists(select 1 from storage.objects o where o.bucket_id='trip-receipts' and o.name=path)) then raise exception 'Invalid receipt path'; end if;
  if tg_op='INSERT' and not triptrail_private.is_admin(new.trip_id) then
   if not triptrail_private.is_member(new.trip_id) then raise exception 'Trip access denied'; end if;
   people=triptrail_private.expense_people(new.trip_id,false);
   if not exists(select 1 from jsonb_array_elements(people) p where p->>'id'=new.payload->>'paidBy') then raise exception 'Choose an available payer'; end if;
   select coalesce(array_agg(sh->>'personId'),(select array_agg(p->>'id') from jsonb_array_elements(people) p)) into included from jsonb_array_elements(coalesce(new.payload->'shares','[]')) sh;
   cost=((new.payload->>'amount')::numeric*100)::bigint;
   if (new.payload->>'amount')::numeric*100<>cost then raise exception 'Use at most two decimal places'; end if;
   allocated=triptrail_private.allocate_bill(people,included,cost);
   select jsonb_agg(jsonb_build_object('personId',p->>'id','percent',(p->>'cents')::numeric*100/cost,'amountCents',(p->>'cents')::bigint)) into shares from jsonb_array_elements(allocated) p;
   if path is not null and not exists(select 1 from storage.objects o where o.bucket_id='trip-receipts' and o.name=path and o.owner_id=auth.uid()::text) then raise exception 'Receipt ownership mismatch'; end if;
   new.payload=new.payload||jsonb_build_object('shares',shares,'splitWeights',allocated,'wholeTrip',false,'payerName',(select p->>'name' from jsonb_array_elements(people) p where p->>'id'=new.payload->>'paidBy'),'payerCarId',new.trip_id);
  end if;
 end if;
 return new;
end;
$$;
revoke all on function triptrail_private.protect_bill_ledger() from public;
create trigger tt_bill_ledger_guard before insert or update or delete on public.tt_expenses for each row execute function triptrail_private.protect_bill_ledger();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('trip-receipts','trip-receipts',false,10485760,array['image/jpeg','image/png','image/webp']) on conflict(id) do update set public=false,file_size_limit=10485760,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
create policy tt_receipts_read on storage.objects for select to authenticated using(bucket_id='trip-receipts' and (triptrail_private.can_read_receipt(name) or owner_id=(select auth.uid()::text) and not triptrail_private.receipt_used(name)));
create policy tt_receipts_add on storage.objects for insert to authenticated with check(bucket_id='trip-receipts' and owner_id=(select auth.uid()::text) and split_part(name,'/',1) ~* '^[0-9a-f-]{36}$' and triptrail_private.is_member(split_part(name,'/',1)::uuid));
create policy tt_receipts_remove on storage.objects for delete to authenticated using(bucket_id='trip-receipts' and owner_id=(select auth.uid()::text) and not triptrail_private.receipt_used(name));
commit;
