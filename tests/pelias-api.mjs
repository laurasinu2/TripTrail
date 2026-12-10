import assert from 'node:assert/strict';
import {createTravelService,normalizePelias} from '../supabase/functions/travel-api/core.mjs';
const cache=new Map(),calls=[],reserved=[],finished=[];let quota=false;
const rpc=async(name,args)=>{
 if(name==='tt_travel_rate')return true;if(name==='tt_query_job')return {status:'authorized'};
 if(name==='tt_pelias_cache'){if(args.p_payload){cache.set(args.p_key,args.p_payload);return null}return cache.get(args.p_key)||null}
 if(name==='tt_api_cache_hit')return null;
 if(name==='tt_api_reserve'){if(quota)return {status:'quota_exhausted'};reserved.push(args.p_service);return {status:'authorized',ticket:String(reserved.length),send_before:new Date(Date.now()+5000).toISOString()}}
 if(name==='tt_api_finish'){finished.push(args);return null}throw Error(name);
};
const fetch=async(url,options)=>{const u=new URL(url);assert.equal(u.origin,'https://api.heigit.org');assert.equal(options.headers.Authorization,'private-key');assert.equal(u.searchParams.has('api_key'),false);calls.push(u);return Response.json({type:'FeatureCollection',features:[{geometry:{type:'Point',coordinates:[-3.7,40.4]},properties:{source:'openstreetmap',source_id:'node/123',label:'Madrid',name:'Madrid'}},{geometry:{type:'Point',coordinates:[2.3,48.8]},properties:{source:'whosonfirst',source_id:'123',label:'Paris'}}]})};
const service=createTravelService({rpc,fetch,env:{OPENROUTESERVICE_API_KEY:' private-key '}});
const first=await service('A',{action:'search',query:'Madrid'});assert.equal(first[0].osm_type,'node');assert.equal(first[0].osm_id,'123');assert.equal(first[1].osm_id,null);await service('B',{action:'search',query:'Madrid'});assert.equal(calls.length,1);
await assert.rejects(service('A',{action:'autocomplete',query:'Ma'}),/three/);assert.equal(calls.length,1);
await service('A',{action:'autocomplete',query:'Mad'});await service('A',{action:'reverse',coordinates:[-3.7,40.4]});assert.deepEqual(reserved,['pelias_search','pelias_autocomplete','pelias_reverse']);assert.equal(calls[1].pathname,'/pelias/v1/autocomplete');assert.equal(calls[2].searchParams.get('point.lon'),'-3.7');assert.equal(finished.length,3);
quota=true;await assert.rejects(service('A',{action:'search',query:'Tokyo'}),/temporarily unavailable/);await service('B',{action:'search',query:'Madrid'});assert.equal(calls.length,3);
const ac=new AbortController();ac.abort();await assert.rejects(createTravelService({rpc,fetch,env:{OPENROUTESERVICE_API_KEY:'private-key'},signal:ac.signal})('A',{action:'search',query:'Berlin'}));assert.equal(calls.length,3);
assert.equal(normalizePelias({type:'FeatureCollection',features:[{geometry:{type:'Point',coordinates:[1,2]},properties:{source:'openstreetmap',source_id:'123'}}]})[0].osm_id,null);
console.log('PASS: all Pelias endpoints, backend auth only, separate counters, minimum length, shared cache, quota blocking, cancellation, reliable OSM identity and non-OSM results');
