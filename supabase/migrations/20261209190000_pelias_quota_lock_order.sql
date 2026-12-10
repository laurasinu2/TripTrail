begin;
create or replace function public.tt_api_reserve(p_service text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;s travel_private.service_state;daily_limit integer;minute_limit integer;daily_count integer;minute_count integer;ticket uuid;parent jsonb;last_at timestamptz;
begin
 if p_service is null or p_service not in ('ors_directions','ors_optimization','overpass','pelias_search','pelias_autocomplete','pelias_reverse','heigit_geocoding') then raise exception 'Unsupported service';end if;
 if p_service like 'pelias_%' then perform pg_advisory_xact_lock(hashtext('triptrail-api'),hashtext('heigit_geocoding'));perform 1 from travel_private.service_state where service='heigit_geocoding' for update;end if;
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
commit;
