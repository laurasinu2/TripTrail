-- Apply after both travel migrations; preserves only the cleanup job.
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname='triptrail-travel-month';
select cron.schedule('triptrail-travel-cleanup','* * * * *','select public.tt_travel_cleanup()');
-- ORS resets follow its first-request/response-header period. No monthly HERE task remains.
