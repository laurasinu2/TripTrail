import {routeTiles,overpassQuery,matchElements,parseCharge,catalogRecord,summarizeTolls} from './osm-tolls.mjs';
export class TravelError extends Error{constructor(message,status=400,code='unavailable'){super(message);this.status=status;this.code=code}}
export const unavailable='Toll price unavailable.';
export const quotaMessage='Toll pricing is temporarily unavailable. You can still plan your route and explore toll-free alternatives.';
const profiles=['driving-car','foot-walking','cycling-regular'];
const payments=['cash','bankCard','creditCard','transponder','passSubscription'];
export function point(p){if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>90)throw new TravelError('Invalid coordinates.');return p}
export function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value)}
export async function hash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value))))].map(b=>b.toString(16).padStart(2,'0')).join('')}
export function normalizeORS(data,request){
 if(data.type!=='FeatureCollection'||!data.features?.length)throw new TravelError('ORS returned no route.',502);
 return data.features.map(feature=>{
  const coordinates=feature.geometry?.coordinates;if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.length>50000)throw new TravelError('Invalid ORS geometry.',502);
  coordinates.forEach(point);const p=feature.properties||{};
  if(![p.summary?.distance,p.summary?.duration].every(v=>Number.isFinite(v)&&v>=0))throw new TravelError('Invalid ORS summary.',502);
  const tollways=p.extras?.tollways?.values||[],covered=tollways.length&&tollways[0][0]===0&&tollways.at(-1)[1]===coordinates.length-1&&tollways.every((v,i)=>Array.isArray(v)&&v.length===3&&v[1]>=v[0]&&(!i||v[0]===tollways[i-1][1])&&[0,1].includes(v[2]));
  const ranges=key=>(p.extras?.[key]?.values||[]).filter(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isInteger)&&v[0]>=0&&v[1]>v[0]&&v[1]<coordinates.length);
  const countryRanges=ranges('countryinfo'),wayCategoryRanges=ranges('waycategory');
  const hasTolls=tollways.some(v=>v[2]===1),confirmedTollFree=!!(request.avoidTolls&&covered&&!hasTolls&&!p.warnings?.length);
  return {provider:'ors',geometry:coordinates,distanceKm:p.summary.distance/1000,durationSec:p.summary.duration,segments:p.segments||[],wayPoints:p.way_points||[0,coordinates.length-1],countryRanges,wayCategoryRanges,tollSections:tollways.filter(v=>v[2]===1).map(([start,end])=>({start,end,entry:coordinates[start],exit:coordinates[end]})),confirmedTollFree,hasTolls,tollCoverage:!!covered,warnings:p.warnings||[],profile:request.profile,avoidTolls:request.avoidTolls};
 });
}
export function vehicleOptions(input={}){
 const type=input.type||'car';if(!['car','truck'].includes(type))throw new TravelError('Invalid toll vehicle type.');
 const result={type,class:input.class||'standard',payment:input.payment||'cash'};
 if(!['standard','passenger','commercial'].includes(result.class)||!payments.includes(result.payment))throw new TravelError('Invalid vehicle class or payment method.');
 for(const [key,min,max] of [['height',50,1000],['grossWeight',100,100000],['axleCount',2,20],['trailerCount',0,5]])if(input[key]!==undefined){if(!Number.isInteger(input[key])||input[key]<min||input[key]>max)throw new TravelError('Invalid vehicle dimensions.');result[key]=input[key]}
 if(result.class!=='standard'&&(!result.height||!result.grossWeight))throw new TravelError('Specify height and gross weight for a non-standard vehicle.');
 return result;
}

