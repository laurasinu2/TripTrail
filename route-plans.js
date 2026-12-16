// Full itinerary alternatives. The active plan stays in the ordinary trip route fields so
// existing stop, map, schedule, expense and sharing flows continue to work unchanged.
const ROUTE_PLAN_MAIN='main';
const ROUTE_PLAN_FIELDS=['stops','startDate','endDate','stopOrder','timelineVersion','dayStartTimes','tollOptions','routeChoices','routeCache','routeLegCache'];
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
// Alternatives belong to the selected car. The original A retains the previous common-leg behavior
// only with cars whose original plan is active; experimental plans never write into another car.
function routePlanCompatible(a,b){return !!a&&!!b&&(a.id===b.id||routePlanId(a)===ROUTE_PLAN_MAIN&&routePlanId(b)===ROUTE_PLAN_MAIN)}
function routePlanCarData(id,t=state.trip){return id===t?.id?t:state.trips.find(x=>x.id===id)||account.trips.get(id)?.data}
function routePlanEligibleCars(t=state.trip){return groupCars(t.id).filter(c=>c.trip_id===t.id||routePlanCompatible(t,routePlanCarData(c.trip_id,t)))}
function routePlanSuggestionMatches(s,t=state.trip){const id=s?.stop?.routePlanId||ROUTE_PLAN_MAIN;return id===routePlanId(t)&&(id===ROUTE_PLAN_MAIN||s.trip_id===t.id)}
function routePlanSuggestionCars(s,t=state.trip){return groupCars(s.trip_id).filter(c=>{const car=routePlanCarData(c.trip_id,t);return car&&routePlanSuggestionMatches(s,{...car,id:c.trip_id})})}
function routePlanFindStoredStop(id,t=state.trip){for(const option of routePlanEntries(t)){const stop=option.route?.stops?.find(s=>s.id===id);if(stop)return {stop,option}}return null}
function routePlanRemapKey(key,ids){try{const pair=JSON.parse(key);return Array.isArray(pair)&&pair.length===2&&ids.has(pair[0])&&ids.has(pair[1])?JSON.stringify(pair.map(id=>ids.get(id))):null}catch{return null}}
function routePlanRemapLegs(legs,ids){return (legs||[]).flatMap(leg=>{const key=routePlanRemapKey(leg.legKey,ids);return key?[{...structuredClone(leg),legKey:key}]:[]})}
function routePlanDuplicate(t){
 const p=ensureRoutePlanState(t),source=t.stops||[],id=uid(),copy=routePlanCapture(t);
 let index=p.options.length,name='Opción '+routePlanLetter(index);while(p.options.some(o=>o.name.toLocaleLowerCase()===name.toLocaleLowerCase()))name='Opción '+routePlanLetter(++index);
 const ids=new Map(source.map(s=>[s.id,uid()]));
 // Capture the effective shared A->B policy before isolating this route from the other cars.
 const pairs=source.slice(1).map((to,i)=>{const from=source[i];return {from,to,policy:ttEffectivePolicy(t,from,to),leg:savedRouteLeg(t,from,to)||ttSharedReusable(t,from,to)}});
 copy.stops=source.map(s=>{const next=structuredClone(s);next.id=ids.get(s.id);if(s.insertAfter)next.insertAfter=ids.get(s.insertAfter)||null;if(Object.hasOwn(next,'routePlanId'))next.routePlanId=id;delete next.proposalId;delete next._preview;delete next._previewLeg;delete next._previewPrevious;return next});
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
 copy.routeLegCache=routePlanRemapLegs([...(t.routeCache?.legs||[]),...(t.routeLegCache||[]),...pairs.map(x=>x.leg).filter(Boolean)],ids);
 // Foreign leg tokens may not be reused, even when the path is identical.
 for(const leg of copy.routeLegCache)if(leg.tripId&&leg.tripId!==t.id){delete leg.token;delete leg.tripId}
 copy.routeCache=null;
 routePlanStash(t);p.options.push({id,name,route:copy});routePlanActivate(t,id);
 // Only reuse matching A->B geometry; never relabel outdated or incompatible legs as fresh.
 const cache=ttBuildStoredCache(t);if(cache){t.routeCache=cache;t.routeLegCache=cache.legs;cache.legs.forEach((leg,i)=>{t.stops[i+1].routeKmFromPrevious=leg.distanceKm;t.stops[i+1].routeDurationFromPrevious=leg.durationSec})}
 else for(let i=1;i<t.stops.length;i++){const leg=savedRouteLeg(t,t.stops[i-1],t.stops[i]);t.stops[i].routeKmFromPrevious=leg?.distanceKm||0;t.stops[i].routeDurationFromPrevious=leg?.durationSec||0}
 applyRouteTimings(t);return id;
}
// Keeping A's original signature avoids invalidating every existing route cache on migration.
const signatureBeforePlans=routeSignature;
routeSignature=function(t=state.trip){const base=signatureBeforePlans(t),id=routePlanId(t);return id===ROUTE_PLAN_MAIN?base:base+'|plan:'+id};
function routePlanBar(t=state.trip){
 const entries=routePlanEntries(t),active=routePlanId(t),admin=isTripAdmin(t),multiple=typeof groupCars==='function'&&groupCars(t.id).length>1;
 return `<section class="route-plan-bar" aria-label="Opciones de itinerario"><div class="route-plan-head"><label for="route-plan-select">${multiple?'Opciones de este coche':'Opciones de ruta'}</label><span class="small muted">${entries.length} ${entries.length===1?'opción':'opciones'}</span></div><div class="route-plan-controls"><select id="route-plan-select" aria-label="Opción de itinerario" ${admin?'':'disabled'}>${entries.map(o=>{const stops=o.id===active?t.stops:o.route?.stops||[];return `<option value="${esc(o.id)}" ${o.id===active?'selected':''}>${esc(o.name)} · ${stops.length} ${stops.length===1?'parada':'paradas'}</option>`}).join('')}</select>${admin?'<button type="button" class="mini-btn route-plan-rename" data-act="rename-route-plan" title="Cambiar nombre" aria-label="Cambiar nombre de la opción">✎</button><button type="button" class="btn route-plan-copy" data-act="duplicate-route-plan" title="Duplicar opción activa">＋ Duplicar</button>':''}</div></section>`;
}
const routePanelBeforePlans=routePanel;
routePanel=function(){return routePanelBeforePlans().replace('<div id="routeStops">',routePlanBar()+'<div id="routeStops">')};
const itineraryPanelBeforePlans=itineraryPanel;
itineraryPanel=function(){return itineraryPanelBeforePlans().replace('<section class="card card-pad">','<section class="card card-pad">'+routePlanBar())};
const heroBeforePlans=hero;
hero=function(){const html=heroBeforePlans();return routePlanEntries().length>1?html.replace('<div class="row wrap">','<div class="row wrap"><span class="pill route-plan-current">'+esc(routePlanName())+'</span>'):html};
async function routePlanCommit(change){
 const current=state.trip,actor=account.user?.id,active=routePlanId(current);if(!current||!isTripAdmin(current)||account.busy)return false;
 let success=false;
 await accountTask(null,async()=>{
  // Wait for an already-running route write before replacing the active trip object.
  const pending=[...routeRequests.entries()].filter(([key])=>key.startsWith(current.id+'|')).map(([,job])=>job);
  if(pending.length)await Promise.allSettled(pending);
  const before=state.trip;if(!before||before.id!==current.id||account.user?.id!==actor||routePlanId(before)!==active||!isTripAdmin(before))throw new Error('El viaje ha cambiado. Vuelve a seleccionar la opción.');
  const next=structuredClone(before);if(change(next)===false)return;
  try{state.trip=next;await saveTrip();success=true;closeModal();if(typeof routeWorkspaceState!=='undefined')routeWorkspaceState.day='all';render()}
  catch(error){if(state.trip===next)state.trip=before;render();throw error}
 });return success;
}
function renameRoutePlan(){
 if(!isTripAdmin())return;const id=routePlanId(),a=modal('Nombre de la opción','<div class="field"><label for="route-plan-name">Nombre</label><input id="route-plan-name" maxlength="60" value="'+esc(routePlanName())+'" required></div>',[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}],'Ruta');
 a.cancel.onclick=closeModal;a.save.onclick=()=>{const name=$('#route-plan-name').value.trim();if(!name||name.length>60)return alert('Introduce un nombre de hasta 60 caracteres.');return routePlanCommit(t=>{if(routePlanId(t)!==id)throw new Error('La opción ha cambiado.');const p=ensureRoutePlanState(t);if(p.options.some(o=>o.id!==id&&o.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw new Error('Ya existe una opción con ese nombre.');p.options.find(o=>o.id===id).name=name;return true})};
}
const bindBeforeRoutePlans=bindCommon;
bindCommon=function(){bindBeforeRoutePlans();const select=$('#route-plan-select');if(select)select.onchange=async()=>{const target=select.value;select.disabled=true;const changed=await routePlanCommit(t=>routePlanActivate(t,target));if(!changed&&select.isConnected){select.value=routePlanId();select.disabled=!isTripAdmin()}}};
const actionBeforeRoutePlans=handleAction;
handleAction=async function(d){
 if(d.act==='duplicate-route-plan')return routePlanCommit(t=>{routePlanDuplicate(t);return true});
 if(d.act==='rename-route-plan')return renameRoutePlan();
 return actionBeforeRoutePlans(d);
};
