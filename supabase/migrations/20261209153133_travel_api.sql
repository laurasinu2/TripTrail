begin;
-- Apply after the existing TripTrail schema. No provider keys are stored in SQL.
create schema if not exists travel_private;
revoke all on schema travel_private from public, anon, authenticated;
create table travel_private.settings(id boolean primary key default true check(id), value jsonb not null);
insert into travel_private.settings values(true,'{
 "HERE_TOLL_MONTHLY_REQUEST_LIMIT":2499,"HERE_TOLL_MONTHLY_TRANSACTION_LIMIT":2499,
 "HERE_ROUTE_IMPORT_MONTHLY_LIMIT":2499,"HERE_TOLL_CACHE_MAX_DAYS":30,"HERE_PAID_USAGE_ENABLED":false,
 "quota_project_ref":"bimewwdykigfuxrnimam","here_enabled":true,"subscription_plan":"Base Plan","billing_timezone":"UTC","billing_cycle":"calendar_month_utc",
 "allowances_verified":false,"verified_until":null,"usage_reconciled_at":null,
 "free_toll_requests":0,"free_toll_transactions":0,"free_import_transactions":0,"free_handle_transactions":0,"free_combined_transactions":0,
 "import_transaction_cost":0,"toll_transaction_cost":0,"handle_transaction_cost":0,"daily_request_limit":0,"per_minute_limit":0,
 "persistent_cache_enabled":false,"cross_user_reuse_enabled":false,"osm_association_enabled":false,"dedup_enabled":false,
 "license_verified":false,"shared_reuse_permission_verified":false,"osm_association_permission_verified":false,"dedup_permission_verified":false,"quota_owner_exclusive":false,"backup_retention_compliant":false,"cache_max_seconds":2592000,
 "ors_daily_limit":1800,"ors_minute_limit":30,"ors_optimization_daily_limit":400,"ors_optimization_minute_limit":30
}'::jsonb);
create table travel_private.admins(user_id uuid primary key references auth.users(id) on delete cascade);
create table public.api_usage_monthly(
 id uuid primary key default gen_random_uuid(), provider text not null, service text not null,
 year integer not null, month integer not null check(month between 1 and 12), request_count integer not null default 0 check(request_count>=0),
 transaction_count integer not null default 0 check(transaction_count>=0),successful_requests integer not null default 0,failed_requests integer not null default 0,
 monthly_limit integer not null check(monthly_limit between 0 and 2499), transaction_limit integer not null default 0,
 billing_period_start timestamptz not null,billing_period_end timestamptz not null,last_request_at timestamptz,is_blocked boolean not null default false,
 cache_hits bigint not null default 0,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(provider,service,billing_period_start)
);
create table travel_private.windows(service text not null,period_start timestamptz not null,request_count integer not null default 0,primary key(service,period_start));
create table travel_private.requests(id uuid primary key default gen_random_uuid(),charges jsonb not null,status text not null default 'reserved',created_at timestamptz not null default now(),finished_at timestamptz,period_start timestamptz not null);
-- Independent OSM geography survives pricing deletion. Composite OSM identity is mandatory.
create table public.osm_toll_entities(
 id uuid primary key default gen_random_uuid(),osm_type text not null check(osm_type in ('node','way','relation')),osm_id bigint not null check(osm_id>0),
 name text,country_code text,road_reference text,latitude double precision check(latitude between -90 and 90),longitude double precision check(longitude between -180 and 180),tags jsonb not null default '{}',updated_at timestamptz not null default now(),unique(osm_type,osm_id)
);
create table travel_private.user_cache_scopes(user_id uuid primary key references auth.users(id) on delete cascade,scope_key uuid not null unique default gen_random_uuid());
create table travel_private.quotes(scope_key text not null,quote_key text not null,complete boolean not null,expires_at timestamptz not null,primary key(scope_key,quote_key));
create table public.toll_prices(
 id uuid primary key default gen_random_uuid(),scope_key text not null,quote_key text not null,tariff_key text not null,
 osm_id bigint,osm_type text check(osm_type in ('node','way','relation')),entry_osm_id bigint,entry_osm_type text,exit_osm_id bigint,exit_osm_type text,
 toll_name text not null,toll_type text,country_code text,road_reference text,latitude double precision,longitude double precision,
 travel_direction text,vehicle_type text not null,vehicle_class text not null,payment_method text not null,price numeric check(price>=0),currency text,
 tariff_conditions jsonb not null default '{}',tariff_valid_from timestamptz,tariff_valid_until timestamptz,source text not null default 'HERE',
 last_fetched_at timestamptz not null,expires_at timestamptz not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check((osm_type is null)=(osm_id is null)),check(expires_at<=last_fetched_at+interval '2592000 seconds'),
 unique(scope_key,quote_key,tariff_key),foreign key(scope_key,quote_key) references travel_private.quotes on delete cascade
);
create index toll_prices_expiry on public.toll_prices(expires_at);
create index toll_prices_identity on public.toll_prices(osm_type,osm_id,vehicle_type,vehicle_class,payment_method,travel_direction);
create index toll_prices_journey on public.toll_prices(scope_key,quote_key,expires_at);
create table travel_private.jobs(scope_key text not null,quote_key text not null,token uuid not null,expires_at timestamptz not null,primary key(scope_key,quote_key));
create table travel_private.geocodes(cache_key text primary key,payload jsonb not null,expires_at timestamptz not null);
create table travel_private.routes(token uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,payload jsonb not null,expires_at timestamptz not null default now()+interval '1 day');
create index travel_quotes_expiry on travel_private.quotes(expires_at);
create index travel_routes_expiry on travel_private.routes(expires_at);
create index travel_geocodes_expiry on travel_private.geocodes(expires_at);
create index travel_jobs_expiry on travel_private.jobs(expires_at);
create index travel_windows_expiry on travel_private.windows(period_start);
create index travel_requests_status_age on travel_private.requests(status,created_at);
alter table public.toll_prices enable row level security;
alter table public.api_usage_monthly enable row level security;
alter table public.osm_toll_entities enable row level security;
revoke all on public.toll_prices,public.api_usage_monthly,public.osm_toll_entities from public,anon,authenticated,service_role;
-- No direct pricing/counter grants, including service_role: all mutations pass through these routines.
create function public.tt_travel_config() returns jsonb language sql security definer set search_path='' as $$select value from travel_private.settings where id$$;
create function public.tt_travel_admin(p_user uuid) returns boolean language sql security definer set search_path='' as $$select exists(select from travel_private.admins where user_id=p_user)$$;
create function travel_private.period_start() returns timestamptz language sql stable set search_path='' as $$select date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'$$;
create function public.tt_init_travel_month() returns void language plpgsql security definer set search_path='' as $$
declare c jsonb; s timestamptz:=travel_private.period_start(); k text; lim integer; tx integer;
begin
 select value into c from travel_private.settings where id;
 foreach k in array array['toll_cost','route_import','route_handle','subscription_total'] loop
  lim:=least(2499,case when k='toll_cost' then coalesce((c->>'HERE_TOLL_MONTHLY_REQUEST_LIMIT')::integer,2499) else 2499 end);
  tx:=case k when 'toll_cost' then least(2499,(c->>'HERE_TOLL_MONTHLY_TRANSACTION_LIMIT')::integer,(c->>'free_toll_transactions')::integer)
   when 'route_import' then least(2499,(c->>'HERE_ROUTE_IMPORT_MONTHLY_LIMIT')::integer,(c->>'free_import_transactions')::integer)
   when 'route_handle' then (c->>'free_handle_transactions')::integer else (c->>'free_combined_transactions')::integer end;
  if k='toll_cost' then lim:=least(lim,(c->>'free_toll_requests')::integer);end if;
  insert into public.api_usage_monthly(provider,service,year,month,monthly_limit,transaction_limit,billing_period_start,billing_period_end)
  values('HERE',k,extract(year from s at time zone 'UTC'),extract(month from s at time zone 'UTC'),greatest(0,lim),greatest(0,tx),s,((s at time zone 'UTC')+interval '1 month') at time zone 'UTC')
  on conflict(provider,service,billing_period_start) do update set monthly_limit=excluded.monthly_limit,transaction_limit=excluded.transaction_limit;
 end loop;