export function normalizePelias(data){
 if(data?.type!=='FeatureCollection'||!Array.isArray(data.features)||data.geocoding?.errors?.length)throw new TravelError('Invalid Pelias response.',502);
 return data.features.slice(0,10).flatMap(feature=>{
  const p=feature.properties||{},coordinates=feature.geometry?.coordinates;if(feature.geometry?.type!=='Point'||!Array.isArray(coordinates)||coordinates.length!==2||!coordinates.every(Number.isFinite)||Math.abs(coordinates[0])>180||Math.abs(coordinates[1])>90)return [];
  const id=p.source==='openstreetmap'?String(p.source_id||'').match(/^(node|way|relation)[/:](\d+)$/):null;
  return [{name:p.name||p.label||'Place',display_name:p.label||p.name||'Place',lat:coordinates[1],lon:coordinates[0],osm_type:id?.[1]||null,osm_id:id?.[2]||null,source:p.source||null,source_id:p.source_id?String(p.source_id):null,gid:p.gid||null,attribution:data.geocoding?.attribution||'HeiGIT Pelias / '+(p.source||'open data')}];
 });
}
export function endpoint(value,fallback){const url=new URL(value||fallback);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash||url.search)throw new TravelError('Invalid backend service endpoint.',503);return url.href.replace(/\/$/,'')}
export function createTravelService({rpc,fetch:request=fetch,env={},now=()=>Date.now(),sleep:pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),signal}){
 env=Object.fromEntries(Object.entries(env).map(([name,value])=>[name,typeof value==='string'?value.trim():value]));
 const overpass=endpoint(env.OVERPASS_ENDPOINT,'https://overpass-api.de/api/interpreter');
 const config=()=>rpc('tt_travel_config',{}),hit=service=>rpc('tt_api_cache_hit',{p_service:service});
 async function external(service,url,options={}){
  signal?.throwIfAborted();
  const permit=await rpc('tt_api_reserve',{p_service:service});if(permit.status!=='authorized')throw new TravelError(service==='ors_directions'?'Routing usage limit reached. Saved routes and place searches remain available.':'Service temporarily unavailable. Please try later.',429,permit.status);
  if(!Number.isFinite(Date.parse(permit.send_before))||now()>=Date.parse(permit.send_before)){await rpc('tt_api_finish',{p_ticket:permit.ticket,p_success:false});throw new TravelError('Request reservation expired.',503)}
  let response,data,success=false,retry=0;
  try{
   response=await request(url,{...options,redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(service==='overpass'?22000:25000)]):AbortSignal.timeout(service==='overpass'?22000:25000)});
   if(!response.ok){
    retry=[429,503,504].includes(response.status)?Math.max(15,Number(response.headers.get('retry-after'))||60):0;
    const provider=service.startsWith('pelias_')?'HeiGIT Pelias':service.startsWith('ors_')?'OpenRouteService':'Overpass';
    // Log provider/status only: upstream URLs and bodies can contain private locations or credentials.
    console.error(JSON.stringify({event:'travel_provider_error',service,status:response.status}));
    const forbidden=response.status===403;let denial='';
    if(forbidden){
     const body=await response.text();
     if((service.startsWith('ors_')||service.startsWith('pelias_')))denial=/quota|rate.?limit|daily limit|too many requests/i.test(body)?'quota':/invalid.*key|key.*invalid|access.*disallowed|not authorized/i.test(body)?'authorization':'';
    }
    const message=provider+(forbidden?' rejected the request (403). Check OPENROUTESERVICE_API_KEY and the service allowance.':' unavailable ('+response.status+').');
    const detail=denial==='quota'?provider+' has rejected the request because its quota is exhausted. Check the HeiGIT dashboard.':denial==='authorization'?provider+' no autoriza la clave configurada. Copia la clave completa con el bot\u00f3n Copy del panel de HeiGIT y actualiza OPENROUTESERVICE_API_KEY en Supabase.':message;
    throw new TravelError(detail,502,service+(forbidden?'_forbidden':'_upstream_error'));
   }
   const text=await response.text();if(text.length>8000000)throw new TravelError('External response too large.',502);
   data=JSON.parse(text);if(service==='overpass'&&data.remark){retry=30;throw new TravelError('Overpass could not complete the query.',503)}success=true;return data;
  }catch(error){if(service==='overpass')retry=Math.max(retry,15);throw error}
  finally{
   const number=name=>{const v=response?.headers.get(name);return v!==null&&v!==undefined&&/^\d+$/.test(v)?Number(v):null};
   const reset=number('x-ratelimit-reset');await rpc('tt_api_finish',{p_ticket:permit.ticket,p_success:success,p_daily_limit:number('x-ratelimit-limit'),p_remaining:number('x-ratelimit-remaining'),p_reset_at:reset?new Date(reset*1000).toISOString():null,p_retry_seconds:retry});
  }
 }
 async function queued(service,key,read,work){
  const token=crypto.randomUUID();let owned=false;
  try{
   for(let attempt=0;attempt<4;attempt++){
    signal?.throwIfAborted();
    const cached=await read();if(cached)return cached;
    const job=await rpc('tt_query_job',{p_service:service,p_key:key,p_token:token});
    if(job.status==='authorized'){owned=true;const second=await read();return second||await work()}
    if(attempt<3)await pause(250*2**attempt);
   }
   throw new TravelError('The request is queued. Try again shortly.',503,'queued');
  }finally{if(owned)await rpc('tt_query_job',{p_service:service,p_key:key,p_token:token,p_release:true})}
 }
 function routeParams(body,coordinates=body.coordinates){
  const profile=body.profile||'driving-car';if(!profiles.includes(profile)||!Array.isArray(coordinates)||coordinates.length<2||coordinates.length>50)throw new TravelError('Use 2 to 50 valid stops.');coordinates.forEach(point);
  const avoid=[];if(profile==='driving-car'&&body.avoidTolls===true)avoid.push('tollways');if(profile==='driving-car'&&body.avoidMotorways===true)avoid.push('highways');
  const params={coordinates:coordinates.map(p=>p.map(n=>Math.round(n*1e6)/1e6)),instructions:true,language:'es',...(profile==='driving-car'?{extra_info:['tollways','waycategory','countryinfo']}:{}),...(avoid.length?{options:{avoid_features:avoid}}:{})};
  if(body.alternatives){if(coordinates.length!==2)throw new TravelError('Alternatives require two stops.');params.alternative_routes={target_count:2,share_factor:.6,weight_factor:1.4}}
  return {profile,params};
 }
 function splitRoute(route,coordinates){
  if(coordinates.length===2)return [route];
  if(route.wayPoints.length!==coordinates.length||route.segments.length!==coordinates.length-1)throw new TravelError('ORS omitted route segments.',502);
  return route.segments.map((segment,i)=>{
   const start=route.wayPoints[i],end=route.wayPoints[i+1];if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>=route.geometry.length||![segment.distance,segment.duration].every(n=>Number.isFinite(n)&&n>=0))throw new TravelError('Invalid ORS segment.',502);
   const sections=route.tollSections.filter(s=>s.end>start&&s.start<end).map(s=>({start:Math.max(s.start,start)-start,end:Math.min(s.end,end)-start,entry:route.geometry[Math.max(s.start,start)],exit:route.geometry[Math.min(s.end,end)]}));
   return {provider:'ors',geometry:route.geometry.slice(start,end+1),segments:[segment],wayPoints:[0,end-start],profile:route.profile,avoidTolls:route.avoidTolls,distanceKm:segment.distance/1000,durationSec:segment.duration,tollSections:sections,countryRanges:(route.countryRanges||[]).filter(v=>v[1]>start&&v[0]<end).map(v=>[Math.max(v[0],start)-start,Math.min(v[1],end)-start,v[2]]),wayCategoryRanges:(route.wayCategoryRanges||[]).filter(v=>v[1]>start&&v[0]<end).map(v=>[Math.max(v[0],start)-start,Math.min(v[1],end)-start,v[2]]),hasTolls:sections.length>0,tollCoverage:route.tollCoverage,confirmedTollFree:!!(route.avoidTolls&&route.tollCoverage&&!sections.length&&!route.warnings.length),warnings:route.warnings};
  });
 }
 function mergeLegs(legs){let offset=0;const sections=[];for(const leg of legs){sections.push(...leg.tollSections.map(s=>({...s,start:s.start+offset,end:s.end+offset})));offset+=leg.geometry.length}
  return {provider:'ors',geometry:legs.flatMap(l=>l.geometry),segments:legs.flatMap(l=>l.segments),distanceKm:legs.reduce((s,l)=>s+l.distanceKm,0),durationSec:legs.reduce((s,l)=>s+l.durationSec,0),profile:legs[0].profile,avoidTolls:legs[0].avoidTolls,tollSections:sections,hasTolls:legs.some(l=>l.hasTolls),tollCoverage:legs.every(l=>l.tollCoverage),confirmedTollFree:legs.every(l=>l.confirmedTollFree),warnings:legs.flatMap(l=>l.warnings),legs};
 }
 async function directions(user,body){
  const {profile,params}=routeParams(body),access=body.tripId?await rpc('tt_travel_trip_access',{p_user:user,p_trip:body.tripId}):'local';if(access==='forbidden')throw new TravelError('Trip access denied.',403);
  const key=await hash({service:'ors-v4-country-ranges',profile,params}),legParams=params.coordinates.slice(1).map((_,i)=>routeParams({...body,alternatives:false},params.coordinates.slice(i,i+2)).params),legKeys=await Promise.all(legParams.map(params=>hash({service:'ors-v4-country-ranges',profile,params})));
  async function cached(){const all=await rpc('tt_route_cache_get',{p_keys:[key,...legKeys]});if(all[key]){await hit('ors_directions');return structuredClone(all[key].routes)}if(!body.alternatives&&legKeys.every(k=>all[k])){await hit('ors_directions');const legs=legKeys.map(k=>structuredClone(all[k].routes[0]));return params.coordinates.length===2?legs:[mergeLegs(legs)]}return null}
  const routes=await queued('ors_directions',key,cached,async()=>{
   const previous=await rpc('tt_route_cache_get',{p_keys:body.alternatives?[]:legKeys}),legs=[];
   if(body.alternatives||params.coordinates.length===2){
    const apiKey=env.OPENROUTESERVICE_API_KEY||env.ORS_API_KEY;if(!apiKey)throw new TravelError('OpenRouteService is not configured.',503);
    const normalized=normalizeORS(await external('ors_directions','https://api.heigit.org/openrouteservice/v2/directions/'+profile+'/geojson',{method:'POST',headers:{Authorization:apiKey,'Content-Type':'application/json'},body:JSON.stringify(params)}),{profile,avoidTolls:body.avoidTolls===true});
    await rpc('tt_route_cache_put',{p_key:key,p_request:{profile,...params},p_routes:normalized});return normalized;
   }
   for(let i=0;i<legKeys.length;){
    if(previous[legKeys[i]]){legs.push(structuredClone(previous[legKeys[i]].routes[0]));i++;continue}
    let end=i;while(end+1<legKeys.length&&!previous[legKeys[end+1]])end++;
    const batch=params.coordinates.slice(i,end+2),requestParams={...params,coordinates:batch},apiKey=env.OPENROUTESERVICE_API_KEY||env.ORS_API_KEY;if(!apiKey)throw new TravelError('OpenRouteService is not configured.',503);
    const normalized=normalizeORS(await external('ors_directions','https://api.heigit.org/openrouteservice/v2/directions/'+profile+'/geojson',{method:'POST',headers:{Authorization:apiKey,'Content-Type':'application/json'},body:JSON.stringify(requestParams)}),{profile,avoidTolls:body.avoidTolls===true})[0],parts=splitRoute(normalized,batch);
    for(let j=0;j<parts.length;j++){await rpc('tt_route_cache_put',{p_key:legKeys[i+j],p_request:{profile,...legParams[i+j]},p_routes:[parts[j]]});legs.push(parts[j])}i=end+1;
   }
   const merged=mergeLegs(legs);await rpc('tt_route_cache_put',{p_key:key,p_request:{profile,...params},p_routes:[merged]});return [merged];
  });
  for(const route of routes){const parts=route.legs||[route];for(const leg of parts){if(access==='shared')leg.tripId=body.tripId;const token=await rpc('tt_travel_route',{p_user:user,p_payload:leg});leg.token=token.token}if(parts.length>1)route.legs=parts}
  return {routes};
 }
 async function geocode(body){
  const action=body.action,reverse=action==='reverse',autocomplete=action==='autocomplete',q=String(body.query||'').trim().normalize('NFC');
  if(!reverse&&(q.length<(autocomplete?3:2)||q.length>200))throw new TravelError(autocomplete?'Enter at least three characters.':'Enter a place or address.');if(reverse)point(body.coordinates);
  const service='pelias_'+(reverse?'reverse':autocomplete?'autocomplete':'search'),path=reverse?'reverse':autocomplete?'autocomplete':'search';
  const params=reverse?{'point.lon':body.coordinates[0],'point.lat':body.coordinates[1],size:5}:{text:q,size:5};
  const key=await hash({provider:'heigit-pelias-v1',path,params});
  const read=async()=>{const cached=await rpc('tt_pelias_cache',{p_key:key});if(cached){await hit(service);return cached}return null};
  return queued(service,key,read,async()=>{
   const apiKey=env.OPENROUTESERVICE_API_KEY||env.ORS_API_KEY;if(!apiKey)throw new TravelError('OpenRouteService is not configured.',503);
   const url=new URL('https://api.heigit.org/pelias/v1/'+path);for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
   const data=await external(service,url,{headers:{Authorization:apiKey,'Accept':'application/json'}});
   const places=normalizePelias(data);await rpc('tt_pelias_cache',{p_key:key,p_payload:places});return places;
  });
 }
 async function optimization(body){
  const {profile}=routeParams(body);if(body.coordinates.length<3)throw new TravelError('Use at least three stops.');const apiKey=env.OPENROUTESERVICE_API_KEY||env.ORS_API_KEY;if(!apiKey)throw new TravelError('OpenRouteService is not configured.',503);
  const data=await external('ors_optimization','https://api.heigit.org/vroom/v0',{method:'POST',headers:{Authorization:apiKey,'Content-Type':'application/json'},body:JSON.stringify({jobs:body.coordinates.slice(1,-1).map((location,i)=>({id:i+1,location})),vehicles:[{id:1,profile,start:body.coordinates[0],end:body.coordinates.at(-1)}]})});
  if(data.unassigned?.length||!data.routes?.[0]?.steps)throw new TravelError('ORS could not assign every stop.',422);const order=[0,...data.routes[0].steps.filter(s=>s.type==='job').map(s=>s.id),body.coordinates.length-1];if(order.length!==body.coordinates.length||new Set(order).size!==body.coordinates.length||order.some(i=>!Number.isInteger(i)||i<0||i>=body.coordinates.length))throw new TravelError('Invalid optimized stop order.',502);return {order};
 }
 async function tolls(user,body){
  const route=await rpc('tt_travel_route',{p_user:user,p_token:body.token});if(!route||route.provider!=='ors')throw new TravelError('Actualiza la ruta con el bot\u00f3n Carreteras antes de consultar los peajes.',409,'route_refresh_required');
  if(route.confirmedTollFree)return {...summarizeTolls(route,[]),expires_at:new Date(now()+3600000).toISOString()};
  const vehicle=vehicleOptions(body.vehicle);if(route.profile==='foot-walking')vehicle.type='foot';if(route.profile==='cycling-regular')vehicle.type='bicycle';
  const areas=routeTiles(route),elements=new Map();let complete=!areas.truncated,lastFetched=null,expires=now()+30*86400000;
  // Per-tile coverage includes empty results, so missing OSM prices are cached across users too.
  for(let i=0;i<areas.tiles.length;i+=12){
   const tiles=areas.tiles.slice(i,i+12),missing=[];
   for(const tile of tiles){tile.cacheKey=await hash({version:'osm-tolls-v1',endpoint:overpass,tile:tile.key});const cached=await rpc('tt_overpass_cache',{p_key:tile.cacheKey});if(cached){await hit('overpass');for(const e of cached.elements||[])elements.set(e.type+':'+e.id,e);complete&&=cached.complete!==false;lastFetched=lastFetched?new Date(Math.min(Date.parse(lastFetched),Date.parse(cached.last_fetched_at))).toISOString():cached.last_fetched_at;expires=Math.min(expires,Date.parse(cached.expires_at))}else missing.push(tile)}
   if(!missing.length)continue;
   const key=await hash(missing.map(t=>t.key));
   try{
    const fetched=await queued('overpass',key,async()=>{const cached=await Promise.all(missing.map(t=>rpc('tt_overpass_cache',{p_key:t.cacheKey})));return cached.every(Boolean)?{elements:cached.flatMap(c=>c.elements),complete:cached.every(c=>c.complete!==false),last_fetched_at:cached[0].last_fetched_at}:null},async()=>{
     const data=await external('overpass',overpass,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':'TripTrail/1.0 ('+(env.TRIPTRAIL_CONTACT||'travel planning')+')'},body:new URLSearchParams({data:overpassQuery(missing)}).toString()});
     if(!Array.isArray(data.elements))throw new TravelError('Invalid Overpass result.',502);const payload={elements:data.elements,complete:data.elements.length<500,last_fetched_at:new Date(now()).toISOString()};
     for(const tile of missing)await rpc('tt_overpass_cache',{p_key:tile.cacheKey,p_payload:payload});return payload;
    });
    for(const e of fetched.elements)elements.set(e.type+':'+e.id,e);complete&&=fetched.complete;lastFetched=lastFetched?new Date(Math.min(Date.parse(lastFetched),Date.parse(fetched.last_fetched_at))).toISOString():fetched.last_fetched_at;
   }catch{complete=false;break}
  }
  const all=[...elements.values()],matched=matchElements(route,all),records=[];complete&&=!matched.limited;
  const candidates=[];
  for(const match of matched.matched){const e=match.element;if(!['node','way','relation'].includes(e.type)||!/^\d+$/.test(String(e.id)))continue;
   const entry=e.type==='way'&&match.full?String(e.nodes?.[match.direction==='forward'?0:e.nodes.length-1]||''):null,exit=e.type==='way'&&match.full?String(e.nodes?.[match.direction==='forward'?e.nodes.length-1:0]||''):null;
   const condition=e.type==='way'?{entry:entry||route.geometry[Math.floor(match.start)],exit:exit||route.geometry[Math.ceil(match.end)],full:match.full}:null;
   const tariffKey=await hash({type:e.type,id:String(e.id),vehicle,payment:vehicle.payment,direction:match.direction,condition});
   candidates.push({match,tariffKey,entry,exit,record:catalogRecord(e,vehicle,lastFetched||new Date(now()).toISOString(),tariffKey)});
  }
  const saved=await rpc('tt_osm_toll_get',{p_keys:candidates.map(c=>c.tariffKey)}),writes=[];
  for(const candidate of candidates){const {match,tariffKey,entry,exit}=candidate,e=match.element,old=saved[tariffKey],record=old&&Date.parse(old.last_fetched_at)>=Date.parse(candidate.record.last_fetched_at)?old:candidate.record,charge=parseCharge(record.source_tags||{},vehicle,match.full);
   const result={...record,...charge,tariff_conditions:{reason:charge.reason,full_traversal:match.full},travel_direction:match.direction,entry_osm_id:entry||null,entry_osm_type:entry?'node':null,exit_osm_id:exit||null,exit_osm_type:exit?'node':null,_full:match.full,_start:match.start,_end:match.end,_nodes:(e.nodes||[]).map(String)};records.push(result);
   if(!old||Date.parse(candidate.record.last_fetched_at)>Date.parse(old.last_fetched_at))writes.push(result);
  }
  if(writes.length)await rpc('tt_osm_toll_put',{p_records:writes});
  return {...summarizeTolls(route,records,complete),expires_at:new Date(Math.min(Number.isFinite(expires)?expires:now()+60000,now()+300000)).toISOString(),coverage_complete:complete};
 }
 return async(user,body)=>{
  if(!user)throw new TravelError('Sign in to use travel services.',401);if(!body||typeof body!=='object')throw new TravelError('Invalid request.');
  if(!await rpc('tt_travel_rate',{p_service:'Travel user:'+user,p_daily:1000,p_minute:120}))throw new TravelError('Too many requests.',429);
  if(body.action==='route')return directions(user,body);
  if(body.action==='optimize')return optimization(body);
  if(['search','autocomplete','reverse'].includes(body.action))return geocode(body);
  if(body.action==='capabilities')return {usageAdmin:await rpc('tt_travel_admin',{p_user:user}),architecture:'pelias-v1',hereEnabled:false};
  if(body.action==='usage')return rpc('tt_travel_usage',{p_user:user});
  if(['tolls','osm-tolls'].includes(body.action)){try{return await tolls(user,body)}catch(error){if([400,401,403,409].includes(error.status))throw error;return {status:'unknown',records:[],total:null,knownTotal:null,message:'Toll information unavailable.'}}}
  throw new TravelError('Unsupported travel action.');
 };
}
