// Full itinerary alternatives. The active plan stays in the ordinary trip route fields so
// existing stop, map, schedule, expense and sharing flows continue to work unchanged.
const ROUTE_PLAN_MAIN='main';
const ROUTE_PLAN_FIELDS=['stops','startDate','endDate','stopOrder','timelineVersion','dayStartTimes','tollOptions','routeChoices','routeCache','routeLegCache','excludedProposalIds','proposalCopySeeds'];
function routePlanLetter(index){let n=index+1,s='';while(n>0){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)}return s}
function routePlanState(t){const p=t?.routePlans;return p&&Array.isArray(p.options)&&p.options.some(o=>o.id===p.activeId)?p:null}
function routePlanId(t=state.trip){return routePlanState(t)?.activeId||ROUTE_PLAN_MAIN}
function routePlanEntries(t=state.trip){return routePlanState(t)?.options||[{id:ROUTE_PLAN_MAIN,name:'Opción A'}]}
function routePlanName(t=state.trip){return routePlanEntries(t).find(o=>o.id===routePlanId(t))?.name||'Opción A'}
function ensureRoutePlanState(t){if(!routePlanState(t))t.routePlans={activeId:ROUTE_PLAN_MAIN,options:[{id:ROUTE_PLAN_MAIN,name:'Opción A'}]};return t.routePlans}
function routePlanCapture(t){const route={};for(const k of ROUTE_PLAN_FIELDS)if(Object.hasOwn(t,k))route[k]=structuredClone(t[k]);return route}
function routePlanRestore(t,route){for(const k of ROUTE_PLAN_FIELDS){if(Object.hasOwn(route,k))t[k]=structuredClone(route[k]);else delete t[k]}t.stops=t.stops||[]}
function routePlanStash(t){const p=ensureRoutePlanState(t),active=p.options.find(o=>o.id===p.activeId);active.route=routePlanCapture(t)}
function routePlanActivate(t,id){
 const p=ensureRoutePlanState(t);if(p.activeId===id)return false;
 const target=p.options.find(o=>o.id===id);if(!target||!target.route)throw new Error('La opción de ruta ya no está disponible.');
 routePlanStash(t);routePlanRestore(t,target.route);delete target.route;p.activeId=id;return true;
}
// A plan change is a view preference, not a trip mutation. Keep the latest remote
// active plan/revision for server-side actions, separately from the visible option.
const routePlanPausedViews=new Set();
function routePlanPauseKey(t){return (account.user?.id||'local')+'|'+t.id+'|'+routePlanId(t)}
function routePlanPauseAutomatic(t){if(t)routePlanPausedViews.add(routePlanPauseKey(t))}
function routePlanAllowAutomatic(t){if(t)routePlanPausedViews.delete(routePlanPauseKey(t))}
function routePlanIsPaused(t=state.trip){return !!t&&routePlanPausedViews.has(routePlanPauseKey(t))}
function routePlanTimeout(error){return error?.code==='57014'||/statement timeout|canceling statement due to statement timeout/i.test(error?.message||String(error))}
function routePlanErrorText(error,context){return routePlanTimeout(error)?'El servicio tardó demasiado al '+context+'. Los datos guardados se conservan; puedes reintentar.':(error?.message||String(error))}
function routePlanPreferenceKey(t){return 'tt-active-plan:'+ (account.user?.id||'local')+':'+t.id}
function routePlanRemember(t){try{localStorage.setItem(routePlanPreferenceKey(t),routePlanId(t))}catch{}}
function routePlanPreferred(t){try{const id=localStorage.getItem(routePlanPreferenceKey(t));if(id&&id!==routePlanId(t)&&routePlanEntries(t).some(o=>o.id===id&&o.route))routePlanActivate(t,id)}catch{}if(routePlanEntries(t).length>1)routePlanPauseAutomatic(t);return t}
function routePlanSwitch(id){
 const t=state.trip;if(!t||account.busy||routeSaveRequests.has(t.id)||!isTripAdmin(t)||id===routePlanId(t))return false;
 const p=routePlanState(t);if(!p)return false;const next={...t,routePlans:{...p,options:p.options.map(o=>({...o}))}};if(!routePlanActivate(next,id))return false;
 state.trip=next;routePlanRemember(next);state.trips=state.trips.map(x=>x.id===t.id?next:x);
 routePlanPauseAutomatic(t);routePlanPauseAutomatic(next);if(typeof routeAbortForPlan==='function')routeAbortForPlan(t);if(typeof routeWorkspaceState!=='undefined')routeWorkspaceState.day='all';render();return true;
}
const resetBeforeRouteViews=resetAccount;
resetAccount=async function(user){routePlanPausedViews.clear();routePlanCopyFailures.clear();return resetBeforeRouteViews(user)};
const saveBeforeRouteView=saveTrip;
saveTrip=async function(){const t=state.trip;const result=await saveBeforeRouteView();if(t&&state.trip?.id===t.id&&routePlanId(state.trip)===routePlanId(t))routePlanAllowAutomatic(state.trip);return result};
function routePlanRemoteCurrent(t=state.trip){return !!t&&(!isShared(t)||routePlanId(account.trips.get(t.id)?.data)===routePlanId(t))}
async function routePlanEnsureRemoteActive(){
 const t=state.trip;if(!t||routePlanRemoteCurrent(t))return;
 if(!isTripAdmin(t))throw new Error('El admin debe guardar esta opción antes de modificar sus paradas en el servidor.');
 await routePlanSave(t);
}
// Store route coordinates once per complete trip, losslessly. ORS coordinates
// normally have at most 6 decimal places; higher precision uses a raw fallback.
function routePlanEncodeGeometry(points){
 for(const precision of [6,7,8,9]){
  const scale=10**precision;if(!points.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&Math.round(n*scale)/scale===n)))continue;
  let previous=[0,0],code='';
  for(const p of points)for(let k=0;k<2;k++){
   const n=Math.round(p[k]*scale),d=n-previous[k];previous[k]=n;let v=d<0?-2*d-1:2*d;
   while(v>=32){code+=String.fromCharCode(v%32+95);v=Math.floor(v/32)}code+=String.fromCharCode(v+63);
  }
  return {precision,code};
 }
 return {raw:points};
}
function routePlanDecodeGeometry(value){
 if(Array.isArray(value?.raw))return structuredClone(value.raw);
 if(typeof value?.code!=='string'||![6,7,8,9].includes(value.precision))return null;
 const result=[],previous=[0,0],scale=10**value.precision;let v=0,factor=1,k=0,row=[];
 for(const ch of value.code){const c=ch.charCodeAt(0)-63;if(c<0||c>63)return null;v+=(c%32)*factor;
  if(c>=32){factor*=32;if(factor>2**50)return null;continue}
  previous[k]+=v%2?-(v+1)/2:v/2;row.push(previous[k]/scale);k++;v=0;factor=1;if(k===2){result.push(row);row=[];k=0}
 }
 return k===0&&factor===1?result:null;
}
function routePlanRouteObjects(t){return [t,...(t.routePlans?.options||[]).map(o=>o.route).filter(Boolean)]}
function routePlanGeometryObjects(r){return [...(r.routeCache?.legs||[]),...(r.routeLegCache||[]),...Object.values(r.routeChoices||{}).map(c=>c?.route),r.routeCache].filter(Boolean)}
function routePlanPackTrip(t){
 const pool=[],keys=new Map();
 for(const r of routePlanRouteObjects(t)){
  // The flattened line is derived exactly from the ORS legs; do not send a third copy.
  if(r.routeCache?.provider==='ors'&&Array.isArray(r.routeCache.geometry)&&r.routeCache.legs?.length){
   const lines=r.routeCache.legs.flatMap(l=>(l.geometry||[]).map(p=>[p[1],p[0]]));
   if(ttSameGeometry(lines,r.routeCache.geometry)){delete r.routeCache.geometry;r.routeCache.geometryFromLegs=true}
  }
  for(const item of routePlanGeometryObjects(r)){
   if(!Array.isArray(item.geometry))continue;const encoded=routePlanEncodeGeometry(item.geometry),key=JSON.stringify(encoded);
   if(!keys.has(key)){keys.set(key,pool.length);pool.push(encoded)}
   item.geometryRef=keys.get(key);delete item.geometry;
  }
 }
 if(pool.length)t.routePlanGeometryPool=pool;return t;
}
function routePlanHydrateTrip(t){
 const pool=t?.routePlanGeometryPool;if(!Array.isArray(pool))return t;
 const decoded=pool.map(routePlanDecodeGeometry);
 for(const r of routePlanRouteObjects(t)){
  for(const item of routePlanGeometryObjects(r))if(Number.isInteger(item.geometryRef)){
   if(decoded[item.geometryRef])item.geometry=structuredClone(decoded[item.geometryRef]);delete item.geometryRef;
  }
  if(r.routeCache?.geometryFromLegs){r.routeCache.geometry=(r.routeCache.legs||[]).flatMap(l=>(l.geometry||[]).map(p=>[p[1],p[0]]));delete r.routeCache.geometryFromLegs}
 }
 delete t.routePlanGeometryPool;return t;
}
const cloudDataBeforeRoutePlans=cloudData;
cloudData=function(t){return routePlanPackTrip(cloudDataBeforeRoutePlans(t))};
// Alternatives belong to the selected car. The original A retains the previous common-leg behavior
// only with cars whose original plan is active; experimental plans never write into another car.
function routePlanCompatible(a,b){return !!a&&!!b&&(a.id===b.id||routePlanId(a)===ROUTE_PLAN_MAIN&&routePlanId(b)===ROUTE_PLAN_MAIN)}
function routePlanCarData(id,t=state.trip){return id===t?.id?t:state.trips.find(x=>x.id===id)||account.trips.get(id)?.data}
function routePlanEligibleCars(t=state.trip){return groupCars(t.id).filter(c=>{const car=routePlanCarData(c.trip_id,t);return c.trip_id===t.id||routePlanCompatible(t,car)&&routePlanRemoteCurrent(t)&&routePlanRemoteCurrent(car)})}
// Each plan has its own pending row and lifecycle. A group identifier is only
// used to find siblings for "all options"; it never propagates edits or acceptance.
function routePlanProposalGroup(s){return s.stop?.proposalGroupId||s.id}
function routePlanMissingCopies(t=state.trip){
 if(!t)return [];const known=new Set((account.suggestions||[]).map(s=>s.id));
 return (t.proposalCopySeeds||[]).filter(s=>!known.has(s.id));
}
function routePlanVisibleSuggestions(t=state.trip){
 return [...(account.suggestions||[]),...routePlanMissingCopies(t).map(s=>({...s,status:'pending',_pendingSync:true}))];
}
function routePlanProposalTwin(s,t,id=routePlanId(t)){
 const group=routePlanProposalGroup(s),view=id===routePlanId(t)?t:routePlanView(t,id);
 return routePlanVisibleSuggestions(view).find(p=>p.trip_id===t.id&&p.stop?.routePlanIndependent===true&&p.stop.routePlanId===id&&routePlanProposalGroup(p)===group);
}
function routePlanSuggestionMatches(s,t=state.trip){
 if(!s||!t||s.status!=='pending')return false;
 const source=s.stop?.routePlanId||ROUTE_PLAN_MAIN,id=routePlanId(t);
 if(s.stop?.routePlanIndependent===true){if(s.trip_id!==t.id||source!==id)return false}
 else if(!(s.trip_id===t.id||source===ROUTE_PLAN_MAIN)||routePlanProposalTwin(s,t,id))return false;
 return !(t.excludedProposalIds||[]).includes(s.id)&&!(t.stops||[]).some(stop=>stop.id===s.id||stop.sourceProposalId===s.id);
}
function routePlanSuggestionCars(s,t=state.trip){
 if(s.stop?.routePlanIndependent===true||routePlanEntries(t).length>1)return [{trip_id:t.id,group_id:tripGroup(t.id)}];
 return groupCars(s.trip_id).filter(c=>{const car=routePlanCarData(c.trip_id,t);return car&&routePlanSuggestionMatches(s,{...car,id:c.trip_id})&&routePlanCompatible(t,car)});
}
function routePlanView(t,id){
 if(id===routePlanId(t))return t;const entry=routePlanEntries(t).find(o=>o.id===id);if(!entry?.route)return null;
 return {...t,...entry.route,stops:entry.route.stops||[],excludedProposalIds:entry.route.excludedProposalIds||[],proposalCopySeeds:entry.route.proposalCopySeeds||[],routePlans:{...t.routePlans,activeId:id,options:routePlanEntries(t).map(o=>o.id===routePlanId(t)?{...o,route:{stops:t.stops}}:o)}};
}
async function routePlanProposalUUID(group,trip,id){
 const bytes=Uint8Array.from(group+'|'+trip+'|'+id,c=>c.charCodeAt(0)),digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));digest[6]=(digest[6]&15)|80;digest[8]=(digest[8]&63)|128;
 const hex=Array.from(digest.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('');return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}
