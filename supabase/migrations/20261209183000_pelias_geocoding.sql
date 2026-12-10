begin;
update travel_private.settings set value=value||'{"NOMINATIM_ENABLED":false,"PELIAS_CACHE_ENABLED":true,"PELIAS_CACHE_SECONDS":86400,"PELIAS_SEARCH_DAILY_LIMIT":999,"PELIAS_AUTOCOMPLETE_DAILY_LIMIT":999,"PELIAS_REVERSE_DAILY_LIMIT":999,"PELIAS_MINUTE_LIMIT":39,"PELIAS_COMBINED_DAILY_LIMIT":999,"PELIAS_COMBINED_MINUTE_LIMIT":39}'::jsonb where id;
alter table travel_private.api_requests add column parent_ticket uuid references travel_private.api_requests(id) on delete set null;
create or replace function public.tt_api_reserve(p_service text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;s travel_private.service_state;daily_limit integer;minute_limit integer;daily_count integer;minute_count integer;ticket uuid;parent jsonb;last_at timestamptz;
begin
 if p_service is null or p_service not in ('ors_directions','ors_optimization','overpass','pelias_search','pelias_autocomplete','pelias_reverse','heigit_geocoding') then raise exception 'Unsupported service';end if;
 if p_service like 'pelias_%' then perform pg_advisory_xact_lock(hashtext('triptrail-api'),hashtext('heigit_geocoding'));end if;
 perform pg_advisory_xact_lock(hashtext('triptrail-api'),hashtext(p_service));select value into c from travel_private.settings where id;
 daily_limit:=case p_service when 'ors_directions' then least(1999,(c->>'ORS_DAILY_REQUEST_LIMIT')::integer) when 'ors_optimization' then least(499,coalesce((c->>'ors_optimization_daily_limit')::integer,400)) when 'overpass' then (c->>'OVERPASS_DAILY_REQUEST_LIMIT')::integer when 'heigit_geocoding' then least(999,(c->>'PELIAS_COMBINED_DAILY_LIMIT')::integer) else least(999,(c->>(upper(p_service)||'_DAILY_LIMIT'))::integer) end;
 minute_limit:=case p_service when 'ors_directions' then least(39,(c->>'ORS_MINUTE_REQUEST_LIMIT')::integer) when 'ors_optimization' then least(39,coalesce((c->>'ors_optimization_minute_limit')::integer,30)) when 'overpass' then (c->>'OVERPASS_MINUTE_REQUEST_LIMIT')::integer when 'heigit_geocoding' then least(39,(c->>'PELIAS_COMBINED_MINUTE_LIMIT')::integer) else least(39,(c->>'PELIAS_MINUTE_LIMIT')::integer) end;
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
 if p_service like 'pelias_%' then parent:=public.tt_api_reserve('heigit_geocoding');if parent->>'status'<>'authorized' then return parent;end if;end if;
 insert into travel_private.api_requests(service,parent_ticket) values(p_service,(parent->>'ticket')::uuid) returning id into ticket;
 update travel_private.service_state set remaining=case when remaining is null then null else remaining-1 end,last_request_at=clock_timestamp(),total_requests=total_requests+1,updated_at=now() where service=p_service;
 return jsonb_build_object('status','authorized','ticket',ticket,'send_before',clock_timestamp()+interval '5 seconds');
end$$;
create or replace function public.tt_api_finish(p_ticket uuid,p_success boolean,p_daily_limit integer default null,p_remaining integer default null,p_reset_at timestamptz default null,p_retry_seconds integer default 0) returns void language plpgsql security definer set search_path='' as $$
declare r travel_private.api_requests;parent uuid;begin
 select parent_ticket into parent from travel_private.api_requests where id=p_ticket and status='reserved';if parent is not null then perform public.tt_api_finish(parent,p_success,p_daily_limit,p_remaining,p_reset_at,p_retry_seconds);end if;
 update travel_private.api_requests set status=case when p_success then 'success' else 'failed' end,finished_at=clock_timestamp() where id=p_ticket and status='reserved' returning * into r;if not found then return;end if;
 update travel_private.service_state set observed_daily_limit=case when p_daily_limit>0 then least(coalesce(observed_daily_limit,p_daily_limit),p_daily_limit) else observed_daily_limit end,
 remaining=case when p_remaining>=0 then least(coalesce(remaining,p_remaining),p_remaining) else remaining end,
 reset_at=case when p_reset_at>clock_timestamp() and p_reset_at<=clock_timestamp()+interval '25 hours' then p_reset_at else reset_at end,
 suspended_until=case when p_retry_seconds>0 then greatest(coalesce(suspended_until,now()),clock_timestamp()+make_interval(secs=>least(86400,greatest(p_retry_seconds,case when r.service='overpass' then least(3600,15*power(2,least(failure_streak,8))::integer) else 0 end)))) else suspended_until end,failure_streak=case when p_success then 0 else failure_streak+1 end,successful_requests=successful_requests+case when p_success then 1 else 0 end,failed_requests=failed_requests+case when p_success then 0 else 1 end,updated_at=now() where service=r.service;
end$$;
create or replace function public.tt_query_job(p_service text,p_key text,p_token uuid,p_release boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;j travel_private.query_jobs;active integer;lim integer;begin
 if p_service not in ('overpass','ors_directions','ors_optimization','pelias_search','pelias_autocomplete','pelias_reverse') then raise exception 'Unsupported queue';end if;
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
create or replace function public.tt_pelias_cache(p_key text,p_payload jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;r jsonb;begin
 select value into c from travel_private.settings where id;if not coalesce((c->>'PELIAS_CACHE_ENABLED')::boolean,false) then return null;end if;
 if p_payload is not null then insert into travel_private.geocodes(cache_key,payload,expires_at) values(p_key,p_payload,now()+make_interval(secs=>greatest(0,least(86400,(c->>'PELIAS_CACHE_SECONDS')::integer)))) on conflict(cache_key) do update set payload=excluded.payload,expires_at=excluded.expires_at;return p_payload;end if;
 select payload into r from travel_private.geocodes where cache_key=p_key and expires_at>now();return r;
end$$;
revoke all on function public.tt_pelias_cache(text,jsonb) from public,anon,authenticated;
grant execute on function public.tt_pelias_cache(text,jsonb) to service_role;
commit;
