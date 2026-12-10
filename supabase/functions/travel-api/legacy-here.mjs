// Isolated legacy implementation; never imported by the active endpoint.
// Provider access stays here. No retry loop: every outgoing HERE call reserves its own capacity.
export class TravelError extends Error{constructor(message,status=400,code='unavailable'){super(message);this.status=status;this.code=code}}
export const unavailable='Toll price unavailable.';
export const quotaMessage='Toll pricing is temporarily unavailable. You can still plan your route and explore toll-free alternatives.';
const profiles=['driving-car','foot-walking','cycling-regular'];
const payments=['cash','bankCard','creditCard','transponder','passSubscription'];
export function point(p){if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>90)throw new TravelError('Invalid coordinates.');return p}
export function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value)}
export async function hash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value))))].map(b=>b.toString(16).padStart(2,'0')).join('')}
export function decodeFlexible(encoded){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';let at=0;
 function read(){let n=0,m=1,b;do{if(at>=encoded.length)throw new TravelError('Invalid HERE match.');b=alphabet.indexOf(encoded[at++]);if(b<0||m>2**50)throw new TravelError('Invalid HERE geometry.');n+=(b&31)*m;m*=32}while(b&32);if(!Number.isSafeInteger(n))throw new TravelError('Invalid HERE geometry.');return n}
 if(typeof encoded!=='string'||read()!==1)throw new TravelError('Unsupported HERE geometry.');const header=read(),scale=10**(header&15),third=(header>>4)&7;let lat=0,lng=0;const out=[];
 const delta=()=>{const n=read();return n%2?-(n+1)/2:n/2};
 while(at<encoded.length){lat+=delta();lng+=delta();if(third)delta();out.push(point([lng/scale,lat/scale]))}return out;
}
function project(points,origin){const y=lat=>6378137*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));return points.map(p=>[((p[0]-origin[0]+540)%360-180)*Math.PI/180*6378137,y(p[1])-y(origin[1])])}
function near(p,a,b){const x=b[0]-a[0],y=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y||1)));return {d:Math.hypot(p[0]-a[0]-t*x,p[1]-a[1]-t*y),t}}
function dense(points,spacing=25){const out=[points[0]];for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/spacing));if(out.length+n>150000)throw new TravelError('Route too long for safe toll matching.');for(let j=1;j<=n;j++)out.push([a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n])}return out}
function follows(original,candidate){
 const grid=new Map(),cell=80;
 for(let i=1;i<original.length;i++){const a=original[i-1],b=original[i];for(let x=Math.floor((Math.min(a[0],b[0])-40)/cell);x<=Math.floor((Math.max(a[0],b[0])+40)/cell);x++)for(let y=Math.floor((Math.min(a[1],b[1])-40)/cell);y<=Math.floor((Math.max(a[1],b[1])+40)/cell);y++){const key=x+','+y;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(i)}}
 let progress=0;
 for(const p of candidate){let best=null;for(const i of grid.get(Math.floor(p[0]/cell)+','+Math.floor(p[1]/cell))||[]){const result=near(p,original[i-1],original[i]),position=i-1+result.t;if(position+1<progress||result.d>35)continue;if(!best||result.d<best.d)best={d:result.d,position}}
  if(!best)return false;progress=Math.max(progress,best.position);
 }return true;
}
export function matchesRoute(ors,matched){
 // Mercator distances are conservative for the matching tolerance; polar or oversized traces fail closed.
 if(ors.length<2||matched.length<2||[...ors,...matched].some(p=>Math.abs(p[1])>=85))return false;
 const a=project(ors,ors[0]),b=project(matched,ors[0]);
 if(Math.hypot(a[0][0]-b[0][0],a[0][1]-b[0][1])>35||Math.hypot(a.at(-1)[0]-b.at(-1)[0],a.at(-1)[1]-b.at(-1)[1])>35)return false;
 const length=p=>p.slice(1).reduce((n,x,i)=>n+Math.hypot(x[0]-p[i][0],x[1]-p[i][1]),0),la=length(a),lb=length(b);
 if(Math.abs(la-lb)>Math.max(30,la*.01))return false;
 try{const da=dense(a),db=dense(b);return follows(da,db)&&follows(db,da)}catch{return false}
}
function matchedGeometry(data,reference){
 const routes=data.routes||[],notices=[...(data.notices||[]),...routes.flatMap(r=>[...(r.notices||[]),...(r.sections||[]).flatMap(s=>s.notices||[])])];
 if(routes.length!==1||notices.some(n=>n.severity==='critical'||/split|unmatch|couldNotMatch/i.test(n.code||'')))throw new TravelError('HERE could not match the original ORS route.',422,'route_mismatch');
 const geometry=routes[0].sections.flatMap(s=>decodeFlexible(s.polyline));
 if(!matchesRoute(reference,geometry))throw new TravelError('HERE match differs from the ORS route. Prices rejected.',422,'route_mismatch');
 return routes[0];
}
export function normalizeORS(data,request){
 if(data.type!=='FeatureCollection'||!data.features?.length)throw new TravelError('ORS returned no route.',502);
 return data.features.map(feature=>{
  const coordinates=feature.geometry?.coordinates;if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.length>50000)throw new TravelError('Invalid ORS geometry.',502);
  coordinates.forEach(point);const p=feature.properties||{};
  if(![p.summary?.distance,p.summary?.duration].every(v=>Number.isFinite(v)&&v>=0))throw new TravelError('Invalid ORS summary.',502);
  const tollways=p.extras?.tollways?.values||[],covered=tollways.length&&tollways[0][0]===0&&tollways.at(-1)[1]===coordinates.length-1&&tollways.every((v,i)=>Array.isArray(v)&&v.length===3&&v[1]>=v[0]&&(!i||v[0]===tollways[i-1][1])&&[0,1].includes(v[2]));
  const hasTolls=tollways.some(v=>v[2]===1),confirmedTollFree=!!(request.avoidTolls&&covered&&!hasTolls&&!p.warnings?.length);
  return {provider:'ors',geometry:coordinates,distanceKm:p.summary.distance/1000,durationSec:p.summary.duration,segments:p.segments||[],wayPoints:p.way_points||[0,coordinates.length-1],tollSections:tollways.filter(v=>v[2]===1).map(([start,end])=>({start,end,entry:coordinates[start],exit:coordinates[end]})),confirmedTollFree,hasTolls,tollCoverage:!!covered,warnings:p.warnings||[],profile:request.profile,avoidTolls:request.avoidTolls};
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
export function cacheExpiry(responses,records,config,now=Date.now()){
 let end=now+Math.min(30,Number(config.HERE_TOLL_CACHE_MAX_DAYS??30))*86400000;
 end=Math.min(end,now+Math.max(0,Number(config.cache_max_seconds??2592000))*1000);
 for(const response of responses){
  const control=response.headers.get('cache-control')||'',age=Math.max(0,Number(response.headers.get('age')||0));
  if(/no-store|no-cache|private/i.test(control))return now;
  const max=control.match(/(?:^|,)\s*(?:s-maxage|max-age)=(\d+)/gi)||[];
  for(const entry of max)end=Math.min(end,now+Math.max(0,Number(entry.split('=')[1])-age)*1000);
  const expires=Date.parse(response.headers.get('expires')||'');if(Number.isFinite(expires))end=Math.min(end,expires);
 }
 for(const record of records){if(record.country_code==='JPN')end=Math.min(end,now+86400000);if(record.tariff_valid_until)end=Math.min(end,Date.parse(record.tariff_valid_until))}
 return end;
}
function selectedFare(toll,vehicle,days){
 const eligible=(toll.fares||[]).filter(f=>((f.paymentMethods||[]).includes(vehicle.payment)||f.pass?.validityPeriod&&(f.paymentMethods||[]).includes('passSubscription'))&&f.price?.type==='value'&&Number.isFinite(f.price.value)&&f.price.value>=0&&/^[A-Z]{3}$/.test(f.price.currency||''));
 const covers=f=>{const period=f.pass?.validityPeriod;if(!period)return true;const n=period.count||1;return ({days:n,weeks:n*7,months:n*28,annual:365}[period.period]||0)>=days};
 const valid=eligible.filter(covers).sort((a,b)=>a.price.value-b.price.value);
 if(!valid.length)return null;return valid[0];
}
export async function pricingRecords(route,vehicle,journey){
 const records=[],seen=new Set(),occurrences=new Map();let complete=true;
 const days=Math.max(1,Math.round((Date.parse(journey.end.slice(0,10))-Date.parse(journey.start.slice(0,10)))/86400000)+1);
 for(const section of route.sections||[]){
  if((section.notices||[]).some(n=>/tollsData|currencyUnsupported/.test(n.code||'')))complete=false;
  for(const toll of section.tolls||[]){
   const names=(toll.tollSystems||[toll.tollSystemRef]).map(i=>section.tollSystems?.[i]?.name).filter(Boolean),name=names.join(' / ')||toll.tollSystem||'Unnamed toll';
   const fare=selectedFare(toll,vehicle,days),country=toll.countryCode||'',locations=toll.tollCollectionLocations||[],entry=locations[0]?.location||null,exit=locations.at(-1)?.location||null;
   const pass=!!fare?.pass?.validityPeriod&&fare.pass.returnJourney===false,vignette=pass&&(section.routingZones||[]).some(z=>z.category==='vignette'&&z.name?.toLocaleLowerCase()===name.toLocaleLowerCase());
   const identity={name,country,vehicle,payment:vehicle.payment,pass:pass?fare.pass:null,entry:pass?null:entry,exit:pass?null:exit,start:journey.start,end:journey.end};
   const base=await hash(identity),dedup=fare?.id;if(dedup&&seen.has(dedup))continue;if(dedup)seen.add(dedup);
   const occurrence=occurrences.get(base)||0;occurrences.set(base,occurrence+1);const tariffKey=pass?base:await hash({base,occurrence});
   if(!fare)complete=false;
   records.push({tariff_key:tariffKey,toll_name:name,toll_type:vignette?'vignette':pass?'pass':'road_charge',country_code:country,latitude:exit?.lat??null,longitude:exit?.lng??null,travel_direction:canonical([entry,exit]),vehicle_type:vehicle.type,vehicle_class:vehicle.class,payment_method:fare?.paymentMethods?.includes(vehicle.payment)?vehicle.payment:fare?.paymentMethods?.includes('passSubscription')?'passSubscription':vehicle.payment,price:fare?.price.value??null,currency:fare?.price.currency??null,tariff_conditions:{vehicle,pass:fare?.pass||null,locations,paymentMethods:fare?.paymentMethods||[],applicableTimes:fare?.applicableTimes||null},tariff_valid_from:null,tariff_valid_until:null,last_fetched_at:new Date().toISOString()});
  }
 }
 return {records,complete};
}
export function totalPrices(records,complete){
 const currencies=[...new Set(records.filter(r=>r.price!==null).map(r=>r.currency))],seen=new Set();let cents=0,known=0;
 for(const r of records){if(r.price===null||r.price===undefined){complete=false;continue}const id=r.tariff_key;if(['vignette','pass'].includes(r.toll_type)&&seen.has(id))continue;seen.add(id);known++;const factor=10**new Intl.NumberFormat('en',{style:'currency',currency:r.currency}).resolvedOptions().maximumFractionDigits;cents+=Math.round(Number(r.price)*factor)/factor}
 if(currencies.length!==1)complete=false;
 return {status:complete&&known?'complete':known?'partial':'unavailable',message:complete&&known?'Estimated toll cost':known?'Partial toll cost estimate.':unavailable,total:complete&&known?cents:null,knownTotal:currencies.length===1&&known?cents:null,currency:currencies.length===1?currencies[0]:null};
}
export function quotaAvailability(data,now=Date.now()){
 const c=data.settings,rows=data.usage.filter(r=>Date.parse(r.billing_period_start)<=now&&Date.parse(r.billing_period_end)>now),row=name=>rows.find(r=>r.service===name);
 const ci=Number(c.import_transaction_cost),ct=Number(c.toll_transaction_cost),ch=Number(c.handle_transaction_cost);
 const verified=c.here_enabled&&c.allowances_verified&&c.quota_owner_exclusive&&c.HERE_PAID_USAGE_ENABLED===false&&c.billing_timezone==='UTC'&&c.billing_cycle==='calendar_month_utc'&&Date.parse(c.verified_until)>now&&Date.parse(c.usage_reconciled_at)>=now-86400000&&ci>0&&ct>0&&ch>=0;
 let remaining=2499,percentage=0;
 for(const name of ['toll_cost','route_import','route_handle','subscription_total']){const r=row(name);if(!r){remaining=0;continue}const cost={toll_cost:ct,route_import:ci,route_handle:ch,subscription_total:ci+ct+ch}[name];if(name!=='subscription_total'){remaining=Math.min(remaining,r.monthly_limit-r.request_count);if(r.monthly_limit)percentage=Math.max(percentage,100*r.request_count/r.monthly_limit)}if(cost>0){remaining=Math.min(remaining,Math.floor((r.transaction_limit-r.transaction_count)/cost));if(r.transaction_limit)percentage=Math.max(percentage,100*r.transaction_count/r.transaction_limit)}}
 remaining=Math.max(0,Number.isFinite(remaining)?remaining:0);return {status:!verified?'disabled_or_unverified':remaining?'available_subject_to_rate_limits':'quota_exhausted',remaining:verified?remaining:0,percentage:Math.min(100,percentage)};
}
export function createTravelService({rpc,fetch:request=fetch,env={},now=()=>Date.now()}){
 async function config(){return await rpc('tt_travel_config',{})}
 async function rate(service,daily,minute){if(!await rpc('tt_travel_rate',{p_service:service,p_daily:daily,p_minute:minute}))throw new TravelError('Service usage limit reached. Try later.',429,'rate_limited')}
 async function provider(url,options={}){const response=await request(url,{...options,redirect:'error',signal:AbortSignal.timeout(25000)});if(!response.ok)throw new TravelError('External service unavailable ('+response.status+').',502);return response}
 async function ors(path,body,optimization=false){
  if(!env.ORS_API_KEY)throw new TravelError('OpenRouteService is not configured.',503);
  const c=await config();await rate(optimization?'ORS optimization':'ORS directions',Math.min(optimization?500:2000,Number(c[optimization?'ors_optimization_daily_limit':'ors_daily_limit'])),Math.min(40,Number(c[optimization?'ors_optimization_minute_limit':'ors_minute_limit'])));
  return (await provider('https://api.heigit.org/'+(optimization?'vroom/v0':'openrouteservice/'+path),{method:'POST',headers:{Authorization:env.ORS_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)})).json();
 }
 async function directions(user,body){
  const coordinates=body.coordinates,profile=body.profile||'driving-car';if(!profiles.includes(profile)||!Array.isArray(coordinates)||coordinates.length<2||coordinates.length>50)throw new TravelError('Use 2 to 50 stops and a supported profile.');coordinates.forEach(point);
  const routeRequest={profile,avoidTolls:body.avoidTolls===true,avoidMotorways:body.avoidMotorways===true};
  const avoid=[];if(profile==='driving-car'&&routeRequest.avoidTolls)avoid.push('tollways');if(profile==='driving-car'&&routeRequest.avoidMotorways)avoid.push('highways');
  const params={coordinates,instructions:true,language:'es',...(profile==='driving-car'?{extra_info:['tollways','waycategory','countryinfo']}:{}),...(avoid.length?{options:{avoid_features:avoid}}:{})};
  if(body.alternatives){if(coordinates.length!==2)throw new TravelError('Alternatives require two stops.');params.alternative_routes={target_count:2,share_factor:.6,weight_factor:1.4}}
  const access=body.tripId?await rpc('tt_travel_trip_access',{p_user:user,p_trip:body.tripId}):'local';if(access==='forbidden')throw new TravelError('Trip access denied.',403);
  const routes=normalizeORS(await ors('v2/directions/'+profile+'/geojson',params),routeRequest);
  for(const route of routes){
   if(access==='shared')route.tripId=body.tripId;
   if(coordinates.length>2){
    if(route.wayPoints.length!==coordinates.length||route.segments.length!==coordinates.length-1)throw new TravelError('ORS omitted multi-stop segments.',502);
    route.legs=[];
    for(let i=1;i<route.wayPoints.length;i++){
     const start=route.wayPoints[i-1],end=route.wayPoints[i],segment=route.segments[i-1];
     if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>=route.geometry.length||![segment.distance,segment.duration].every(n=>Number.isFinite(n)&&n>=0))throw new TravelError('Invalid ORS leg.',502);
     const sections=route.tollSections.filter(s=>s.end>start&&s.start<end).map(s=>({start:Math.max(s.start,start)-start,end:Math.min(s.end,end)-start,entry:route.geometry[Math.max(s.start,start)],exit:route.geometry[Math.min(s.end,end)]}));
     const leg={provider:'ors',geometry:route.geometry.slice(start,end+1),segments:[segment],profile:route.profile,avoidTolls:route.avoidTolls,tripId:route.tripId,distanceKm:segment.distance/1000,durationSec:segment.duration,tollSections:sections,hasTolls:sections.length>0,tollCoverage:route.tollCoverage,confirmedTollFree:!!(route.avoidTolls&&route.tollCoverage&&!sections.length&&!route.warnings.length),warnings:route.warnings};
     const registered=await rpc('tt_travel_route',{p_user:user,p_payload:leg});leg.token=registered.token;route.legs.push(leg);
    }
   }else{const token=await rpc('tt_travel_route',{p_user:user,p_payload:route});route.token=token.token}
  }
  return {routes};
 }
 async function geocode(body){
  const reverse=body.action==='reverse',q=String(body.query||'').trim();if(!reverse&&(q.length<2||q.length>200))throw new TravelError('Enter a place or address.');if(reverse)point(body.coordinates);
  const key=await hash({reverse,q:q.toLocaleLowerCase(),coordinates:body.coordinates||null}),cached=await rpc('tt_geocode_cache',{p_key:key});if(cached)return cached;
  if(!env.NOMINATIM_CONTACT)throw new TravelError('Configure the application contact for OSM searches.',503);
  await rate('Nominatim',5000,50);
  const url=new URL('https://nominatim.openstreetmap.org/'+(reverse?'reverse':'search'));
  url.searchParams.set('format','jsonv2');url.searchParams.set('addressdetails','1');url.searchParams.set('extratags','1');url.searchParams.set('email',env.NOMINATIM_CONTACT);
  if(reverse){url.searchParams.set('lon',body.coordinates[0]);url.searchParams.set('lat',body.coordinates[1])}else{url.searchParams.set('q',q);url.searchParams.set('limit','5')}
  const data=await(await provider(url,{headers:{'User-Agent':'TripTrail/1.0 ('+env.NOMINATIM_CONTACT+')','Accept-Language':'es'}})).json();
  const places=(reverse?[data]:data).map(p=>({name:p.name||p.display_name?.split(',')[0],osm_type:p.osm_type,osm_id:String(p.osm_id||''),lat:p.lat,lon:p.lon,display_name:p.display_name,address:p.address,extratags:p.extratags}));
  await rpc('tt_geocode_cache',{p_key:key,p_payload:places});await rpc('tt_register_osm_tolls',{p_places:places});return places;
 }
 async function optimization(body){
  const coordinates=body.coordinates,profile=body.profile||'driving-car';if(!profiles.includes(profile)||!Array.isArray(coordinates)||coordinates.length<3||coordinates.length>50)throw new TravelError('Use 3 to 50 stops.');coordinates.forEach(point);
  const data=await ors('optimization',{jobs:coordinates.slice(1,-1).map((location,i)=>({id:i+1,location})),vehicles:[{id:1,profile,start:coordinates[0],end:coordinates.at(-1)}]},true);
  if(data.unassigned?.length||!data.routes?.[0]?.steps)throw new TravelError('ORS could not assign every stop.',422);
  const order=[0,...data.routes[0].steps.filter(s=>s.type==='job').map(s=>s.id),coordinates.length-1];if(new Set(order).size!==coordinates.length)throw new TravelError('Invalid optimized stop order.',502);return {order};
 }
 async function paidCall(kind,url,options){
  const permit=await rpc('tt_reserve_here',{p_kind:kind});if(permit.status!=='authorized')throw new TravelError(quotaMessage,503,permit.status);
  if(!Number.isFinite(Date.parse(permit.send_before))||now()>=Date.parse(permit.send_before)){await rpc('tt_finish_here',{p_reservation:permit.reservation,p_success:false});throw new TravelError('The request reservation expired. Try again.',503,'reservation_expired')}
  let response;
  try{response=await provider(url,options)}catch(error){await rpc('tt_finish_here',{p_reservation:permit.reservation,p_success:false});throw error}
  await rpc('tt_finish_here',{p_reservation:permit.reservation,p_success:true});return response;
 }
 async function tolls(user,body){
  // Clients send an opaque, user-bound ORS token, never self-asserted provider geometry.
  const route=await rpc('tt_travel_route',{p_user:user,p_token:body.token});if(!route||route.provider!=='ors')throw new TravelError('Recalculate this route with ORS first.',409,'route_refresh_required');
  if(route.confirmedTollFree)return {records:[],status:'toll_free',total:0,currency:'EUR',message:'No toll roads reported by ORS/OSM.',verifiedAt:new Date(now()).toISOString(),expires_at:new Date(now()+3600000).toISOString()};
  if(route.profile!=='driving-car')return {records:[],status:'unavailable',message:unavailable,total:null};
  const vehicle=vehicleOptions(body.vehicle),journey={start:body.journey?.start,end:body.journey?.end,departure:body.departure||body.journey?.start};
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})?$/.test(journey.start||'')||!Number.isFinite(Date.parse(journey.start))||!Number.isFinite(Date.parse(journey.end))||Date.parse(journey.end)<Date.parse(journey.start))throw new TravelError('Select valid journey dates.');
  if(!Number.isFinite(Date.parse(journey.departure))||Date.parse(journey.departure)<Date.parse(journey.start)||Date.parse(journey.departure)>Date.parse(journey.end))throw new TravelError('Invalid leg departure time.');
  const key=await hash({geometry:route.geometry,vehicle,journey}),cached=await rpc('tt_toll_cache',{p_user:user,p_key:key});
  if(cached)return {...cached,...totalPrices(cached.records,cached.complete)};
  const c=await config();if(!env.SUPABASE_URL||new URL(env.SUPABASE_URL).hostname!==c.quota_project_ref+'.supabase.co'||!c.here_enabled||!c.allowances_verified||!env.HERE_API_KEY)return {records:[],status:'disabled',total:null,message:unavailable};
  await rate('HERE user:'+user,20,5);
  const token=crypto.randomUUID();if(!await rpc('tt_toll_job',{p_user:user,p_key:key,p_token:token}))return {records:[],status:'pending',total:null,message:'A matching toll quote is already being retrieved. Try again shortly.'};
  try{
   const secondCache=await rpc('tt_toll_cache',{p_user:user,p_key:key});if(secondCache)return {...secondCache,...totalPrices(secondCache.records,secondCache.complete)};
   if(route.geometry.length>50000||route.geometry.some(p=>Math.abs(p[1])>=85))throw new TravelError('Route unsupported for safe toll matching.',422);
   const projected=project(route.geometry,route.geometry[0]);if(projected.slice(1).reduce((n,p,i)=>n+Math.max(1,Math.ceil(Math.hypot(p[0]-projected[i][0],p[1]-projected[i][1])/25)),1)>150000)throw new TravelError('Route too long for safe toll matching.',422);
   const importURL=new URL('https://router.hereapi.com/v8/import');importURL.searchParams.set('apiKey',env.HERE_API_KEY);importURL.searchParams.set('return','routeHandle,polyline');importURL.searchParams.set('transportMode',vehicle.type);
   const importResponse=await paidCall('route_import',importURL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trace:route.geometry.map(([lng,lat])=>({lat,lng}))})});
   const imported=matchedGeometry(await importResponse.json(),route.geometry);if(!imported.routeHandle)throw new TravelError('HERE returned no route handle.',502);
   const priceURL=new URL('https://router.hereapi.com/v8/routes/'+encodeURIComponent(imported.routeHandle));
   for(const [k,v] of Object.entries({apiKey:env.HERE_API_KEY,return:'tolls,polyline,routingZones',spans:'countryCode,routingZones,tollSystems',transportMode:vehicle.type,departureTime:journey.departure}))priceURL.searchParams.set(k,v);
   for(const field of ['height','grossWeight','axleCount','trailerCount'])if(vehicle[field]!==undefined)priceURL.searchParams.set('vehicle['+field+']',String(vehicle[field]));
   const priceResponse=await paidCall('toll_cost',priceURL,{}),priced=matchedGeometry(await priceResponse.json(),route.geometry),result=await pricingRecords(priced,vehicle,journey);
   if(!result.records.length&&!route.confirmedTollFree)result.complete=false;
   const expires=cacheExpiry([importResponse,priceResponse],result.records,c,now());
   await rpc('tt_store_tolls',{p_user:user,p_key:key,p_records:result.records,p_expires:new Date(expires).toISOString(),p_complete:result.complete});await rpc('tt_associate_osm_tolls',{p_user:user,p_key:key});
   return {...result,...totalPrices(result.records,result.complete),expires_at:new Date(Math.min(expires>now()?expires:now()+30000,now()+300000)).toISOString(),display_only:expires<=now(),cached:false};
  }finally{await rpc('tt_toll_job',{p_user:user,p_key:key,p_token:token,p_release:true})}
 }
 return async(user,body)=>{
  if(env.HERE_ENABLED!=='true')throw new TravelError('Legacy provider disabled.',503,'disabled');
  if(!user)throw new TravelError('Sign in to use travel services.',401);
  if(!body||typeof body!=='object')throw new TravelError('Invalid request.');
  await rate('Travel user:'+user,500,60);
  if(body.action==='route')return directions(user,body);
  if(body.action==='optimize')return optimization(body);
  if(body.action==='search'||body.action==='reverse')return geocode(body);
  if(body.action==='capabilities')return {usageAdmin:await rpc('tt_travel_admin',{p_user:user})};
  if(body.action==='usage'){const data=await rpc('tt_travel_usage',{p_user:user}),availability=quotaAvailability(data,now());if(!env.HERE_API_KEY||!env.SUPABASE_URL||new URL(env.SUPABASE_URL).hostname!==data.settings.quota_project_ref+'.supabase.co'){availability.status='credentials_or_quota_authority_missing';availability.remaining=0}return {...data,availability}}
  if(body.action==='tolls'){try{return await tolls(user,body)}catch(error){if(error.status===400||error.status===401)throw error;return {status:error.code||'unavailable',records:[],total:null,message:['quota_exhausted','rate_limited'].includes(error.code)?quotaMessage:error.code==='route_refresh_required'?'Recalculate this route with ORS first.':unavailable}}}
  throw new TravelError('Unsupported travel action.');
 };
}