async function routePlanProposalRow(s,t,id,group=routePlanProposalGroup(s)){
 const view=routePlanView(t,id);if(!view)throw new Error('La opción ya no está disponible.');
 const stop=structuredClone(routePlanProposalForView(s,view).stop);
 return {id:await routePlanProposalUUID(group,t.id,id),trip_id:t.id,created_by:account.user.id,reason:s.reason,estimated_cost:s.estimated_cost,stop:{...stop,routePlanId:id,routePlanIndependent:true,proposalGroupId:group,sourceAuthorId:s.stop.sourceAuthorId||s.created_by||account.user.id}};
}
async function routePlanRefreshSuggestions(ids){
 const actor=account.user?.id;if(!actor)return [];
 const wanted=ids?[...new Set(ids)]:null,rows=[],cars=state.trip?groupCars(state.trip.id).map(c=>c.trip_id):[];
 if(wanted){
  for(let i=0;i<wanted.length;i+=20)rows.push(...await checked(account.client.from('tt_suggestions').select('*').in('id',wanted.slice(i,i+20))));
 }else{
  if(!cars.length)return [];
  rows.push(...await checked(account.client.from('tt_suggestions').select('*').in('trip_id',cars).order('created_at')));
 }
 if(account.user?.id===actor){
  const targeted=new Set(wanted||cars);
  account.suggestions=[...(account.suggestions||[]).filter(s=>!targeted.has(wanted?s.id:s.trip_id)),...rows];
 }
 return rows;
}
async function routePlanInsertProposals(rows){
 if(!rows.length)return [];
 // Deterministic IDs make a retry safe even if a network response was lost.
 // Limit both writes and reads to the actual copies, rather than re-reading all history.
 const known=new Set((account.suggestions||[]).map(s=>s.id)),missing=rows.filter(s=>!known.has(s.id));
 for(let i=0;i<missing.length;i+=10){
  const batch=missing.slice(i,i+10);
  await checked(account.client.from('tt_suggestions').upsert(batch,{onConflict:'id',ignoreDuplicates:true}));
  const fetched=await routePlanRefreshSuggestions(batch.map(s=>s.id));
  if(fetched.length!==batch.length)throw new Error('No se pudieron confirmar todas las propuestas.');
 }
 return rows;
}
async function routePlanCreateSuggestion(t,stop,reason,cost,group=uid()){
 const ids=routePlanEntries(t).map(o=>o.id);
 if(ids.length===1)return routePlanInsertProposals([{id:group,trip_id:t.id,created_by:account.user.id,reason,estimated_cost:cost,stop}]);
 const source={id:group,trip_id:t.id,created_by:account.user.id,stop,reason,estimated_cost:cost};
 return routePlanInsertProposals(await Promise.all(ids.map(id=>routePlanProposalRow(source,t,id,group))));
}
async function routePlanForkLegacy(s,t=state.trip){
 if(s.stop?.routePlanIndependent===true||routePlanEntries(t).length<2)return s;
 // Legacy v74 had a shared row. Keep the original in its own plan (retaining
 // its votes/packing), and materialize copies BEFORE any mutating action.
 const origin=s.stop?.routePlanId||ROUTE_PLAN_MAIN,rows=[];
 for(const option of routePlanEntries(t)){
  const view=routePlanView(t,option.id);
  if(!view||s.trip_id===t.id&&option.id===origin||!routePlanSuggestionMatches(s,view))continue;
  rows.push(await routePlanProposalRow(s,t,option.id));
 }
 await routePlanInsertProposals(rows);
 return routePlanProposalTwin(s,t)||s;
}
async function routePlanDuplicateProposals(source,next){
 if(!isShared(source))return;
 const proposals=routePlanVisibleSuggestions(source).filter(s=>tripGroup(s.trip_id)===tripGroup(source.id)&&routePlanSuggestionMatches(s,source));
 const id=routePlanId(next),rows=[];
 for(const s of proposals)rows.push(await routePlanProposalRow(routePlanProposalForView(s,source),next,id));
 next.proposalCopySeeds=rows;
}
const routePlanCopyJobs=new Map(),routePlanCopyFailures=new Map();
async function routePlanRecoverCopies(t){
 if(!t||!isShared(t)||!isTripAdmin(t)||!account.user)return false;
 const key=t.id+'|'+routePlanId(t),missing=routePlanMissingCopies(t);
 if(!missing.length)return true;if(routePlanCopyJobs.has(key))return routePlanCopyJobs.get(key);
 routePlanCopyFailures.delete(key);
 const task=(async()=>{
  try{await routePlanInsertProposals(missing);return true}
  catch(error){routePlanCopyFailures.set(key,routePlanErrorText(error,'sincronizar las propuestas'));return false}
  finally{routePlanCopyJobs.delete(key);if(state.trip?.id===t.id&&routePlanId(state.trip)===routePlanId(t))render()}
 })();
 routePlanCopyJobs.set(key,task);return task;
}
function routePlanSyncNotice(t=state.trip){
 const missing=routePlanMissingCopies(t);if(!missing.length)return '';
 const key=t.id+'|'+routePlanId(t),error=routePlanCopyFailures.get(key);
 return '<div class="notice route-plan-sync" role="status"><span>'+esc(missing.length+' propuesta'+(missing.length===1?'':'s')+' pendiente'+(missing.length===1?'':'s')+' de sincronizar.')+'</span>'+(error?'<p class="small muted">'+esc(error)+'</p>':'')+(isTripAdmin(t)?'<button type="button" class="mini-btn" data-act="sync-route-proposals" '+(routePlanCopyJobs.has(key)?'disabled':'')+'>'+(routePlanCopyJobs.has(key)?'Sincronizando…':'Sincronizar propuestas')+'</button>':'')+'</div>';
}
function routePlanStopAliases(stop){return [stop?.id,...(stop?.routePlanSourceIds||[])].filter(Boolean)}
function routePlanProposalForView(s,t=state.trip){
 const id=s.stop?.insertAfter;if(!id||!t)return s;
 if(t.stops.some(stop=>stop.id===id))return s;
 const all=[...t.stops,...routePlanEntries(t).flatMap(o=>o.route?.stops||[])],source=all.find(stop=>stop.id===id);
 const aliases=new Set([id,...routePlanStopAliases(source)]);let target=t.stops.find(stop=>routePlanStopAliases(stop).some(x=>aliases.has(x)));
 // Earlier alternatives had no lineage IDs. Recover unambiguous corresponding stops.
 if(!target&&source){const matches=t.stops.filter(stop=>stop.name===source.name&&stop.type===source.type&&Number(stop.lat)===Number(source.lat)&&Number(stop.lng)===Number(source.lng));if(matches.length===1)target=matches[0]}
 return {...s,stop:{...s.stop,insertAfter:target?.id||null}};
}
function routePlanExcludeProposal(t,id){
 t.excludedProposalIds=[...new Set([...(t.excludedProposalIds||[]),id])];return true;
}
function routePlanFindStoredStop(id,t=state.trip){for(const option of routePlanEntries(t)){const stop=option.route?.stops?.find(s=>s.id===id);if(stop)return {stop,option}}return null}
function routePlanRemapKey(key,ids){try{const pair=JSON.parse(key);return Array.isArray(pair)&&pair.length===2&&ids.has(pair[0])&&ids.has(pair[1])?JSON.stringify(pair.map(id=>ids.get(id))):null}catch{return null}}
function routePlanRemapLegs(legs,ids){return (legs||[]).flatMap(leg=>{const key=routePlanRemapKey(leg.legKey,ids);return key?[{...structuredClone(leg),legKey:key}]:[]})}
function routePlanDuplicate(t){
 const p=ensureRoutePlanState(t),source=t.stops||[],id=uid(),copy={};
 for(const k of ROUTE_PLAN_FIELDS)if(!['stops','routeCache','routeLegCache','proposalCopySeeds'].includes(k)&&Object.hasOwn(t,k))copy[k]=structuredClone(t[k]);
 let index=p.options.length,name='Opción '+routePlanLetter(index);while(p.options.some(o=>o.name.toLocaleLowerCase()===name.toLocaleLowerCase()))name='Opción '+routePlanLetter(++index);
 const ids=new Map(source.map(s=>[s.id,uid()]));
 // Capture the effective shared A->B policy before isolating this route from the other cars.
 const pairs=source.slice(1).map((to,i)=>{const from=source[i];return {from,to,policy:ttEffectivePolicy(t,from,to),leg:savedRouteLeg(t,from,to)||ttSharedReusable(t,from,to)}});
 copy.stops=source.map(s=>{const next=structuredClone(s);next.id=ids.get(s.id);next.routePlanSourceIds=[...new Set(routePlanStopAliases(s))];if(s.proposalId)next.sourceProposalId=s.proposalId;if(account.suggestions?.some(proposal=>proposal.id===s.id))next.sourceProposalId=s.id;if(s.insertAfter)next.insertAfter=ids.get(s.insertAfter)||null;if(Object.hasOwn(next,'routePlanId'))next.routePlanId=id;delete next.proposalId;delete next._preview;delete next._previewLeg;delete next._previewPrevious;return next});
 const options=copy.tollOptions||{},remapped={};for(const [key,value] of Object.entries(options.legs||{})){const k=routePlanRemapKey(key,ids);if(k)remapped[k]=value}options.legs=remapped;copy.tollOptions=options;
 copy.routeChoices=copy.routeChoices||{};
 const keyFor=({from,to})=>ttPairKey(from,to,routeProfile(t));
 for(const pair of pairs)if(pair.policy.choice)copy.routeChoices[keyFor(pair)]=structuredClone(pair.policy.choice);
 // If the original's default came from another car, preserve the effective permission in the copy.
 if(pairs.some(pair=>!pair.policy.choice&&baseTollAllowed(t,pair.from,pair.to)!==pair.policy.allowed)){
  options.mode='custom';options.legs=Object.fromEntries(pairs.map(pair=>[JSON.stringify([ids.get(pair.from.id),ids.get(pair.to.id)]),pair.policy.allowed]));
 }
 // An inherited motorway policy may differ by shared leg. Pin its known geometry if needed.
 for(const pair of pairs)if(!pair.policy.choice&&pair.policy.motorways!==(options.avoidMotorways===true)&&ttValidLeg(pair.leg)){
  const route=structuredClone(pair.leg);delete route.token;delete route.tripId;delete route.requestKey;delete route.legKey;
  copy.routeChoices[keyFor(pair)]={id:uid(),selectedAt:Date.now(),kind:pair.policy.allowed?'fast':'free',allowed:pair.policy.allowed,motorways:pair.policy.motorways,alternatives:false,route};
 }
 // Copy each distinct usable leg just once, without cloning the flattened geometry first.
 const seen=new Set(),legs=[...pairs.map(x=>x.leg).filter(Boolean),...(t.routeCache?.legs||[]),...(t.routeLegCache||[])].filter(leg=>{if(!leg)return false;const key=leg.legKey+'|'+leg.requestKey;if(seen.has(key))return false;seen.add(key);return true});
 copy.routeLegCache=routePlanRemapLegs(legs,ids);
 // Foreign leg tokens may not be reused, even when the path is identical.
 for(const leg of copy.routeLegCache)if(leg.tripId&&leg.tripId!==t.id){delete leg.token;delete leg.tripId}
 copy.routeCache=null;
 routePlanStash(t);p.options.push({id,name});for(const k of ROUTE_PLAN_FIELDS){if(Object.hasOwn(copy,k))t[k]=copy[k];else delete t[k]}p.activeId=id;
 // Only reuse matching A->B geometry; never relabel outdated or incompatible legs as fresh.
 const cache=ttBuildStoredCache(t);if(cache){t.routeCache=cache;t.routeLegCache=cache.legs;cache.legs.forEach((leg,i)=>{t.stops[i+1].routeKmFromPrevious=leg.distanceKm;t.stops[i+1].routeDurationFromPrevious=leg.durationSec})}
 else for(let i=1;i<t.stops.length;i++){const leg=savedRouteLeg(t,t.stops[i-1],t.stops[i]);t.stops[i].routeKmFromPrevious=leg?.distanceKm||0;t.stops[i].routeDurationFromPrevious=leg?.durationSec||0}
 applyRouteTimings(t);return id;
}
// Keeping A's original signature avoids invalidating every existing route cache on migration.
const signatureBeforePlans=routeSignature;
routeSignature=function(t=state.trip){const base=signatureBeforePlans(t),id=routePlanId(t);return id===ROUTE_PLAN_MAIN?base:base+'|plan:'+id};
function routePlanBar(t=state.trip){
 const entries=routePlanEntries(t),active=routePlanId(t),admin=isTripAdmin(t);
 const pencil='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 5 5 5M4 20l5-1 12-12a2.1 2.1 0 0 0-5-5L4 14z"/></svg>';
 const copy='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
 return `<div class="route-plan-bar" role="group" aria-label="Opciones de itinerario"><div class="route-plan-controls"><select id="route-plan-select" aria-label="Opción de itinerario" title="${esc(routePlanName(t))}" ${admin?'':'disabled'}>${entries.map(o=>`<option value="${esc(o.id)}" ${o.id===active?'selected':''}>${esc(o.name)}</option>`).join('')}</select>${admin?`<button type="button" class="mini-btn route-plan-rename" data-act="rename-route-plan" title="Cambiar nombre" aria-label="Cambiar nombre de la opción">${pencil}</button><button type="button" class="mini-btn route-plan-copy" data-act="duplicate-route-plan" title="Duplicar opción activa" aria-label="Duplicar opción activa">${copy}</button>`:''}</div></div>`;
}
const routePanelBeforePlans=routePanel;
routePanel=function(){return routePanelBeforePlans().replace('<div class="section-title route-heading"><div><h2>Ruta</h2><p>Cada distancia pertenece al tramo desde la parada anterior.</p></div>','<div class="section-title route-heading"><div class="route-heading-main"><h2>Ruta</h2>'+routePlanBar()+'</div>').replace('<div id="routeStops">',routePlanSyncNotice()+'<div id="routeStops">')};
const itineraryPanelBeforePlans=itineraryPanel;
itineraryPanel=function(){return itineraryPanelBeforePlans().replace('<section class="card card-pad">','<section class="card card-pad">'+routePlanBar())};
const heroBeforePlans=hero;
hero=function(){const html=heroBeforePlans();return routePlanEntries().length>1?html.replace('<div class="row wrap">','<div class="row wrap"><span class="pill route-plan-current">'+esc(routePlanName())+'</span>'):html};
// A plan-only change needs a single revision-checked write, not a reload of every
// trip, expense, car, suggestion, vote, and packing catalog in the account.
async function routePlanSave(next){
 if(!isShared(next)||participantAccounts(next.people||[]).length)return saveTrip();
 const remote=account.trips.get(next.id),actor=account.user?.id;
 sortStopsBySchedule(next);applyRouteTimings(next);
 const data=cloudData(next);
 const revision=await checked(account.client.rpc('tt_save_trip',{t:next.id,expected_revision:remote.revision,trip_data:data,expenses:[],removed_ids:[]}));
 if(account.user?.id!==actor)return;
 account.trips.set(next.id,{...remote,data:routePlanHydrateTrip(structuredClone(data)),revision});
 const saved={...next,expenses:structuredClone(remote.expenses||[]),attachmentIds:[]};routePlanRemember(saved);
 if(state.trip===next)state.trip=saved;
 state.trips=state.trips.map(t=>t.id===next.id?structuredClone(saved):t);
}
async function routePlanCommit(change,{copyProposals=false}={}){
 const current=state.trip,actor=account.user?.id,active=routePlanId(current);if(!current||!isTripAdmin(current)||account.busy)return false;
 let success=false;
 const controls=$$('.route-plan-controls button,.route-plan-controls select');controls.forEach(b=>{b.disabled=true;b.setAttribute?.('aria-busy','true')});
 await accountTask(null,async()=>{
  // Only wait for a write already in progress, not an ORS request/preview. Requests
  // on the old object cannot save after the active trip is replaced.
  const pending=routeSaveRequests.get(current.id);
  if(pending)await pending;
  const before=state.trip;if(!before||before.id!==current.id||account.user?.id!==actor||routePlanId(before)!==active||!isTripAdmin(before))throw new Error('El viaje ha cambiado. Vuelve a seleccionar la opción.');
  const next=structuredClone(before);if(await change(next,before)===false)return;
  try{state.trip=next;await routePlanSave(next);routePlanRemember(next);if(copyProposals)routePlanPauseAutomatic(state.trip);success=true;closeModal();if(typeof routeWorkspaceState!=='undefined')routeWorkspaceState.day='all';render();if(copyProposals)await routePlanRecoverCopies(state.trip)}
  catch(error){if(state.trip===next)state.trip=before;render();throw error}
 });
 controls.forEach(b=>{b.disabled=false;b.removeAttribute?.('aria-busy')});return success;
}
async function routePlanRejectOne(s){
 const target=await routePlanForkLegacy(s);await reviewSuggestionCars(target,false);await routePlanRefreshSuggestions([target.id]);clearPackingCatalog();closeModal();render();
}
function routePlanRemoveProposal(s){
 const a=modal('Descartar propuesta','<p>'+esc(s.stop.name)+'</p><p class="small muted">¿En qué opciones quieres descartar esta propuesta?</p>',[{id:'cancel',label:'Cancelar'},{id:'one',label:'Solo '+routePlanName(),class:'primary'},{id:'all',label:'Todas las opciones',class:'danger'}],'Propuesta');
 a.cancel.onclick=closeModal;
 a.one.onclick=()=>accountTask(a.one,()=>routePlanRejectOne(s));
 a.all.onclick=()=>accountTask(a.all,async()=>{
  if(!confirm('¿Descartar esta propuesta de todas las opciones de este coche? Las paradas ya aceptadas no se eliminarán.'))return;
  const t=state.trip,group=routePlanProposalGroup(s);await routePlanForkLegacy(s,t);
  const siblings=(account.suggestions||[]).filter(p=>p.status==='pending'&&p.trip_id===t.id&&routePlanProposalGroup(p)===group);
  for(const p of siblings)await reviewSuggestionCars(p,false);
  await routePlanRefreshSuggestions(siblings.map(p=>p.id));clearPackingCatalog();closeModal();render();
 });
}
function renameRoutePlan(){
 if(!isTripAdmin())return;const id=routePlanId(),a=modal('Nombre de la opción','<div class="field"><label for="route-plan-name">Nombre</label><input id="route-plan-name" maxlength="60" value="'+esc(routePlanName())+'" required></div>',[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}],'Ruta');
 a.cancel.onclick=closeModal;a.save.onclick=()=>{const name=$('#route-plan-name').value.trim();if(!name||name.length>60)return alert('Introduce un nombre de hasta 60 caracteres.');return routePlanCommit(t=>{if(routePlanId(t)!==id)throw new Error('La opción ha cambiado.');const p=ensureRoutePlanState(t);if(p.options.some(o=>o.id!==id&&o.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw new Error('Ya existe una opción con ese nombre.');p.options.find(o=>o.id===id).name=name;return true})};
}
const bindBeforeRoutePlans=bindCommon;
bindCommon=function(){bindBeforeRoutePlans();const select=$('#route-plan-select');if(select)select.onchange=async()=>{const target=select.value;const changed=routePlanSwitch(target);if(!changed&&select.isConnected){select.value=routePlanId();select.disabled=!isTripAdmin()}}};
const actionBeforeRoutePlans=handleAction;
handleAction=async function(d){
 if(d.act==='duplicate-route-plan')return routePlanCommit(async(t,before)=>{routePlanDuplicate(t);await routePlanDuplicateProposals(before,t);return true},{copyProposals:true});
 if(d.act==='rename-route-plan')return renameRoutePlan();
 if(d.act==='sync-route-proposals')return accountTask(null,async()=>{const t=state.trip;const job=routePlanRecoverCopies(t);render();await job});
 if(d.id&&routePlanMissingCopies().some(p=>p.id===d.id)&&['final-suggestion','plan-suggestion','edit-proposal','vote-suggestion','proposal-packing'].includes(d.act))return;
 if(['final-suggestion','plan-suggestion','edit-proposal'].includes(d.act)){
  const s=pendingSuggestions().find(p=>p.id===d.id);if(!s)return actionBeforeRoutePlans(d);
  if(d.act==='final-suggestion'&&d.choice==='no'&&isTripAdmin()&&routePlanEntries().length>1)return routePlanRemoveProposal(s);
  // Fork old proposals before editing, assigning a day or accepting. New rows
  // are already independent. Never mutate the original from a different plan.
  if((d.act==='edit-proposal'&&s.created_by===account.user?.id)||(isTripAdmin()&&d.act!=='edit-proposal')){
   let target=null;await accountTask(null,async()=>{
    const copy=await routePlanForkLegacy(s);
    if(d.act==='final-suggestion'&&d.choice==='yes'&&proposalHasDay(copy))await routePlanEnsureRemoteActive();target=copy;
   });if(!target)return;
   if(d.act==='final-suggestion'&&d.choice==='yes'&&(target.stop?.routePlanIndependent||routePlanEntries().length>1))tripCars.targets.set(target.id,new Set([state.trip.id]));
   return actionBeforeRoutePlans({...d,id:target.id});
  }
 }
 return actionBeforeRoutePlans(d);
};
