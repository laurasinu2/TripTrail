-- Safe, read-only regression of the exact cleanup helper installed by the migration.
do $$
declare original jsonb:='[
 {"id":"exclusive","stopIds":["p"],"packed":true},
 {"id":"reused","stopIds":["p","other"],"packed":true,"containerId":"bag"},
 {"id":"general","stopIds":[],"packed":false},
 {"id":"unrelated","stopIds":["other"]},
 {"id":"legacy","stopId":"p"},
 {"id":"legacyMulti","stopId":"p","stopName":"Proposal","stopIds":["p","other"]}
 ]'; result jsonb;
begin
 result:=triptrail_private.unlink_rejected_proposal(original,'p');
 if jsonb_array_length(result)<>4 then raise exception 'Exclusive items not removed correctly';end if;
 if exists(select 1 from jsonb_array_elements(result) v where v->>'id' in ('exclusive','legacy')) then raise exception 'Exclusive item survived';end if;
 if not exists(select 1 from jsonb_array_elements(result) v where v='{"id":"reused","stopIds":["other"],"packed":true,"containerId":"bag"}'::jsonb) then raise exception 'Reused item modified incorrectly';end if;
 if not exists(select 1 from jsonb_array_elements(result) v where v=original->2) or not exists(select 1 from jsonb_array_elements(result) v where v=original->3) then raise exception 'Unrelated or general item was altered';end if;
 if not exists(select 1 from jsonb_array_elements(result) v where v='{"id":"legacyMulti","stopIds":["other"]}'::jsonb) then raise exception 'Legacy association not removed';end if;
 if triptrail_private.unlink_rejected_proposal(result,'p')<>result then raise exception 'Cleanup must be idempotent';end if;
end $$;