end$$;
create function public.tt_reserve_here(p_kind text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb; s timestamptz:=travel_private.period_start(); charges jsonb; item record; r public.api_usage_monthly; reservation uuid; combined integer; ct integer; ci integer; ch integer;
begin
 if p_kind is null or p_kind not in ('route_import','toll_cost') then raise exception 'Unsupported HERE operation';end if;
 perform pg_advisory_xact_lock(752914,1);
 select value into c from travel_private.settings where id;
 if not coalesce((c->>'here_enabled')::boolean,false) or coalesce((c->>'HERE_PAID_USAGE_ENABLED')::boolean,true) or not coalesce((c->>'allowances_verified')::boolean,false)
  or not coalesce((c->>'quota_owner_exclusive')::boolean,false) or c->>'subscription_plan'<>'Base Plan' or c->>'billing_timezone'<>'UTC' or c->>'billing_cycle'<>'calendar_month_utc'
  or coalesce((c->>'verified_until')::timestamptz,now())<=now() or coalesce((c->>'usage_reconciled_at')::timestamptz,now()-interval '2 days')<now()-interval '1 day'
 then return jsonb_build_object('status','disabled');end if;
 if clock_timestamp()>=(((s at time zone 'UTC')+interval '1 month') at time zone 'UTC')-interval '30 seconds' then return jsonb_build_object('status','billing_boundary');end if;
 perform public.tt_init_travel_month();
 ct:=(c->>'toll_transaction_cost')::integer;ci:=(c->>'import_transaction_cost')::integer;ch:=(c->>'handle_transaction_cost')::integer;
 if ct<1 or ci<1 or ch<0 or (c->>'daily_request_limit')::integer<1 or (c->>'per_minute_limit')::integer<1 then return jsonb_build_object('status','unverified');end if;
 combined:=case when p_kind='route_import' then ci else ct+ch end;
 charges:=case when p_kind='route_import' then jsonb_build_object('route_import',ci,'subscription_total',combined) else jsonb_build_object('toll_cost',ct,'route_handle',ch,'subscription_total',combined) end;
 -- Before import, verify capacity for the entire two-call workflow. Each call is still reserved separately.
 for item in select key,value::integer cost from jsonb_each_text(case when p_kind='route_import' then jsonb_build_object('route_import',ci,'toll_cost',ct,'route_handle',ch,'subscription_total',ci+ct+ch) else charges end) loop
  select * into r from public.api_usage_monthly where provider='HERE' and service=item.key and billing_period_start=s for update;
  if r.transaction_count+item.cost>r.transaction_limit or (item.key<>'subscription_total' and r.request_count+1>r.monthly_limit) then
   update public.api_usage_monthly set is_blocked=true,updated_at=now() where id=r.id;
   return jsonb_build_object('status','quota_exhausted','service',item.key);
  end if;
 end loop;
 if not public.tt_travel_rate('HERE',least((c->>'daily_request_limit')::integer,4998),(c->>'per_minute_limit')::integer) then return jsonb_build_object('status','rate_limited');end if;
 insert into travel_private.requests(charges,period_start) values(charges,s) returning id into reservation;
 for item in select key,value::integer cost from jsonb_each_text(charges) loop
  update public.api_usage_monthly set request_count=request_count+1,transaction_count=transaction_count+item.cost,last_request_at=now(),updated_at=now(),is_blocked=((item.key<>'subscription_total' and request_count+1>=monthly_limit) or (transaction_limit>0 and transaction_count+item.cost>=transaction_limit)) where provider='HERE' and service=item.key and billing_period_start=s;
 end loop;
 return jsonb_build_object('status','authorized','reservation',reservation,'send_before',least(clock_timestamp()+interval '5 seconds',(((s at time zone 'UTC')+interval '1 month') at time zone 'UTC')-interval '30 seconds'));
end$$;
create function public.tt_travel_rate(p_service text,p_daily integer,p_minute integer) returns boolean language plpgsql security definer set search_path='' as $$
declare d timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';m timestamptz:=date_trunc('minute',now());n integer;
begin
 if p_daily<1 or p_minute<1 then return false;end if;
 perform pg_advisory_xact_lock(hashtext('travel-rate'),hashtext(p_service));
 insert into travel_private.windows values(p_service||':day',d,0),(p_service||':minute',m,0) on conflict do nothing;
 select request_count into n from travel_private.windows where service=p_service||':day' and period_start=d;
 if n>=p_daily then return false;end if;
 select request_count into n from travel_private.windows where service=p_service||':minute' and period_start=m;
 if n>=p_minute then return false;end if;
 if p_service='Nominatim' and exists(select from travel_private.windows where service='Nominatim:last' and period_start>clock_timestamp()-interval '1100 milliseconds') then return false;end if;
 if p_service='Nominatim' then insert into travel_private.windows values('Nominatim:last',clock_timestamp(),1);end if;
 update travel_private.windows set request_count=request_count+1 where (service=p_service||':day' and period_start=d) or (service=p_service||':minute' and period_start=m);
 return true;
end$$;
create function public.tt_finish_here(p_reservation uuid,p_success boolean) returns void language plpgsql security definer set search_path='' as $$
declare r travel_private.requests;item record;
begin
 update travel_private.requests set status=case when p_success then 'success' else 'failed' end,finished_at=now() where id=p_reservation and status='reserved' returning * into r;
 if not found then return;end if;
 for item in select key from jsonb_each(r.charges) loop
  update public.api_usage_monthly set successful_requests=successful_requests+case when p_success then 1 else 0 end,failed_requests=failed_requests+case when p_success then 0 else 1 end,updated_at=now() where provider='HERE' and service=item.key and billing_period_start=r.period_start;
 end loop;
end$$;
create function public.tt_reconcile_here(p_start timestamptz,p_service text,p_requests integer,p_transactions integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(752914,1);
 update public.api_usage_monthly set request_count=greatest(request_count,p_requests),transaction_count=greatest(transaction_count,p_transactions),updated_at=now() where provider='HERE' and service=p_service and billing_period_start=p_start;
 if not found then raise exception 'Unknown usage period';end if;
end$$;
create function travel_private.scope(p_user uuid,c jsonb) returns text language plpgsql set search_path='' as $$
declare result uuid;begin
 if coalesce((c->>'cross_user_reuse_enabled')::boolean,false) and coalesce((c->>'shared_reuse_permission_verified')::boolean,false) then return 'shared';end if;
 if p_user is null then raise exception 'Cache owner required';end if;
 insert into travel_private.user_cache_scopes(user_id) values(p_user) on conflict do nothing;
 select scope_key into result from travel_private.user_cache_scopes where user_id=p_user;
 return result::text;
end$$;
create function public.tt_toll_cache(p_user uuid,p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;q travel_private.quotes;data jsonb;
begin
 select value into c from travel_private.settings where id;
 if not coalesce((c->>'persistent_cache_enabled')::boolean,false) or not coalesce((c->>'license_verified')::boolean,false) or not coalesce((c->>'backup_retention_compliant')::boolean,false) then return null;end if;
 select * into q from travel_private.quotes where scope_key=travel_private.scope(p_user,c) and quote_key=p_key and expires_at>now() and not exists(select from public.toll_prices t where t.scope_key=travel_private.quotes.scope_key and t.quote_key=travel_private.quotes.quote_key and (t.last_fetched_at+make_interval(secs=>least(2592000,(c->>'cache_max_seconds')::integer))<=now() or t.last_fetched_at+make_interval(secs=>86400*least(30,(c->>'HERE_TOLL_CACHE_MAX_DAYS')::integer))<=now())) for share;
 if not found then return null;end if;
 select jsonb_agg(to_jsonb(t)-'scope_key'-'quote_key'-'created_at'-'updated_at') into data from public.toll_prices t where scope_key=q.scope_key and quote_key=q.quote_key and expires_at>now();
 if data is null then return null;end if;
 perform public.tt_init_travel_month();
 update public.api_usage_monthly set cache_hits=cache_hits+1 where provider='HERE' and service='toll_cost' and billing_period_start=travel_private.period_start();
 return jsonb_build_object('records',coalesce(data,'[]'), 'complete',q.complete,'expires_at',q.expires_at,'cached',true);
end$$;
create function public.tt_store_tolls(p_user uuid,p_key text,p_records jsonb,p_expires timestamptz,p_complete boolean) returns boolean language plpgsql security definer set search_path='' as $$
declare c jsonb;s text;exp timestamptz;item jsonb;fetched timestamptz:=now();
begin
 select value into c from travel_private.settings where id;
 if jsonb_array_length(p_records)=0 or not exists(select from jsonb_array_elements(p_records) i where i->>'price' is not null) or not coalesce((c->>'persistent_cache_enabled')::boolean,false) or not coalesce((c->>'license_verified')::boolean,false) or not coalesce((c->>'backup_retention_compliant')::boolean,false) or p_expires<=now() then return false;end if;
 s:=travel_private.scope(p_user,c);
 select least(now(),coalesce(min((i->>'last_fetched_at')::timestamptz),now())) into fetched from jsonb_array_elements(p_records) i;
 exp:=least(p_expires,fetched+interval '2592000 seconds',fetched+make_interval(secs=>least(2592000,greatest(0,(c->>'cache_max_seconds')::integer))),fetched+make_interval(secs=>86400*least(30,greatest(0,(c->>'HERE_TOLL_CACHE_MAX_DAYS')::integer))));
 if exists(select from jsonb_array_elements(p_records) i where i->>'country_code'='JPN') then exp:=least(exp,fetched+interval '24 hours');end if;
 for item in select * from jsonb_array_elements(p_records) loop
  if item->>'tariff_valid_until' is not null then exp:=least(exp,(item->>'tariff_valid_until')::timestamptz);end if;
 end loop;
 if not p_complete then exp:=least(exp,fetched+interval '1 hour');end if;
 if exp<=now() then return false;end if;
 insert into travel_private.quotes values(s,p_key,p_complete,exp) on conflict(scope_key,quote_key) do update set complete=excluded.complete,expires_at=excluded.expires_at;
 delete from public.toll_prices where scope_key=s and quote_key=p_key;
 for item in select * from jsonb_array_elements(p_records) loop
  insert into public.toll_prices(scope_key,quote_key,tariff_key,toll_name,toll_type,country_code,road_reference,latitude,longitude,travel_direction,vehicle_type,vehicle_class,payment_method,price,currency,tariff_conditions,tariff_valid_from,tariff_valid_until,last_fetched_at,expires_at)
  values(s,p_key,item->>'tariff_key',item->>'toll_name',item->>'toll_type',item->>'country_code',item->>'road_reference',(item->>'latitude')::float8,(item->>'longitude')::float8,item->>'travel_direction',item->>'vehicle_type',item->>'vehicle_class',item->>'payment_method',(item->>'price')::numeric,item->>'currency',jsonb_strip_nulls(jsonb_build_object('vehicle',item->'tariff_conditions'->'vehicle','pass',item->'tariff_conditions'->'pass','locations',item->'tariff_conditions'->'locations','paymentMethods',item->'tariff_conditions'->'paymentMethods','applicableTimes',item->'tariff_conditions'->'applicableTimes')),(item->>'tariff_valid_from')::timestamptz,(item->>'tariff_valid_until')::timestamptz,fetched,exp);
 end loop;
 return true;
end$$;
create function public.tt_register_osm_tolls(p_places jsonb) returns void language plpgsql security definer set search_path='' as $$
declare item jsonb;begin
 for item in select * from jsonb_array_elements(p_places) loop
  if item->'extratags'->>'barrier'='toll_booth' or item->'extratags'->>'toll'='yes' then
   insert into public.osm_toll_entities(osm_type,osm_id,name,country_code,road_reference,latitude,longitude,tags)
   values(item->>'osm_type',(item->>'osm_id')::bigint,coalesce(item->>'name',item->>'display_name'),upper(item->'extratags'->>'ISO3166-1:alpha3'),item->'extratags'->>'ref',(item->>'lat')::float8,(item->>'lon')::float8,item->'extratags')
   on conflict(osm_type,osm_id) do update set tags=excluded.tags,updated_at=now();
  end if;
 end loop;
end$$;
create function travel_private.osm_match(p_name text,p_country text,p_road text,p_lat float8,p_lng float8) returns jsonb language sql stable set search_path='' as $$
 select case when count(*)=1 then (jsonb_agg(jsonb_build_object('osm_id',osm_id,'osm_type',osm_type)))->0 else null end from public.osm_toll_entities
 where p_name is not null and p_country is not null and lower(trim(name))=lower(trim(p_name)) and country_code=p_country and (p_road is null or road_reference=p_road)
 and (tags->>'barrier'='toll_booth' or tags->>'toll'='yes') and abs(latitude-p_lat)<0.00015 and abs(longitude-p_lng)*cos(radians(latitude))<0.00015
$$;
create function public.tt_associate_osm_tolls(p_user uuid,p_key text) returns void language plpgsql security definer set search_path='' as $$
declare c jsonb;r record;first_point jsonb;last_point jsonb;entry_match jsonb;exit_match jsonb;begin
 select value into c from travel_private.settings where id;
 if not coalesce((c->>'license_verified')::boolean,false) or not coalesce((c->>'osm_association_enabled')::boolean,false) or not coalesce((c->>'osm_association_permission_verified')::boolean,false) then return;end if;
 for r in select * from public.toll_prices where scope_key=travel_private.scope(p_user,c) and quote_key=p_key loop
  first_point:=r.tariff_conditions->'locations'->0;last_point:=r.tariff_conditions->'locations'->-1;
  entry_match:=travel_private.osm_match(first_point->>'name',r.country_code,r.road_reference,(first_point->'location'->>'lat')::float8,(first_point->'location'->>'lng')::float8);
  exit_match:=travel_private.osm_match(last_point->>'name',r.country_code,r.road_reference,(last_point->'location'->>'lat')::float8,(last_point->'location'->>'lng')::float8);
  update public.toll_prices set osm_id=(exit_match->>'osm_id')::bigint,osm_type=exit_match->>'osm_type',entry_osm_id=(entry_match->>'osm_id')::bigint,entry_osm_type=entry_match->>'osm_type',exit_osm_id=(exit_match->>'osm_id')::bigint,exit_osm_type=exit_match->>'osm_type' where id=r.id;
 end loop;
end$$;
create function public.tt_toll_job(p_user uuid,p_key text,p_token uuid,p_release boolean default false) returns boolean language plpgsql security definer set search_path='' as $$
declare c jsonb;s text;
begin
 select value into c from travel_private.settings where id;
 if not coalesce((c->>'dedup_enabled')::boolean,false) or not coalesce((c->>'license_verified')::boolean,false) or not coalesce((c->>'dedup_permission_verified')::boolean,false) then return true;end if;
 s:=travel_private.scope(p_user,c);
 if p_release then delete from travel_private.jobs where scope_key=s and quote_key=p_key and token=p_token;return true;end if;
 insert into travel_private.jobs values(s,p_key,p_token,now()+interval '2 minutes') on conflict(scope_key,quote_key) do update set token=excluded.token,expires_at=excluded.expires_at where travel_private.jobs.expires_at<=now();
 return found;
end$$;
create function public.tt_travel_trip_access(p_user uuid,p_trip uuid) returns text language sql security definer set search_path='' as $$
select case when not exists(select from public.tt_trips where id=p_trip) then 'local' when exists(select from public.tt_trips where id=p_trip and admin_id=p_user) or exists(select from public.tt_members where trip_id=p_trip and user_id=p_user) then 'shared' else 'forbidden' end
$$;
create function public.tt_travel_route(p_user uuid,p_token uuid default null,p_payload jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare id uuid;result jsonb;
begin
 if p_payload is not null then insert into travel_private.routes(user_id,payload) values(p_user,p_payload) returning token into id;return jsonb_build_object('token',id);end if;
 select payload into result from travel_private.routes r where token=p_token and expires_at>now() and (user_id=p_user or public.tt_travel_trip_access(p_user,(payload->>'tripId')::uuid)='shared');return result;
end$$;
create function public.tt_geocode_cache(p_key text,p_payload jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_payload is not null then insert into travel_private.geocodes values(p_key,p_payload,now()+interval '7 days') on conflict(cache_key) do update set payload=excluded.payload,expires_at=excluded.expires_at;return p_payload;end if;
 select payload into result from travel_private.geocodes where cache_key=p_key and expires_at>now();return result;
end$$;
create function public.tt_travel_cleanup() returns void language plpgsql security definer set search_path='' as $$
declare c jsonb;r record;
begin
 select value into c from travel_private.settings where id;
 delete from travel_private.quotes where expires_at<=now()+interval '2 minutes' or not coalesce((c->>'persistent_cache_enabled')::boolean,false) or not coalesce((c->>'license_verified')::boolean,false) or not coalesce((c->>'backup_retention_compliant')::boolean,false) or (scope_key='shared' and (not coalesce((c->>'cross_user_reuse_enabled')::boolean,false) or not coalesce((c->>'shared_reuse_permission_verified')::boolean,false)));
 delete from public.toll_prices where expires_at<=now()+interval '2 minutes' or last_fetched_at+make_interval(secs=>least(2592000,(c->>'cache_max_seconds')::integer))<=now()+interval '2 minutes' or last_fetched_at+make_interval(secs=>86400*least(30,(c->>'HERE_TOLL_CACHE_MAX_DAYS')::integer))<=now()+interval '2 minutes';
 if not coalesce((c->>'osm_association_enabled')::boolean,false) or not coalesce((c->>'osm_association_permission_verified')::boolean,false) then update public.toll_prices set osm_id=null,osm_type=null,entry_osm_id=null,entry_osm_type=null,exit_osm_id=null,exit_osm_type=null;end if;
 delete from travel_private.jobs where expires_at<=now();delete from travel_private.routes where expires_at<=now();delete from travel_private.geocodes where expires_at<=now();delete from travel_private.windows where period_start<now()-interval '2 days';
 delete from travel_private.quotes q where not exists(select from public.toll_prices t where t.scope_key=q.scope_key and t.quote_key=q.quote_key) or (q.scope_key<>'shared' and not exists(select from travel_private.user_cache_scopes u where u.scope_key::text=q.scope_key));
 for r in select id from travel_private.requests where status='reserved' and created_at<now()-interval '2 minutes' loop perform public.tt_finish_here(r.id,false);end loop;
 delete from travel_private.requests where created_at<now()-interval '32 days';
end$$;
create function public.tt_travel_usage(p_user uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;data jsonb;active bigint;expired bigint;
begin
 if not public.tt_travel_admin(p_user) then raise exception 'Application administrator required' using errcode='42501';end if;
 perform public.tt_init_travel_month();select value into c from travel_private.settings where id;
 select jsonb_agg(to_jsonb(u) order by billing_period_start desc,service) into data from public.api_usage_monthly u where provider='HERE';
 select count(*) filter(where expires_at>now()),count(*) filter(where expires_at<=now()) into active,expired from public.toll_prices;
 return jsonb_build_object('usage',coalesce(data,'[]'),'settings',c,'active_prices',active,'expired_prices',expired,'next_reset',((travel_private.period_start() at time zone 'UTC')+interval '1 month') at time zone 'UTC');
end$$;
-- Remove legacy HERE-derived trip copies. New prices never enter trip JSON or backups.
update public.tt_trips set data=data-'routeCache' where data->'routeCache'->>'provider'='here' or data->'routeCache' ? 'tolls';
create function travel_private.sanitize_trip_cache() returns trigger language plpgsql set search_path='' as $$begin if new.data->'routeCache'->>'provider'='here' or new.data->'routeCache' ? 'tolls' or new.data->'routeCache' ? 'passes' then new.data:=new.data-'routeCache';end if;return new;end$$;
create trigger tt_no_persistent_here_trip_cache before insert or update of data on public.tt_trips for each row execute function travel_private.sanitize_trip_cache();
-- Service-only grants: no authenticated caller can forge an actor or reserve/reset counters.
do $$declare r record;begin
 for r in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('tt_register_osm_tolls','tt_associate_osm_tolls','tt_travel_trip_access','tt_travel_config','tt_travel_admin','tt_init_travel_month','tt_reserve_here','tt_travel_rate','tt_finish_here','tt_reconcile_here','tt_toll_cache','tt_store_tolls','tt_toll_job','tt_travel_route','tt_geocode_cache','tt_travel_cleanup','tt_travel_usage') loop
  execute format('revoke all on function %s from public,anon,authenticated',r.signature);execute format('grant execute on function %s to service_role',r.signature);
 end loop;
end$$;
revoke all on all tables in schema travel_private from public,anon,authenticated,service_role;
revoke all on all functions in schema travel_private from public,anon,authenticated;

commit;
