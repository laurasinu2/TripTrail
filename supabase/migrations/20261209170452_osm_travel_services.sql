begin;
update travel_private.settings set value=value||'{"HERE_ENABLED":false,"here_enabled":false,"persistent_cache_enabled":false,"cross_user_reuse_enabled":false,"osm_association_enabled":false,"dedup_enabled":false,"ORS_DAILY_REQUEST_LIMIT":1999,"ORS_MINUTE_REQUEST_LIMIT":39,"ORS_ROUTE_CACHE_SECONDS":86400,"ORS_ROUTE_CACHE_ENABLED":true,"OVERPASS_TOLL_CACHE_DAYS":30,"OVERPASS_DAILY_REQUEST_LIMIT":100,"OVERPASS_MINUTE_REQUEST_LIMIT":6,"OVERPASS_CONCURRENCY_LIMIT":1,"NOMINATIM_DAILY_REQUEST_LIMIT":5000,"NOMINATIM_MINUTE_REQUEST_LIMIT":50}'::jsonb where id;
create or replace function public.tt_reserve_here(p_kind text) returns jsonb language sql security definer set search_path='' as $$select '{"status":"disabled"}'::jsonb$$;
create or replace function public.tt_toll_cache(p_user uuid,p_key text) returns jsonb language sql security definer set search_path='' as $$select null::jsonb$$;
create or replace function public.tt_store_tolls(p_user uuid,p_key text,p_records jsonb,p_expires timestamptz,p_complete boolean) returns boolean language sql security definer set search_path='' as $$select false$$;
update public.api_usage_monthly set is_blocked=true where provider='HERE';
create or replace function public.tt_init_travel_month() returns void language plpgsql security definer set search_path='' as $$begin return;end$$;
alter table public.toll_prices add column if not exists raw_charge text;
alter table public.toll_prices add column if not exists source_tags jsonb not null default '{}';
do $$declare r record;begin
 for r in select conname from pg_constraint where conrelid='public.toll_prices'::regclass and (confrelid='travel_private.quotes'::regclass or (contype='c' and pg_get_constraintdef(oid) like '%expires_at%last_fetched_at%')) loop execute format('alter table public.toll_prices drop constraint %I',r.conname);end loop;
