import assert from 'node:assert/strict';
import {createTravelService,normalizeORS} from '../supabase/functions/travel-api/core.mjs';
import {parseCharge,routeTiles,matchElements,summarizeTolls} from '../supabase/functions/travel-api/osm-tolls.mjs';
const geocodes=new Map();
const requests=[],routes=new Map(),routeCache=new Map(),tiles=new Map(),catalog=new Map(),tickets=[];let serial=0,blocked=false,failOverpass=false,unknownRoute=false;
const vehicle={type:'car',class:'standard',payment:'cash'},config={HERE_ENABLED:false,ORS_ROUTE_CACHE_ENABLED:true,OVERPASS_TOLL_CACHE_DAYS:30};
const geometry=[[0,0],[.001,0],[.002,0]],road={type:'way',id:30,nodes:[1,10,2],geometry:geometry.map(([lon,lat])=>({lon,lat})),tags:{highway:'primary',toll:'yes'}},booth={type:'node',id:10,lat:0,lon:.001,tags:{barrier:'toll_booth',charge:'5.00 EUR'}};
const rpc=async(name,args)=>{
 if(name==='tt_travel_config')return config;if(name==='tt_travel_rate')return true;if(name==='tt_travel_trip_access')return 'local';
 if(name==='tt_route_cache_get')return Object.fromEntries(args.p_keys.filter(k=>routeCache.has(k)).map(k=>[k,{routes:structuredClone(routeCache.get(k))}]));
 if(name==='tt_route_cache_put'){routeCache.set(args.p_key,structuredClone(args.p_routes));return null}
 if(name==='tt_travel_route'){if(args.p_payload){const token='token-'+(++serial);routes.set(token,{user:args.p_user,route:structuredClone(args.p_payload)});return {token}}const row=routes.get(args.p_token);return row?.user===args.p_user?row.route:null}
 if(name==='tt_query_job')return {status:args.p_release?'released':'authorized'};
 if(name==='tt_api_reserve'){if(blocked)return {status:'quota_exhausted'};const ticket='ticket-'+tickets.length;tickets.push({ticket,service:args.p_service});return {status:'authorized',ticket,send_before:new Date(Date.now()+5000).toISOString()}}
 if(name==='tt_api_finish'){tickets.find(t=>t.ticket===args.p_ticket).success=args.p_success;return null}
 if(name==='tt_api_cache_hit')return null;
 if(name==='tt_overpass_cache'){if(args.p_payload){tiles.set(args.p_key,{...args.p_payload,expires_at:new Date(Date.now()+30*86400000).toISOString()});return args.p_payload}return tiles.get(args.p_key)||null}
 if(name==='tt_osm_toll_get')return Object.fromEntries(args.p_keys.filter(k=>catalog.has(k)).map(k=>[k,catalog.get(k)]));
 if(name==='tt_osm_toll_put'){for(const r of args.p_records)catalog.set(r.tariff_key,structuredClone(r));return null}
 if(name==='tt_pelias_cache'){if(args.p_payload){geocodes.set(args.p_key,args.p_payload);return null}return geocodes.get(args.p_key)||null}
 if(name==='tt_travel_admin')return false;if(name==='tt_travel_usage')throw new Error('Administrator required');throw new Error('Unexpected '+name);
};
const fetch=async(url,options)=>{
 const u=new URL(url);requests.push({u,options});assert.notEqual(u.hostname,'router.hereapi.com');
 if(u.hostname==='api.heigit.org'&&u.pathname.startsWith('/pelias/'))return new Response(JSON.stringify({type:'FeatureCollection',features:[{geometry:{type:'Point',coordinates:[2,1]},properties:{source:'openstreetmap',source_id:'node/77',name:'Test',label:'Test place'}}]}));
 if(u.hostname==='api.heigit.org'){
  const input=JSON.parse(options.body),coords=input.coordinates||geometry;
  if(u.pathname==='/vroom/v0')return new Response(JSON.stringify({routes:[{steps:[{type:'job',id:1}]}]}));
  return new Response(JSON.stringify({type:'FeatureCollection',features:[{geometry:{type:'LineString',coordinates:coords},properties:{summary:{distance:(coords.length-1)*100,duration:(coords.length-1)*60},way_points:coords.map((_,i)=>i),segments:coords.slice(1).map(()=>({distance:100,duration:60,steps:[]})),extras:unknownRoute?{}:{tollways:{values:[[0,coords.length-1,input.options?.avoid_features?.includes('tollways')?0:1]]}}}}]}));
 }
 if(u.hostname==='overpass-api.de'){if(failOverpass)throw new Error('Timeout');assert.match(options.body,/toll_booth/);return new Response(JSON.stringify({elements:[road,booth]}))}
 if(u.hostname==='nominatim.openstreetmap.org')return new Response(JSON.stringify([{osm_type:'node',osm_id:77,lat:'1',lon:'2',display_name:'Test'}]));throw new Error('Forbidden provider '+u);
};
const service=createTravelService({rpc,fetch,env:{OPENROUTESERVICE_API_KEY:'backend-key',NOMINATIM_CONTACT:'operator@example.com',HERE_ENABLED:'true',HERE_API_KEY:'ignored'},sleep:async()=>{}});
await assert.rejects(service(null,{action:'route'}),/Sign in/);
const first=await service('A',{action:'route',coordinates:geometry});assert.equal(first.routes[0].legs.length,2);assert.equal(requests.length,1);const original=JSON.stringify(first.routes[0]);
await service('B',{action:'route',coordinates:geometry,departureTime:'2027-01-01',notes:'changed'});assert.equal(requests.length,1,'cross-user normalized route cache ignores times and notes');
const inserted=await service('A',{action:'route',coordinates:[geometry[0],[.0005,0],...geometry.slice(1)]});assert.equal(requests.length,2);assert.deepEqual(JSON.parse(requests.at(-1).options.body).coordinates,[[0,0],[.0005,0],[.001,0]],'only new affected segments are routed');
const token=first.routes[0].legs[0].token,prices=await service('A',{action:'tolls',token,vehicle});assert.equal(prices.status,'partial');assert.equal(prices.knownTotal,5);const count=requests.length;
await service('A',{action:'tolls',token,vehicle});assert.equal(requests.length,count,'valid shared OSM coverage and missing prices are cached');
const other=await service('B',{action:'route',coordinates:geometry});await service('B',{action:'tolls',token:other.routes[0].legs[0].token,vehicle});assert.equal(requests.length,count,'another account reuses global OSM data');
assert.equal(JSON.stringify(first.routes[0]),original,'toll lookup never changes ORS geometry');assert.ok([...catalog.values()].every(r=>r.osm_type&&r.osm_id&&r.source==='openstreetmap_overpass'));
const free=await service('A',{action:'route',coordinates:geometry.slice(0,2),avoidTolls:true});const noCalls=requests.length;const zero=await service('A',{action:'tolls',token:free.routes[0].token});assert.equal(zero.message,'No tolls \u2014 \u20ac0');assert.equal(requests.length,noCalls);
assert.equal(parseCharge({'charge':'2 EUR/km'},vehicle).price,null);assert.equal(parseCharge({'charge':'5 EUR','charge:conditional':'2 EUR @ Su'},vehicle).price,null);assert.equal(parseCharge({'charge:hgv':'12 EUR'}, {...vehicle,type:'truck'}).price,12);assert.equal(parseCharge({'charge':'5 EUR'},vehicle,false).price,null);
const near={...booth,id:11,lat:.001};assert.equal(matchElements({geometry,tollSections:[]},[road,near]).matched.some(m=>m.element.id===11),false,'nearby tolls are not route tolls');
const bridge={...road,tags:{highway:'primary',toll:'yes',bridge:'yes',charge:'7 EUR'}};const matched=matchElements({geometry,tollSections:[{start:0,end:2}]},[bridge]);assert.equal(matched.matched.length,1);assert.equal(matched.matched[0].full,true);
assert.equal(summarizeTolls({geometry,hasTolls:true,tollSections:[{start:0,end:2}]},[{osm_type:'way',osm_id:'30',price:7,currency:'EUR',_full:true,_start:0,_end:2}],true).status,'complete');
assert.equal(summarizeTolls({geometry,hasTolls:false,tollSections:[]},[],true).message,'Toll information unavailable.');assert.equal(summarizeTolls({geometry,hasTolls:true,tollSections:[]},[],true).message,'This route contains toll roads, but pricing information is currently unavailable.');
blocked=true;await assert.rejects(service('A',{action:'route',coordinates:[[5,5],[6,6]]}),/Routing usage limit/);const blockedCount=requests.length;await service('A',{action:'route',coordinates:geometry});assert.equal(requests.length,blockedCount,'saved routes still work at quota');blocked=false;
await service('A',{action:'search',query:'Madrid'});assert.equal(requests.at(-1).u.pathname,'/pelias/v1/search');await service('A',{action:'optimize',coordinates:geometry});assert.equal(requests.at(-1).u.pathname,'/vroom/v0');
tiles.clear();failOverpass=true;const degraded=await service('A',{action:'tolls',token,vehicle});assert.notEqual(degraded.total,0);assert.ok(tickets.some(t=>t.service==='overpass'&&t.success===false));failOverpass=false;
assert.equal(requests.some(r=>r.u.hostname.includes('here')),false);assert.equal(new Set(requests.map(r=>r.u.hostname)).size,2);
console.log('PASS: ORS-only shared route/segment caching, time-only reuse, OSM toll prices and conditions, geometry matching, all pricing states, cross-user/missing-price reuse, quota degradation, failures and zero HERE requests');

