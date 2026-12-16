// Route geometry stays separate from cached OSM tariff data.
const routeRequests=new Map(),routeQuotes=new Map(),routeSaveRequests=new Map();let usageAdmin=false;const tollMapMarkers=[];
const routeRequestControllers=new Map();
function routeAbortForPlan(t){const plan=typeof routePlanId==='function'?routePlanId(t):'main';for(const job of routeRequestControllers.values())if(job.tripId===t.id&&job.plan===plan)job.controller.abort()}
async function travelAPI(action,details={},signal){
 if(!account.client||!account.user)throw new Error('Inicia sesi\u00f3n para usar los servicios de rutas y b\u00fasqueda.');
 const {data,error}=await account.client.functions.invoke('travel-api',{body:{action,...details},signal});
 if(signal?.aborted)throw new DOMException('Search cancelled','AbortError');
 if(error){let payload;try{payload=await error.context?.json()}catch{}const failure=new Error(payload?.message||'El servicio de viajes no est\u00e1 disponible.');failure.code=payload?.code;failure.status=error.context?.status;throw failure;}
 if(data?.message&&data.error)throw new Error(data.message);return data;
}
function tollMode(t=state.trip){return ['avoid','all','custom'].includes(t?.tollOptions?.mode)?t.tollOptions.mode:'avoid'}
function tollLegKey(from,to){return JSON.stringify([from.id,to.id])}
function baseTollAllowed(t,from,to){return tollMode(t)==='all'||tollMode(t)==='custom'&&t.tollOptions?.legs?.[tollLegKey(from,to)]===true}
function tollAllowed(t,from,to){return typeof ttEffectivePolicy==='function'?ttEffectivePolicy(t,from,to).allowed:baseTollAllowed(t,from,to)}
function routeProfile(t=state.trip){return ['driving-car','foot-walking','cycling-regular'].includes(t?.tollOptions?.profile)?t.tollOptions.profile:'driving-car'}
const signatureWithoutOptions=routeSignature;
routeSignature=function(t=state.trip){return signatureWithoutOptions(t)+'|'+JSON.stringify({engine:'ors-v2',profile:routeProfile(t),mode:tollMode(t),motorways:t?.tollOptions?.avoidMotorways===true,legs:(t?.stops||[]).slice(1).map((to,i)=>[tollLegKey(t.stops[i],to),tollAllowed(t,t.stops[i],to),...(typeof ttEffectivePolicy==='function'?[ttEffectivePolicy(t,t.stops[i],to).motorways,ttEffectivePolicy(t,t.stops[i],to).choice?.id||null]:[])])})};
function stripOldPricing(t){if(t?.routeCache&&(t.routeCache.provider!=='ors'||t.routeCache.tolls||t.routeCache.passes))t.routeCache=null;return t}
fetchRoadRoute=async function(t=state.trip,{force=false,localOnly=false,allowNetwork=false,persist=false}={}){
 sortStopsBySchedule(t);stripOldPricing(t);if((t?.stops||[]).length<2)return null;
 const signature=routeSignature(t);if(!force&&t.routeCache?.signature===signature&&t.routeCache.geometry?.length>1&&(typeof ttCacheAligned!=='function'||ttCacheAligned(t))){if(typeof applyRouteTimings==='function')applyRouteTimings(t);return t.routeCache;}
 if(localOnly||(!force&&!allowNetwork&&typeof routePlanIsPaused==='function'&&routePlanIsPaused(t))){
  const cached=typeof ttBuildStoredCache==='function'?ttBuildStoredCache(t):null;
  if(!cached)return null;t.routeCache=cached;t.routeLegCache=cached.legs;cached.legs.forEach((leg,i)=>{t.stops[i+1].routeKmFromPrevious=leg.distanceKm;t.stops[i+1].routeDurationFromPrevious=leg.durationSec});if(typeof applyRouteTimings==='function')applyRouteTimings(t);return cached;
 }
 const key=t.id+'|'+signature;if(routeRequests.has(key)){const cache=await routeRequests.get(key);if(cache&&routeSignature(t)===signature){t.routeCache=structuredClone(cache);t.routeLegCache=t.routeCache.legs;t.routeCache.legs.forEach((leg,i)=>{t.stops[i+1].routeKmFromPrevious=leg.distanceKm;t.stops[i+1].routeDurationFromPrevious=leg.durationSec});if(typeof applyRouteTimings==='function')applyRouteTimings(t)}return cache;}
 const controller=typeof AbortController==='function'?new AbortController():null;
 if(controller)routeRequestControllers.set(key,{controller,tripId:t.id,plan:typeof routePlanId==='function'?routePlanId(t):'main'});
 const task=(async()=>{
  const stops=structuredClone(t.stops),legs=[],actor=account.user?.id;
  const requestKey=i=>ttRequestKey(t,stops[i-1],stops[i]);
  const reusable=i=>ttSharedReusable(t,stops[i-1],stops[i])||(!force?[...(t.routeCache?.legs||[]),...(t.routeLegCache||[])].find(l=>ttRequestMatches(l,t,stops[i-1],stops[i])):null);
  // Batch adjacent legs with the same policy into one ORS multi-stop request.
  for(let i=1;i<stops.length;){
   if(controller?.signal.aborted||routeSignature(t)!==signature||account.user?.id!==actor)return null;
   const existing=reusable(i);if(existing){legs.push({...existing,legKey:tollLegKey(stops[i-1],stops[i])});i++;continue}
   const policy=ttEffectivePolicy(t,stops[i-1],stops[i]),allowed=policy.allowed;let end=i;
   while(!ttHasCommonLeg(t,stops[i-1],stops[i])&&end+1<stops.length&&end-i<48&&!ttHasCommonLeg(t,stops[end],stops[end+1])&&!reusable(end+1)&&tollAllowed(t,stops[end],stops[end+1])===allowed&&ttEffectivePolicy(t,stops[end],stops[end+1]).motorways===policy.motorways)end++;
   const data=await travelAPI('route',{tripId:t.id,coordinates:stops.slice(i-1,end+1).map(s=>[Number(s.lng),Number(s.lat)]),profile:routeProfile(t),avoidTolls:!allowed,avoidMotorways:policy.motorways},controller?.signal);
   const returned=data.routes[0].legs||[data.routes[0]];if(returned.length!==end-i+1)throw new Error('ORS no devolvi\u00f3 todos los tramos.');
   returned.forEach((leg,j)=>legs.push({...leg,legKey:tollLegKey(stops[i+j-1],stops[i+j]),requestKey:requestKey(i+j)}));i=end+1;
  }
  if(controller?.signal.aborted||account.user?.id!==actor)return null;
  if(routeSignature(t)!==signature)return null;
  const cache={provider:'ors',signature,geometry:legs.flatMap(l=>l.geometry.map(([lng,lat])=>[lat,lng])),legs,distanceKm:legs.reduce((s,l)=>s+l.distanceKm,0),durationSec:legs.reduce((s,l)=>s+l.durationSec,0),hasTolls:legs.some(l=>l.hasTolls),confirmedTollFree:legs.every(l=>l.confirmedTollFree),updatedAt:Date.now()};
  t.routeCache=cache;t.routeLegCache=legs;legs.forEach((l,i)=>{t.stops[i+1].routeKmFromPrevious=l.distanceKm;t.stops[i+1].routeDurationFromPrevious=l.durationSec});
  if(typeof applyRouteTimings==='function')applyRouteTimings(t);if(t===state.trip){if(!isShared(t)||isTripAdmin(t)&&(force||persist||typeof routePlanEntries==='function'&&routePlanEntries(t).length===1)){const write=saveTrip();routeSaveRequests.set(t.id,write);try{await write}finally{if(routeSaveRequests.get(t.id)===write)routeSaveRequests.delete(t.id)}}else{state.trips=state.trips.map(x=>x.id===t.id?structuredClone(t):x)}const list=$('#routeStops');if(list&&state.trip?.id===t.id&&routeSignature(state.trip)===signature){list.innerHTML=stopList(state.trip.stops);bindCommon()}}return cache;
 })();routeRequests.set(key,task);try{return await task}catch(error){if(controller?.signal.aborted)return null;throw error}finally{routeRequests.delete(key);routeRequestControllers.delete(key)}
};
function quoteKey(t=state.trip){return account.user?.id+'|'+t.id+'|'+routeSignature(t)}
function currentQuote(t=state.trip){const key=quoteKey(t),q=routeQuotes.get(key);if(q&&q.expires>Date.now())return q;routeQuotes.delete(key);return null}
function priceText(value,currency){return Number.isFinite(Number(value))&&value!==null&&/^[A-Z]{3}$/.test(currency||'')?new Intl.NumberFormat('es-ES',{style:'currency',currency}).format(Number(value)):'Toll price unavailable.'}
function quoteSummary(results){
 const records=results.flatMap(q=>q.records||[]),known=records.filter(r=>r.price!==null&&r.price!==undefined),currencies=[...new Set(known.map(r=>r.currency))],currency=currencies.length===1?currencies[0]:null;
 const free=results.length>0&&results.every(q=>q.status==='toll_free'),complete=results.length>0&&results.every(q=>['complete','toll_free'].includes(q.status)),hasTolls=results.some(q=>['complete','partial','unpriced'].includes(q.status));
 const knownTotal=currency&&known.length?results.reduce((n,q)=>n+(q.knownTotal??q.total??0),0):null;
 return {records,currency:free?'EUR':currency,total:free?0:complete&&knownTotal!==null?knownTotal:null,knownTotal,status:free?'toll_free':complete&&known.length?'complete':known.length?'partial':hasTolls?'unpriced':'unknown',message:free?'No tolls \u2014 \u20ac0':complete&&knownTotal!==null?`Estimated toll cost: ${priceText(knownTotal,currency)}`:known.length?`Known toll costs: ${currency?priceText(knownTotal,currency):'see individual currencies'}. Additional toll charges may apply.`:hasTolls?'This route contains toll roads, but pricing information is currently unavailable.':'Toll information unavailable.'};
}
async function requestTollPrices(){
 const t=state.trip,actor=account.user?.id,signature=routeSignature(t),cache=t.routeCache;if(cache?.signature!==signature)throw new Error('Calcula primero la ruta con ORS.');
 const existing=currentQuote(t);if(existing&&!existing.displayOnly){if(typeof frRefreshEstimate==='function'){await frRefreshEstimate(t,existing.records||[],frVehicleClass());render()}return;}
 const start=t.stops[0],last=t.stops.at(-1),journey={start:(stopScheduleKey(start)||t.startDate+'T00:00')+':00',end:(stopScheduleKey(last)||t.endDate+'T23:59')+':00'};
 const vehicle={type:'car',class:$('#toll-vehicle-class')?.value||'standard',payment:$('#toll-payment')?.value||'cash'};
 for(const [id,key] of [['toll-height','height'],['toll-weight','grossWeight'],['toll-axles','axleCount'],['toll-trailers','trailerCount']])if($('#'+id)?.value)vehicle[key]=Number($('#'+id).value);
 const frenchClass=typeof frVehicleClass==='function'?frVehicleClass():1;
 const results=[];
 for(let i=0;i<cache.legs.length;i++){if(account.user?.id!==actor||state.trip?.id!==t.id||routeSignature(state.trip)!==signature)return;const token=await ttTokenForLeg(t,cache.legs[i],i);if(account.user?.id!==actor||state.trip?.id!==t.id||routeSignature(state.trip)!==signature)return;const result=await travelAPI('osm-tolls',{token,vehicle,journey,departure:(stopScheduleKey(t.stops[i])||journey.start.slice(0,16))+':00'});results.push({...result,records:(result.records||[]).map(record=>({...record,legKey:cache.legs[i].legKey}))})}
 if(account.user?.id!==actor||state.trip?.id!==t.id||routeSignature(state.trip)!==signature)return;
 const expiry=Math.min(Date.now()+300000,...results.map(r=>Date.parse(r.expires_at)||Date.now()+60000));
 if(expiry<=Date.now()){results.forEach(r=>{delete r.records});throw new Error('El proveedor no permite conservar esta tarifa. Toll price unavailable.')}
 const key=quoteKey(t);routeQuotes.set(key,{...quoteSummary(results),vehicle,displayOnly:results.some(r=>r.display_only),expires:expiry});
 if(typeof frRefreshEstimate==='function')await frRefreshEstimate(t,results.flatMap(q=>q.records||[]),frenchClass);
 if(account.user?.id!==actor||state.trip?.id!==t.id||routeSignature(state.trip)!==signature)return;
 setTimeout(()=>{if(routeQuotes.get(key)?.expires===expiry){routeQuotes.delete(key);if(state.trip?.id===t.id&&state.tab==='ruta')render()}},Math.max(1,expiry-Date.now()));render();
}
// Route markers use already cached ORS geometry; tariff retrieval is independent.
function tollSymbolSVG(size=20){
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#c92136" stroke="#fff" stroke-width="1.5"/><g stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M8 24V10h7v14M8 14h7M6 24h11M16 19l10-6M25 14v10"/><path d="M18 18l2 3m2-6 2 3"/></g></svg>';
}
function tollValidCoord(p){return Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90}
function tollDistanceM(a,b){
 if(!tollValidCoord(a)||!tollValidCoord(b))return Infinity;
 const rad=Math.PI/180,dy=(b[1]-a[1])*rad,dx=(b[0]-a[0])*rad;
 return 6371000*2*Math.asin(Math.min(1,Math.sqrt(Math.sin(dy/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dx/2)**2)));
}
// ORS country IDs and waycategory bitmask (1 = motorway); no geographic guessing.
// Switzerland: official BAZG annual motorway vignette, passenger cars <=3.5 t.
// IDs from ORS's published country list; other countries have variable periods and tariffs.
// Mixed networks may levy separate section charges (AT/SI) or include non-motorway roads (BG/RO).
const VIGNETTE_RULES={
 193:{code:'CH',name:'Suiza',price:40,currency:'CHF',url:'https://via.nivel.bazg.admin.ch/shop',verifiedYears:[2026,2027]},
 11:{code:'AT',name:'Austria',url:'https://shop.asfinag.at/',mixed:true},
 52:{code:'CZ',name:'Chequia',url:'https://edalnice.gov.cz/'},
 179:{code:'SK',name:'Eslovaquia',url:'https://eznamka.sk/'},
 88:{code:'HU',name:'Hungría',url:'https://nemzetiutdij.hu/'},
 180:{code:'SI',name:'Eslovenia',url:'https://evinjeta.dars.si/',mixed:true},
 30:{code:'BG',name:'Bulgaria',url:'https://www.bgtoll.bg/',mixed:true,extended:true},
 162:{code:'RO',name:'Rumanía',url:'https://www.erovinieta.ro/',mixed:true,extended:true}
};
function vignetteOverlap(leg,section){
 const result=[];
 for(const country of leg.countryRanges||[])if(VIGNETTE_RULES[country[2]])for(const way of leg.wayCategoryRanges||[])if((way[2]&1)===1){
  const start=Math.max(section.start,country[0],way[0]),end=Math.min(section.end,country[1],way[1]);
  if(end>start)result.push({start,end,country:country[2]});
 }
 return result;
}
function vignetteRoadSections(leg){
 const result=[];
 for(const section of leg.tollSections||[]){
  const covered=vignetteOverlap(leg,section).filter(v=>!VIGNETTE_RULES[v.country].mixed).sort((a,b)=>a.start-b.start);
  let cursor=section.start;
  for(const v of covered){if(v.start>cursor)result.push({...section,start:cursor,end:v.start,entry:leg.geometry[cursor],exit:leg.geometry[v.start]});cursor=Math.max(cursor,v.end)}
  if(cursor<section.end)result.push({...section,start:cursor,entry:leg.geometry[cursor],exit:leg.geometry[section.end]});
 }
 return result;
}
function vignetteYear(date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;
 const year=Number(date.slice(0,4));return Number(date.slice(5,7))===12?year+1:year;
}
function swissVignetteValid(year,date){
 return Number.isInteger(year)&&/^\d{4}-\d{2}-\d{2}$/.test(date||'')&&date>=(year-1)+'-12-01'&&date<=(year+1)+'-01-31';
}
function vignettePlan(t,legs){
 if(routeProfile(t)!=='driving-car')return [];
 const needed=new Map();
 for(const leg of legs||[]){
  let fromId,toId;try{[fromId,toId]=JSON.parse(leg.legKey)}catch{}
  const from=t.stops?.find(s=>s.id===fromId),to=t.stops?.find(s=>s.id===toId);
  // A leg may cross midnight; both dates need to be covered. Do not invent exact crossing times.
  const dates=[...new Set([from?.date,to?.date].filter(Boolean))];if(!dates.length)dates.push(t.startDate||'');
  const sections=(leg.tollSections||[]).flatMap(section=>vignetteOverlap(leg,section)).sort((a,b)=>a.start-b.start);
  for(const v of sections){
   const rule=VIGNETTE_RULES[v.country],coord=leg.geometry?.[v.start];
   if(!tollValidCoord(coord))continue;
   if(!needed.has(rule.code))needed.set(rule.code,{coord,legKey:leg.legKey,toId,kind:'vignette',rule,dates:new Set(),name:'Viñeta de '+rule.name});
   dates.forEach(date=>needed.get(rule.code).dates.add(date));
  }
 }
 return [...needed.values()].map(point=>{
  const dates=[...point.dates];
  if(point.rule.code!=='CH'){
   // No unsupported price or validity assumptions. One notice per country, even on re-entry.
   return {...point,dates,owned:false,price:null,currency:null};
  }
  const ownedYears=(t.car?.vignetteYears?.CH||[]).map(Number),missing=dates.filter(date=>!ownedYears.some(year=>swissVignetteValid(year,date))),years=[];
  for(const date of missing.sort()){if(!years.some(year=>swissVignetteValid(year,date)))years.push(vignetteYear(date))}
  const known=years.every(year=>point.rule.verifiedYears.includes(year));
  return {...point,dates,years,owned:missing.length===0,price:missing.length===0?0:known?years.length*point.rule.price:null,currency:point.rule.currency};
 });
}
function vignetteSettingsHTML(t){
 const years=[2026,2027],owned=t.car?.vignetteYears?.CH||[];
 return '<fieldset class="fuel-settings-field"><legend>Viñetas adquiridas</legend><p class="small muted">Suiza · 40 CHF por viñeta anual. Marca únicamente las que ya tiene este coche.</p>'+years.map(y=>'<label class="fuel-option"><input type="checkbox" data-vignette-year="'+y+'" '+(owned.map(Number).includes(y)?'checked':'')+'> Suiza '+y+' · válida del 1/12/'+(y-1)+' al 31/01/'+(y+1)+'</label>').join('')+'<a href="https://www.bazg.admin.ch/en/electronic-vignette-via-portal-purchase" target="_blank" rel="noopener noreferrer">Compra oficial</a></fieldset>';
}
function readVignetteYears(car){const controls=Array.from(document.querySelectorAll('[data-vignette-year]'));return controls.length?{...car,vignetteYears:{...car.vignetteYears,CH:controls.filter(i=>i.checked).map(i=>Number(i.dataset.vignetteYear))}}:car}
function vignetteMarkerSVG(size=32){
 return '<svg viewBox="0 0 32 32" width="'+size+'" height="'+size+'" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#b77916" stroke="#fff" stroke-width="1.5"/><rect x="7" y="9" width="18" height="14" rx="3" fill="none" stroke="#fff" stroke-width="2"/><path d="m11 16 3 3 7-7" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
function nonPhysicalTollSVG(kind,size=32){
 const color=kind==='gantry'?'#8056c4':kind==='special'?'#3478bd':'#64748b';
 const path=kind==='gantry'?'<path d="M7 25V8h18v17M7 12h18M12 12v5m8-5v5" />':kind==='special'?'<path d="M6 24V16a10 10 0 0 1 20 0v8M12 24v-8a4 4 0 0 1 8 0v8"/>':'<path d="M9 10h14v12H9zM12 14h8m-8 4h5"/>';
 return '<svg viewBox="0 0 32 32" width="'+size+'" height="'+size+'" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="'+color+'" stroke="#fff" stroke-width="1.5"/><g stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">'+path+'</g></svg>';
}
function tollMarkerKind(point){if(point.kind==='vignette')return 'vignette';const type=point.record?.toll_type;if(type==='booth')return 'booth';if(type==='gantry')return 'gantry';if(['bridge','tunnel'].includes(type))return 'special';return 'unknown'}
function vignetteTollRecord(record,leg){
 // Only remove ordinary motorway charges covered by a vignette; keep explicit standalone charges and mixed-network ambiguity.
 if(record.osm_type!=='way'||record.toll_type!=='toll_road'||record.source_tags?.bridge==='yes'||record.source_tags?.tunnel==='yes'||Object.keys(record.source_tags||{}).some(k=>k==='charge'||k.startsWith('charge:'))||!Number.isFinite(record._start)||!Number.isFinite(record._end)||record._end<=record._start)return false;
 return vignetteRoadSections({...leg,tollSections:[{start:record._start,end:record._end}]}).length===0;
}

function tollSectionPoints(legs){
 const points=[];
 for(const leg of legs||[]){
  let toId=null;try{toId=JSON.parse(leg.legKey)[1]}catch{}
  // Merge contiguous/overlapping ranges within a leg, not distinct toll roads separated by untolled geometry.
  const ranges=vignetteRoadSections(leg).filter(s=>Number.isInteger(s.start)&&Number.isInteger(s.end)&&s.end>=s.start).sort((a,b)=>a.start-b.start),merged=[];
  for(const s of ranges){const previous=merged.at(-1);if(previous&&s.start<=previous.end){if(s.end>previous.end){previous.end=s.end;previous.exit=s.exit}}else merged.push({...s})}
  for(const section of merged){
   const entry=tollValidCoord(section.entry)?section.entry:leg.geometry?.[section.start],exit=tollValidCoord(section.exit)?section.exit:leg.geometry?.[section.end];
   if(tollValidCoord(entry))points.push({coord:entry,kind:'entry',name:'Entrada al tramo de peaje',legKey:leg.legKey,toId,position:section.start});
   if(tollValidCoord(exit))points.push({coord:exit,kind:'exit',name:'Salida del tramo de peaje',legKey:leg.legKey,toId,position:section.end});
  }
 }
 return points;
}
function tollRouteMarkerData(legs,records=[]){
 const points=tollSectionPoints(legs);
 for(const record of records){
  const leg=legs.find(l=>l.legKey===record.legKey);if(leg&&vignetteTollRecord(record,leg))continue;
  const coord=[record.longitude,record.latitude];if(!tollValidCoord(coord))continue;
  // Only attach a named tariff to its own nearby point, not to an arbitrary toll on the route.
  const match=points.find(p=>p.legKey===record.legKey&&!p.record&&tollDistanceM(p.coord,coord)<=70);
  if(match){match.record=record;match.coord=coord;continue}
  let toId=null;try{toId=JSON.parse(record.legKey)[1]}catch{}
  points.push({coord,kind:'booth',name:record.toll_name||'Peaje',record,legKey:record.legKey,toId});
 }
 // Collapse coincident endpoints on the same leg into a single readable marker.
 const unique=[];
 for(const point of points){
  const same=unique.find(p=>p.legKey===point.legKey&&tollDistanceM(p.coord,point.coord)<=5);
  if(same){if(point.record&&!same.record)same.record=point.record;if(same.kind!==point.kind&&same.kind!=='booth'&&point.kind!=='booth'){same.kind='boundary';same.name='Límite del tramo de peaje'}continue}
  unique.push(point);
 }
 return unique;
}
function tollIconSVG(kind,size=32){
 if(kind==='vignette')return vignetteMarkerSVG(size);
 if(kind==='gantry'||kind==='special')return nonPhysicalTollSVG(kind,size);
 // Unclassified paid-road boundaries retain the familiar red road-toll symbol.
 // The popup distinguishes inferred boundaries from mapped booths.
 return tollSymbolSVG(size);
}
function tollMarkerPopup(point){
 const record=point.record,root=document.createElement('div');root.className='toll-popup toll-map-popup';
 if(point.kind==='vignette'){const title=document.createElement('strong');title.textContent=point.name;const info=document.createElement('p');info.textContent=point.owned?'Ya adquirida · coste adicional 0 CHF':point.price===null?'Consulta el precio y la vigencia oficiales':priceText(point.price,point.currency)+' · pago por periodo de validez';const note=document.createElement('small');note.textContent='Primer tramo de autopista de pago detectado en todo el viaje. Compra antes de circular por una vía que exija viñeta. '+(point.rule.mixed?'Confirma si se trata de una vía sujeta a viñeta o de un tramo de pago independiente. ':'')+(point.rule.extended?'El país puede exigir viñeta también en otras carreteras. ':'')+'Los cargos independientes no están incluidos.';const link=document.createElement('a');link.href=point.rule.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Información y compra oficial';root.append(title,info,note,link);return root}
 const heading=document.createElement('strong');heading.textContent=record?.toll_name||point.name||'Peaje';root.append(heading);
 const context=document.createElement('div');context.className='small muted';context.textContent=point.onRoute===false?'Punto de peaje cartografiado':point.kind==='booth'?(record?.toll_type==='gantry'?'Peaje electrónico · en tu ruta':record?.toll_type==='booth'?'Cabina de peaje · en tu ruta':record?.toll_type==='tunnel'?'Túnel de pago · en tu ruta':record?.toll_type==='bridge'?'Puente de pago · en tu ruta':'Punto de pago · en tu ruta'):point.name+' · en tu ruta (límite ORS, no necesariamente una cabina física)';root.append(context);
 const amount=document.createElement('p');amount.className='toll-map-price';amount.textContent=record&&record.price!=null&&Number.isFinite(Number(record.price))?priceText(record.price,record.currency):point.frMatch?'Tarifa de catálogo':'Precio no disponible';root.append(amount);
 const france=point.frMatch?{...point.frMatch,isExit:point.frRole==='exit'}:typeof frTollRecordDetails==='function'?frTollRecordDetails(record):null;if(france){const tariff=document.createElement('p');tariff.textContent=(france.candidate?'Posible pareja, sin confirmar · ':'')+(france.isExit?priceText(france.price,'EUR')+' · cobro del recorrido':'Entrada · tarifa del recorrido '+priceText(france.price,'EUR')+' (no sumar otra vez)')+' · '+france.source.id+' · clase '+france.vehicleClass;root.append(tariff)}
 if(record?.raw_charge){const note=document.createElement('small');note.textContent='Tarifa OSM: '+record.raw_charge;root.append(note)}
 if(point.onRoute!==false&&!record&&typeof currentQuote==='function'&&!currentQuote()&&!point.preview){
  const button=document.createElement('button');button.type='button';button.className='mini-btn';button.textContent='Consultar tarifas de la ruta';button.onclick=()=>accountTask(button,requestTollPrices);root.append(button);
 }
 const source=document.createElement('small');source.className='muted';source.textContent=record&&['tunnel','bridge'].includes(record.toll_type)?'Infraestructura de pago independiente. Precio disponible según datos OSM; no duplicar con otros cobros.':record?'Tarifa estimada, no necesariamente un cargo independiente. Fuente: OpenStreetMap.':point.onRoute===false?'Fuente: OpenStreetMap / OpenFreeMap.':'Fuente: OpenRouteService / OpenStreetMap.';root.append(source);
 return root;
}
function frPruneGenericMarkers(map,cache){
 if(!cache||typeof frIsFrenchTollPoint!=='function')return;
 const legs=cache.legs||[cache];
 for(let i=tollMapMarkers.length-1;i>=0;i--){const marker=tollMapMarkers[i],p=marker._ttTollPoint;if(p?.kind!=='vignette'&&p&&(frIsFrenchTollPoint(p,legs)||typeof ttKnownTunnelPoint==='function'&&ttKnownTunnelPoint(p,state.trip,legs))){if(map.hasLayer(marker))map.removeLayer(marker);tollMapMarkers.splice(i,1)}}
}
function drawTollMapMarkers(map,t=state.trip,override=null){
 for(const marker of tollMapMarkers){if(map.hasLayer(marker))map.removeLayer(marker)}tollMapMarkers.length=0;
 if(!t||!map)return;
 const cache=override||(t.routeCache?.signature===routeSignature(t)?t.routeCache:null);
 if(typeof frSyncOfficialMap==='function')frSyncOfficialMap(map,t,override);
 if(!cache)return;
 const records=override?[]:currentQuote(t)?.records||[];
 const legs=cache.legs||[cache];
 const points=tollRouteMarkerData(legs,records).filter(p=>(typeof frIsFrenchTollPoint!=='function'||!frIsFrenchTollPoint(p,legs))&&!(typeof ttKnownTunnelPoint==='function'&&ttKnownTunnelPoint(p,t,legs)));
 for(const point of [...points,...vignettePlan(t,legs)]){
  if(override)point.preview=true;
  const icon=L.divIcon({className:'toll-map-marker toll-map-marker-active',html:tollIconSVG(tollMarkerKind(point),32),iconSize:[32,32],iconAnchor:[16,16]});
  const marker=L.marker([point.coord[1],point.coord[0]],{icon,title:point.record?.toll_name||point.name,keyboard:true,zIndexOffset:1500,bubblingMouseEvents:false}).addTo(map).bindPopup(()=>tollMarkerPopup(point));
  marker._ttTollToId=point.toId;marker._ttTollPoint=point;tollMapMarkers.push(marker);
 }
}

function tollPopup(record){return `<div class="toll-popup"><strong>${esc(record.toll_name)}</strong><p>${esc(priceText(record.price,record.currency))}</p>${record.raw_charge?`<p>OSM charge: ${esc(record.raw_charge)}</p>`:''}<p class="muted">${esc(record.tariff_conditions?.reason||'Estimaci\u00f3n para este veh\u00edculo y recorrido.')}</p><small>\u00a9 OpenStreetMap contributors \u00b7 ODbL<br>Consultado: ${esc(new Date(record.last_fetched_at).toLocaleString('es-ES'))}</small><p><a href="https://www.openstreetmap.org/${record.osm_type}/${record.osm_id}" target="_blank" rel="noopener noreferrer">Ver datos OSM</a></p></div>`}
function tollWarnings(t=state.trip){
 const cache=t.routeCache?.signature===routeSignature(t)?t.routeCache:null,q=currentQuote(t)||(cache?.confirmedTollFree?{message:'No tolls \u2014 \u20ac0',status:'toll_free',total:0,currency:'EUR'}:null);
 if(!cache)return '<p>Calcula la ruta con OpenRouteService.</p>'+(typeof frTollSummaryHTML==='function'?frTollSummaryHTML(t):'');
 const message=vignettePlan(t,cache.legs||[]).length?'Vías de pago: viñeta y posibles cargos independientes. Consulta el desglose.':q?.message||(cache.hasTolls?'This route contains toll roads, but pricing information is currently unavailable.':'Toll information unavailable.');
 let html=`<p><strong>${esc(message)}</strong></p>`;
 const passes=vignettePlan(t,cache.legs||[]);if(passes.length)html+='<div class="vignette-summary">'+passes.map(p=>'<p><strong>Viñeta de '+esc(p.rule.name)+'</strong> · '+(p.owned?'Ya adquirida':p.price===null?'Precio pendiente':esc(priceText(p.price,p.currency)))+'<br><small>Una vez por periodo; no sumar como peaje por tramo.</small></p>').join('')+'</div>';if(cache.legs?.some(l=>!l.countryRanges?.length||!l.wayCategoryRanges?.length))html+='<p class="small muted">Información de países incompleta. Recalcula Carreteras tras actualizar travel-api.</p>';
 if(q?.records?.length)html+=`<details><summary>Desglose (${q.records.length})</summary>${q.records.filter(r=>!cache.legs?.some(l=>l.legKey===r.legKey&&vignetteTollRecord(r,l))).map(r=>`<p>${esc(r.toll_name)}: ${esc(priceText(r.price,r.currency))}<br><small>${esc(new Date(r.last_fetched_at).toLocaleString('es-ES'))} \u00b7 ${esc(r.osm_type)} ${esc(r.osm_id)}</small></p>`).join('')}</details>`;
 if(!q&&!cache.confirmedTollFree)html+='<p>Consulta las tarifas disponibles para esta ruta.</p><button class="btn" data-act="price-tolls">Consultar precios</button>';
 if(typeof frTollSummaryHTML==='function')html+=frTollSummaryHTML(t);

 if(q&&['unpriced','unknown'].includes(q.status))html+='<p>No hay tarifas verificadas disponibles para este recorrido. OpenStreetMap puede identificar peajes sin registrar su precio.</p>';
 if(!passes.length&&q?.knownTotal>0)html+=`<p>Ahorro potencial evitando todos los cargos conocidos: hasta ${esc(priceText(q.knownTotal,q.currency))}. Confirma la alternativa sin peajes.</p>`;
 return html;
}
function tollMapTools(){
 const t=state.trip,mode=tollMode(t),vehicle=currentQuote(t)?.vehicle||{class:'standard',payment:'cash'},disabled=!isTripAdmin()?'disabled':'';
 return `<div class="map-tools"><details class="map-options"><summary aria-label="Opciones del mapa" title="Opciones del mapa">\u22ef</summary><div class="map-options-panel"><label class="field">Transporte<select id="route-profile" ${disabled}>${[['driving-car','Coche'],['foot-walking','A pie'],['cycling-regular','Bicicleta']].map(([value,label])=>`<option value="${value}" ${routeProfile(t)===value?'selected':''}>${label}</option>`).join('')}</select></label><fieldset><legend>Peajes de este coche</legend>${[['avoid','Evitar peajes'],['all','Permitir en todos los tramos'],['custom','Elegir tramos']].map(([value,label])=>`<label class="toll-switch"><span>${label}</span><input type="checkbox" role="switch" data-toll-mode="${value}" ${mode===value?'checked':''} ${disabled}></label>`).join('')}</fieldset><div class="toll-legs" ${mode==='custom'?'':'hidden'}>${t.stops.slice(1).map((to,i)=>`<label class="toll-switch"><span>${esc(t.stops[i].name)} \u2192 ${esc(to.name)}</span><input type="checkbox" role="switch" data-toll-leg="${esc(tollLegKey(t.stops[i],to))}" ${t.tollOptions?.legs?.[tollLegKey(t.stops[i],to)]===true?'checked':''} ${disabled}></label>`).join('')}</div><label class="toll-switch"><span>Evitar autopistas</span><input id="route-motorways" type="checkbox" role="switch" ${t.tollOptions?.avoidMotorways?'checked':''} ${disabled}></label>${isTripAdmin()?'<button class="btn primary" data-act="apply-toll-options">Aplicar y recalcular</button>':''}<div class="divider"></div><label class="field">Pago<select id="toll-payment">${['cash','bankCard','creditCard','transponder','passSubscription'].map(p=>`<option value="${p}" ${vehicle.payment===p?'selected':''}>${p}</option>`).join('')}</select></label><label class="field">Clase de veh\u00edculo<select id="toll-vehicle-class"><option value="standard" ${vehicle.class==='standard'?'selected':''}>Turismo est\u00e1ndar</option><option value="passenger" ${vehicle.class==='passenger'?'selected':''}>Pasajeros</option><option value="commercial" ${vehicle.class==='commercial'?'selected':''}>Comercial</option></select></label><div class="form-grid"><label class="field">Altura (cm)<input id="toll-height" value="${esc(vehicle.height??'')}" type="number" min="50" max="1000"></label><label class="field">Peso total (kg)<input id="toll-weight" value="${esc(vehicle.grossWeight??'')}" type="number" min="100" max="100000"></label><label class="field">Ejes<input id="toll-axles" value="${esc(vehicle.axleCount??'')}" type="number" min="2" max="20"></label><label class="field">Remolques<input id="toll-trailers" value="${esc(vehicle.trailerCount??'')}" type="number" min="0" max="5"></label></div>${isTripAdmin()?'<button class="btn" data-act="free-route">Alternativa sin peajes</button>':''}<button class="btn" data-act="route-alternatives">Alternativas ORS</button>${usageAdmin?'<button class="btn" data-act="travel-usage">Uso API</button>':''}<p class="muted">Rutas: ORS \u00b7 Datos: OSM. Datos de peajes: OpenStreetMap / Overpass.</p></div></details><details class="map-toll-notice"><summary aria-label="Avisos de la ruta y peajes" title="Avisos de la ruta y peajes"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg></summary><div class="map-toll-advice" role="status" aria-live="polite">${tollWarnings(t)}</div></details></div>`;
}
const panelWithoutTravel=routePanel;
routePanel=function(){stripOldPricing(state.trip);return panelWithoutTravel().replace('<div id="map"></div>',`<div class="route-map-wrap"><div id="map"></div>${tollMapTools()}</div>`).replace('</section>', '<div class="small muted route-attribution">Rutas: <a href="https://openrouteservice.org/" target="_blank" rel="noopener noreferrer">OpenRouteService</a> | © OpenStreetMap contributors</div></section>')};
const bindWithoutTravel=bindCommon;
bindCommon=function(){bindWithoutTravel();$$('[data-toll-mode]').forEach(input=>input.onchange=()=>{const mode=input.checked?input.dataset.tollMode:input.dataset.tollMode==='avoid'?'all':'avoid';$$('[data-toll-mode]').forEach(other=>other.checked=other.dataset.tollMode===mode);const list=$('.toll-legs');if(list)list.hidden=mode!=='custom'});$$('#toll-payment,#toll-vehicle-class,#toll-height,#toll-weight,#toll-axles,#toll-trailers').forEach(input=>input.onchange=()=>routeQuotes.delete(quoteKey()))};
async function showTravelUsage(){
 const data=await travelAPI('usage'),c=data.settings,services=['ors_directions','ors_optimization','overpass','pelias_search','pelias_autocomplete','pelias_reverse','heigit_geocoding'];
 const a=modal('Uso API de TripTrail',`<p>OpenStreetMap, HeiGIT Pelias, OpenRouteService y Overpass. Sin servicios de pago.</p><div class="travel-usage-table"><table><thead><tr><th>Servicio</th><th>24h / l\u00edmite</th><th>\u00daltimo minuto</th><th>\u00c9xito / fallo</th><th>Cach\u00e9</th></tr></thead><tbody>${services.map(name=>{
  const r=data.services.find(s=>s.service===name)||{},limit=name==='ors_directions'?Math.min(1999,c.ORS_DAILY_REQUEST_LIMIT,r.observed_daily_limit||Infinity):name==='ors_optimization'?c.ors_optimization_daily_limit:name==='overpass'?c.OVERPASS_DAILY_REQUEST_LIMIT:Math.min(c[name==='heigit_geocoding'?'PELIAS_COMBINED_DAILY_LIMIT':name.toUpperCase()+'_DAILY_LIMIT']||999,r.observed_daily_limit||Infinity),active=r.reset_at&&Date.parse(r.reset_at)>Date.now(),used=active?r.daily_requests:0,suspended=r.suspended_until&&Date.parse(r.suspended_until)>Date.now();
  return `<tr><td>${esc(name)}<br><small>${suspended?'Suspendido temporalmente':used>=limit?'Cuota agotada':'Disponible'}</small></td><td>${used||0} / ${limit}<br><small>Restantes: ${Math.max(0,Math.min(limit-(used||0),active?r.remaining??limit:limit))}</small></td><td>${r.minute_requests||0} / ${name.startsWith('pelias_')?c.PELIAS_MINUTE_LIMIT:name==='heigit_geocoding'?c.PELIAS_COMBINED_MINUTE_LIMIT:name==='overpass'?c.OVERPASS_MINUTE_REQUEST_LIMIT:39}</td><td>${r.successful_requests||0} / ${r.failed_requests||0}</td><td>${r.cache_hits||0}</td></tr>`
 }).join('')}</tbody></table></div><p>Pelias: m\u00e1ximo conjunto de 999 consultas por 24h y 39 por minuto; la clave ha confirmado 3.000 consultas diarias compartidas. Se aplican siempre los l\u00edmites inferiores.</p><p>ORS: m\u00e1ximo 1.999 peticiones por 24h y 39 por minuto; se aplican cuotas inferiores detectadas.</p>${data.services.map(r=>`<p class="small muted">${esc(r.service)}: ${r.reset_at&&Date.parse(r.reset_at)>Date.now()?`reinicio ${esc(new Date(r.reset_at).toLocaleString('es-ES'))}`:'el periodo comienza con la siguiente petici\u00f3n externa'} \u00b7 Total ${r.total_requests||0}</p>`).join('')}<p>Peajes OSM: ${data.tolls.cached_tolls} registros; ${data.tolls.priced_tolls} con precio, ${data.tolls.unpriced_tolls} sin precio, ${data.tolls.expired_tolls} caducados.</p><p>B\u00fasquedas guardadas: ${data.cached_searches}. Este panel no consulta proveedores externos.</p>`,[{id:'close',label:'Cerrar'}]);a.close.onclick=closeModal;
}
const actionWithoutTravel=handleAction;
handleAction=async function(d){
 if(!['apply-toll-options','price-tolls','free-route','route-alternatives','travel-usage','fr-tariff-lookup','fr-tariff-calculate','toll-breakdown'].includes(d.act))return actionWithoutTravel(d);
 if(d.act==='toll-breakdown')return ttOpenTollBreakdown();
 if(d.act==='route-alternatives')return ttOpenLegChoices(d.id||null);
 return accountTask($(`[data-act="${d.act}"]`),async()=>{
  if(d.act==='fr-tariff-lookup')return openFrenchTariffCatalog();
  if(d.act==='fr-tariff-calculate'){const t=state.trip;if(t.routeCache?.signature!==routeSignature(t))throw new Error('Recalcula Carreteras primero.');await frRefreshEstimate(t,currentQuote(t)?.records||[],frVehicleClass(t));if(state.trip?.id===t.id)render();return}
  if(d.act==='travel-usage')return showTravelUsage();
  if(d.act==='price-tolls')return requestTollPrices();
  if(!isTripAdmin())throw new Error('Solo el admin puede cambiar la ruta.');
  const t=state.trip,previous=structuredClone(t),legs={};$$('[data-toll-leg]').forEach(input=>{if(input.checked)legs[input.dataset.tollLeg]=true});
  t.tollOptions={mode:d.act==='free-route'?'avoid':$('[data-toll-mode]:checked')?.dataset.tollMode||'avoid',legs,profile:$('#route-profile')?.value||'driving-car',avoidMotorways:$('#route-motorways')?.checked===true};
  routeQuotes.delete(quoteKey(t));
  try{await saveTrip()}catch(error){if(state.trip===t)Object.assign(t,previous);throw error}if(state.trip?.id===t.id)render();
 });
};
async function openRouteAlternatives(){return ttOpenLegChoices()}
const mapWithoutTravel=initMap;
initMap=async function(){const element=$('#map'),tripId=state.trip?.id;await mapWithoutTravel();if(!state.map||$('#map')!==element||!element?.isConnected||state.trip?.id!==tripId)return;drawTollMapMarkers(state.map,state.trip)};
recalculateRoadRoute=async function(force=false){
 const t=state.trip;if(t.stops.length<2)return;const signature=routeSignature(t),status=$('#routeStatus'),paused=typeof routePlanIsPaused==='function'&&routePlanIsPaused(t);
 if(status)status.textContent=paused&&!force?'Comprobando tramos guardados…':'Calculando ruta ORS…';
 try{
  const cache=await fetchRoadRoute(t,{force:force&&!paused,localOnly:paused&&!force,allowNetwork:force,persist:force});
  if(state.trip?.id!==t.id||routeSignature(state.trip)!==signature)return;
  if(paused&&typeof routePlanPauseAutomatic==='function')routePlanPauseAutomatic(state.trip);
  if(!cache){if(status?.isConnected){status.className='route-status warn';status.textContent='Hay tramos pendientes. Pulsa Carreteras para calcularlos.'}return}
  render();
 }catch(error){
  if(state.trip?.id!==t.id||routeSignature(state.trip)!==signature)return;
  if(paused&&typeof routePlanPauseAutomatic==='function')routePlanPauseAutomatic(state.trip);
  if(status?.isConnected){status.className='route-status warn';status.textContent=typeof routePlanErrorText==='function'?routePlanErrorText(error,'calcular carreteras'):error.message}
  const advice=$('.map-toll-advice');if(advice)advice.textContent='No hay una ruta ORS actualizada. El mapa y las paradas siguen disponibles.';
 }
};
const resetWithoutTravel=resetAccount;
resetAccount=async function(user){routeQuotes.clear();if(typeof frRouteQuotes!=='undefined'){frRouteQuotes.clear();frSelectedClasses.clear();if(typeof frDetachOfficialMap==='function')frDetachOfficialMap()}usageAdmin=false;await resetWithoutTravel(user);if(account.user){const actor=account.user.id;try{const result=await travelAPI('capabilities');if(account.user?.id===actor)usageAdmin=result.usageAdmin===true}catch{}if(account.user?.id===actor)render()}};
const openDBWithoutPricingCleanup=openDB;
openDB=async function(){const result=await openDBWithoutPricingCleanup();for(const t of await idbAll('trips'))if(t.routeCache&&(t.routeCache.provider!=='ors'||t.routeCache.tolls||t.routeCache.passes)){stripOldPricing(t);await idbPut('trips',t)}return result};
const accountButtonWithoutTravel=accountButton;
accountButton=function(){return accountButtonWithoutTravel()+(usageAdmin?'<button class="btn ghost" data-act="travel-usage">Uso API</button>':'')};
async function startTravel(){await window.startTripTrailAccounts();if(account.user){const actor=account.user.id;try{const result=await travelAPI('capabilities');if(account.user?.id===actor)usageAdmin=result.usageAdmin===true}catch{}if(account.user?.id===actor)render()}}