end$$;
delete from public.toll_prices where source='HERE';delete from travel_private.quotes;delete from travel_private.jobs;
alter table public.toll_prices alter column scope_key set default 'openstreetmap';
alter table public.toll_prices alter column quote_key set default '';
alter table public.toll_prices alter column source set default 'openstreetmap_overpass';
create unique index toll_prices_osm_tariff on public.toll_prices(source,osm_type,osm_id,tariff_key) where source='openstreetmap_overpass';
alter table public.osm_toll_entities add column if not exists geometry jsonb not null default '[]';
alter table public.osm_toll_entities add column if not exists nodes jsonb not null default '[]';
alter table public.osm_toll_entities add column if not exists members jsonb not null default '[]';
create table travel_private.route_cache(cache_key text primary key,request jsonb not null,payload jsonb not null,last_fetched_at timestamptz not null default now(),expires_at timestamptz not null);
create index route_cache_expiry on travel_private.route_cache(expires_at);
create table travel_private.osm_query_cache(cache_key text primary key,payload jsonb not null,last_fetched_at timestamptz not null default now(),expires_at timestamptz not null);
create index osm_query_cache_expiry on travel_private.osm_query_cache(expires_at);
create table travel_private.service_state(service text primary key,failure_streak integer not null default 0,total_requests bigint not null default 0,successful_requests bigint not null default 0,failed_requests bigint not null default 0,period_start timestamptz,reset_at timestamptz,observed_daily_limit integer,remaining integer,suspended_until timestamptz,cache_hits bigint not null default 0,last_request_at timestamptz,updated_at timestamptz not null default now());
create table travel_private.api_requests(id uuid primary key default gen_random_uuid(),service text not null,status text not null default 'reserved',created_at timestamptz not null default clock_timestamp(),finished_at timestamptz);
create index api_requests_service_time on travel_private.api_requests(service,created_at);
create table travel_private.query_jobs(service text not null,cache_key text not null,token uuid not null default gen_random_uuid(),state text not null default 'queued',created_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '2 minutes',primary key(service,cache_key));
create index query_jobs_state on travel_private.query_jobs(service,state,expires_at);
create function public.tt_api_reserve(p_service text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;s travel_private.service_state;daily_limit integer;minute_limit integer;daily_count integer;minute_count integer;ticket uuid;last_at timestamptz;
begin
 if p_service is null or p_service not in ('ors_directions','ors_optimization','overpass','nominatim') then raise exception 'Unsupported service';end if;
 perform pg_advisory_xact_lock(hashtext('triptrail-api'),hashtext(p_service));select value into c from travel_private.settings where id;
 daily_limit:=case p_service when 'ors_directions' then least(1999,(c->>'ORS_DAILY_REQUEST_LIMIT')::integer) when 'ors_optimization' then least(499,coalesce((c->>'ors_optimization_daily_limit')::integer,400)) when 'overpass' then (c->>'OVERPASS_DAILY_REQUEST_LIMIT')::integer else (c->>'NOMINATIM_DAILY_REQUEST_LIMIT')::integer end;
 minute_limit:=case p_service when 'ors_directions' then least(39,(c->>'ORS_MINUTE_REQUEST_LIMIT')::integer) when 'ors_optimization' then least(39,coalesce((c->>'ors_optimization_minute_limit')::integer,30)) when 'overpass' then (c->>'OVERPASS_MINUTE_REQUEST_LIMIT')::integer else (c->>'NOMINATIM_MINUTE_REQUEST_LIMIT')::integer end;
 if daily_limit is null or minute_limit is null or daily_limit<1 or minute_limit<1 then return '{"status":"disabled"}';end if;
 insert into travel_private.service_state(service) values(p_service) on conflict do nothing;select * into s from travel_private.service_state where service=p_service for update;
 if s.suspended_until>clock_timestamp() then return jsonb_build_object('status','suspended','retry_at',s.suspended_until);end if;
 -- ORS uses a 24h period after the first request; response headers refine its reset time.
 if s.reset_at is null or s.reset_at<=clock_timestamp() then s.period_start:=clock_timestamp();s.reset_at:=s.period_start+interval '24 hours';s.remaining:=null;update travel_private.service_state set period_start=s.period_start,reset_at=s.reset_at,remaining=null where service=p_service;end if;
 daily_limit:=least(daily_limit,coalesce(s.observed_daily_limit,daily_limit));
 select count(*),max(created_at) into daily_count,last_at from travel_private.api_requests where service=p_service and created_at>=s.period_start;
 select count(*) into minute_count from travel_private.api_requests where service=p_service and created_at>clock_timestamp()-interval '60 seconds';
 if daily_count>=daily_limit or minute_count>=minute_limit or s.remaining<=0 then return jsonb_build_object('status','quota_exhausted','daily_used',daily_count,'minute_used',minute_count,'reset_at',s.reset_at);end if;
 if p_service='nominatim' and exists(select from travel_private.api_requests where service='nominatim' and created_at>clock_timestamp()-interval '1100 milliseconds') then return '{"status":"rate_limited"}';end if;
 insert into travel_private.api_requests(service) values(p_service) returning id into ticket;
 update travel_private.service_state set remaining=case when remaining is null then null else remaining-1 end,last_request_at=clock_timestamp(),total_requests=total_requests+1,updated_at=now() where service=p_service;
 return jsonb_build_object('status','authorized','ticket',ticket,'send_before',clock_timestamp()+interval '5 seconds');
end$$;
create function public.tt_api_finish(p_ticket uuid,p_success boolean,p_daily_limit integer default null,p_remaining integer default null,p_reset_at timestamptz default null,p_retry_seconds integer default 0) returns void language plpgsql security definer set search_path='' as $$
declare r travel_private.api_requests;begin
 update travel_private.api_requests set status=case when p_success then 'success' else 'failed' end,finished_at=clock_timestamp() where id=p_ticket and status='reserved' returning * into r;if not found then return;end if;
 update travel_private.service_state set observed_daily_limit=case when p_daily_limit>0 then least(coalesce(observed_daily_limit,p_daily_limit),p_daily_limit) else observed_daily_limit end,
 remaining=case when p_remaining>=0 then least(coalesce(remaining,p_remaining),p_remaining) else remaining end,
 reset_at=case when p_reset_at>clock_timestamp() and p_reset_at<=clock_timestamp()+interval '25 hours' then p_reset_at else reset_at end,
 suspended_until=case when p_retry_seconds>0 then greatest(coalesce(suspended_until,now()),clock_timestamp()+make_interval(secs=>least(86400,greatest(p_retry_seconds,case when r.service='overpass' then least(3600,15*power(2,least(failure_streak,8))::integer) else 0 end)))) else suspended_until end,failure_streak=case when p_success then 0 else failure_streak+1 end,successful_requests=successful_requests+case when p_success then 1 else 0 end,failed_requests=failed_requests+case when p_success then 0 else 1 end,updated_at=now() where service=r.service;
end$$;
create function public.tt_api_cache_hit(p_service text) returns void language sql security definer set search_path='' as $$insert into travel_private.service_state(service,cache_hits) values(p_service,1) on conflict(service) do update set cache_hits=travel_private.service_state.cache_hits+1$$;
create function public.tt_route_cache_get(p_keys text[]) returns jsonb language sql security definer set search_path='' as $$select coalesce(jsonb_object_agg(cache_key,jsonb_build_object('routes',payload,'expires_at',expires_at,'last_fetched_at',last_fetched_at)),'{}') from travel_private.route_cache where cache_key=any(p_keys) and expires_at>now() and coalesce((select (value->>'ORS_ROUTE_CACHE_ENABLED')::boolean from travel_private.settings where id),false)$$;
create function public.tt_route_cache_put(p_key text,p_request jsonb,p_routes jsonb) returns void language plpgsql security definer set search_path='' as $$declare c jsonb;begin
 select value into c from travel_private.settings where id;if not coalesce((c->>'ORS_ROUTE_CACHE_ENABLED')::boolean,false) then return;end if;
 insert into travel_private.route_cache(cache_key,request,payload,expires_at) values(p_key,p_request,p_routes,now()+make_interval(secs=>greatest(0,least(604800,(c->>'ORS_ROUTE_CACHE_SECONDS')::integer)))) on conflict(cache_key) do update set request=excluded.request,payload=excluded.payload,last_fetched_at=now(),expires_at=excluded.expires_at;
end$$;
create function public.tt_query_job(p_service text,p_key text,p_token uuid,p_release boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;j travel_private.query_jobs;active integer;lim integer;begin
 if p_service not in ('overpass','ors_directions','ors_optimization') then raise exception 'Unsupported queue';end if;
 perform pg_advisory_xact_lock(hashtext('travel-queue'),hashtext(p_service));select value into c from travel_private.settings where id;
 if p_release then delete from travel_private.query_jobs where service=p_service and cache_key=p_key and token=p_token;return '{"status":"released"}';end if;
 delete from travel_private.query_jobs where service=p_service and expires_at<=clock_timestamp();
 insert into travel_private.query_jobs(service,cache_key,token) values(p_service,p_key,p_token) on conflict do nothing;select * into j from travel_private.query_jobs where service=p_service and cache_key=p_key;
 if j.token<>p_token then return '{"status":"deduplicated"}';end if;
 lim:=case when p_service='overpass' then least(2,greatest(1,(c->>'OVERPASS_CONCURRENCY_LIMIT')::integer)) else 8 end;
 select count(*) into active from travel_private.query_jobs where service=p_service and state='running';
 if j.state='running' then return '{"status":"authorized"}';end if;
 if active>=lim then return '{"status":"queued"}';end if;
 update travel_private.query_jobs set state='running',expires_at=clock_timestamp()+interval '90 seconds' where service=p_service and cache_key=p_key;return '{"status":"authorized"}';
end$$;
create function public.tt_overpass_cache(p_key text,p_payload jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;result jsonb;begin
 if p_payload is not null then select value into c from travel_private.settings where id;insert into travel_private.osm_query_cache(cache_key,payload,expires_at) values(p_key,p_payload,now()+make_interval(days=>greatest(1,least(365,(c->>'OVERPASS_TOLL_CACHE_DAYS')::integer)))) on conflict(cache_key) do update set payload=excluded.payload,last_fetched_at=now(),expires_at=excluded.expires_at;return p_payload;end if;
 select payload||jsonb_build_object('last_fetched_at',last_fetched_at,'expires_at',expires_at) into result from travel_private.osm_query_cache where cache_key=p_key and expires_at>now() and last_fetched_at+make_interval(days=>greatest(1,(select (value->>'OVERPASS_TOLL_CACHE_DAYS')::integer from travel_private.settings where id)))>now();return result;
end$$;
create function public.tt_osm_toll_get(p_keys text[]) returns jsonb language sql security definer set search_path='' as $$select coalesce(jsonb_object_agg(tariff_key,to_jsonb(t)),'{}') from public.toll_prices t where source='openstreetmap_overpass' and tariff_key=any(p_keys) and expires_at>now() and last_fetched_at+make_interval(days=>greatest(1,(select (value->>'OVERPASS_TOLL_CACHE_DAYS')::integer from travel_private.settings where id)))>now()$$;
create function public.tt_osm_toll_put(p_records jsonb) returns void language plpgsql security definer set search_path='' as $$
declare c jsonb;i jsonb;expiry timestamptz;fetched timestamptz;begin
 select value into c from travel_private.settings where id;expiry:=clock_timestamp()+make_interval(days=>greatest(1,least(365,(c->>'OVERPASS_TOLL_CACHE_DAYS')::integer)));
 for i in select * from jsonb_array_elements(p_records) loop
 fetched:=least(clock_timestamp(),coalesce((i->>'last_fetched_at')::timestamptz,clock_timestamp()));expiry:=fetched+make_interval(days=>greatest(1,least(365,(c->>'OVERPASS_TOLL_CACHE_DAYS')::integer)));if expiry<=now() then continue;end if;
  insert into public.osm_toll_entities(osm_type,osm_id,name,country_code,road_reference,latitude,longitude,tags,geometry,nodes,members)
  values(i->>'osm_type',(i->>'osm_id')::bigint,i->>'toll_name',i->>'country_code',i->>'road_reference',(i->>'latitude')::float8,(i->>'longitude')::float8,i->'source_tags',coalesce(i->'geometry','[]'),coalesce(i->'nodes','[]'),coalesce(i->'members','[]')) on conflict(osm_type,osm_id) do update set name=excluded.name,country_code=excluded.country_code,road_reference=excluded.road_reference,latitude=excluded.latitude,longitude=excluded.longitude,tags=excluded.tags,geometry=excluded.geometry,nodes=excluded.nodes,members=excluded.members,updated_at=now();
  insert into public.toll_prices(scope_key,quote_key,tariff_key,osm_type,osm_id,toll_name,toll_type,country_code,road_reference,latitude,longitude,travel_direction,vehicle_type,vehicle_class,payment_method,price,currency,raw_charge,tariff_conditions,source,source_tags,entry_osm_id,entry_osm_type,exit_osm_id,exit_osm_type,last_fetched_at,expires_at)
  values('openstreetmap','',i->>'tariff_key',i->>'osm_type',(i->>'osm_id')::bigint,i->>'toll_name',i->>'toll_type',i->>'country_code',i->>'road_reference',(i->>'latitude')::float8,(i->>'longitude')::float8,coalesce(i->>'travel_direction','unknown'),coalesce(i->>'vehicle_type','unspecified'),coalesce(i->>'vehicle_class','unspecified'),coalesce(i->>'payment_method','unknown'),(i->>'price')::numeric,i->>'currency',i->>'raw_charge',coalesce(i->'tariff_conditions','{}'),'openstreetmap_overpass',i->'source_tags',(i->>'entry_osm_id')::bigint,i->>'entry_osm_type',(i->>'exit_osm_id')::bigint,i->>'exit_osm_type',fetched,expiry)
  on conflict(scope_key,quote_key,tariff_key) do update set price=excluded.price,currency=excluded.currency,raw_charge=excluded.raw_charge,tariff_conditions=excluded.tariff_conditions,source_tags=excluded.source_tags,last_fetched_at=excluded.last_fetched_at,expires_at=excluded.expires_at where public.toll_prices.last_fetched_at<=excluded.last_fetched_at;
 end loop;
end$$;
create or replace function public.tt_travel_usage(p_user uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare services jsonb;totals jsonb;begin
 if not public.tt_travel_admin(p_user) then raise exception 'Application administrator required' using errcode='42501';end if;
 select jsonb_agg(jsonb_build_object('service',s.service,'total_requests',s.total_requests,'daily_requests',(select count(*) from travel_private.api_requests r where r.service=s.service and r.created_at>=s.period_start and s.reset_at>now()),'minute_requests',(select count(*) from travel_private.api_requests r where r.service=s.service and r.created_at>now()-interval '60 seconds'),'successful_requests',s.successful_requests,'failed_requests',s.failed_requests,'cache_hits',s.cache_hits,'reset_at',s.reset_at,'remaining',s.remaining,'observed_daily_limit',s.observed_daily_limit,'suspended_until',s.suspended_until,'active_queries',(select count(*) from travel_private.query_jobs where service=s.service and state='running' and expires_at>now()),'queued_queries',(select count(*) from travel_private.query_jobs where service=s.service and state='queued' and expires_at>now()))) into services from travel_private.service_state s;
 select jsonb_build_object('cached_tolls',count(*),'priced_tolls',count(*) filter(where price is not null and expires_at>now()),'unpriced_tolls',count(*) filter(where price is null and expires_at>now()),'expired_tolls',count(*) filter(where expires_at<=now())) into totals from public.toll_prices where source='openstreetmap_overpass';
 return jsonb_build_object('services',coalesce(services,'[]'),'tolls',totals,'cached_searches',(select count(*) from travel_private.geocodes where expires_at>now()),'settings',(select value from travel_private.settings where id));
end$$;
create or replace function public.tt_travel_cleanup() returns void language plpgsql security definer set search_path='' as $$begin
 delete from public.toll_prices where source='HERE';delete from travel_private.quotes;delete from travel_private.jobs;
 delete from travel_private.route_cache where expires_at<=now();delete from travel_private.osm_query_cache where expires_at<=now();delete from travel_private.query_jobs where expires_at<=now();
 delete from travel_private.routes where expires_at<=now();delete from travel_private.geocodes where expires_at<=now();delete from travel_private.windows where period_start<now()-interval '2 days';
 with abandoned as(update travel_private.api_requests set status='failed',finished_at=now() where status='reserved' and created_at<now()-interval '2 minutes' returning service),counts as(select service,count(*) n from abandoned group by service) update travel_private.service_state s set failed_requests=failed_requests+counts.n from counts where s.service=counts.service;
 delete from travel_private.api_requests where created_at<now()-interval '7 days';
end$$;
do $$begin if to_regclass('cron.job') is not null then execute 'select cron.unschedule(jobid) from cron.job where jobname=''triptrail-travel-month''';end if;end$$;
do $$declare r record;begin
 for r in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('tt_api_reserve','tt_api_finish','tt_api_cache_hit','tt_route_cache_get','tt_route_cache_put','tt_query_job','tt_overpass_cache','tt_osm_toll_put','tt_osm_toll_get','tt_travel_usage','tt_travel_cleanup') loop execute format('revoke all on function %s from public,anon,authenticated',r.signature);execute format('grant execute on function %s to service_role',r.signature);end loop;
end$$;
revoke all on all tables in schema travel_private from public,anon,authenticated,service_role;
commit;