assert.equal(summarizeTolls({hasTolls:true,tollSections:[{start:0,end:2}]},[{osm_type:'way',osm_id:'30',price:7,currency:'EUR',_full:true,_start:0,_end:2,_nodes:['10']},{osm_type:'node',osm_id:'10',price:7,currency:'EUR'}],true).status,'partial');

const denied=createTravelService({rpc,fetch:async()=>new Response('Denied',{status:403}),env:{OPENROUTESERVICE_API_KEY:' key ',NOMINATIM_CONTACT:' operator@example.com '}});
await assert.rejects(denied('A',{action:'search',query:'403 diagnostic'}),error=>error.code==='pelias_search_forbidden');
await assert.rejects(denied('A',{action:'route',coordinates:[[10,10],[11,11]]}),error=>error.code==='ors_directions_forbidden'&&error.message.includes('OpenRouteService'));
let sentKey;
const trimmed=createTravelService({rpc,fetch:async(url,options)=>{sentKey=options.headers.Authorization;return fetch(url,options)},env:{OPENROUTESERVICE_API_KEY:' backend-key \n'}});
await trimmed('A',{action:'search',query:'trim diagnostic'});assert.equal(sentKey,'backend-key');
const rejection=body=>createTravelService({rpc,fetch:async()=>new Response(body,{status:403}),env:{OPENROUTESERVICE_API_KEY:'key',NOMINATIM_CONTACT:'operator@example.com'}});

await assert.rejects(rejection('{"error":"Access to this API has been disallowed"}')('A',{action:'route',coordinates:[[14,14],[15,15]]}),/clave completa/);
await assert.rejects(rejection('{"error":"Daily quota exceeded"}')('A',{action:'route',coordinates:[[16,16],[17,17]]}),/quota/);
console.log('PASS: upstream denial classified without exposing keys, queries or response bodies');

await assert.rejects(service('A',{action:'osm-tolls',token:'missing-expired-token'}),error=>error.status===409&&error.code==='route_refresh_required');
