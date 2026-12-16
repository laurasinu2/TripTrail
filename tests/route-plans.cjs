const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
// Load the full production frontend in the same order as index.html. No network or browser required.
const fakeElement={dataset:{},addEventListener(){}},values=new Map(),alerts=[];
const ui=vm.createContext({console,structuredClone,crypto:require('node:crypto').webcrypto,window:{addEventListener(){}},document:{documentElement:fakeElement,querySelector:()=>fakeElement,querySelectorAll:()=>[],addEventListener(){}},localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)},setTimeout(){},clearTimeout(){},URL,Intl,alert:m=>alerts.push(m)});
const index=fs.readFileSync('index.html','utf8'),scripts=[...index.matchAll(/<script src="([^"?]+)\?v=\d+"/g)].map(x=>x[1]);
for(const script of scripts)vm.runInContext(fs.readFileSync(script,'utf8').replace('startTravel().catch(error=>alert(error.message));',''),ui,{filename:script});
const h=vm.runInContext(`({state,account,tripCars,blankTrip,initializeDayPlanner,routePlanId,routePlanName,routePlanEntries,routePlanDuplicate,routePlanActivate,routePlanSwitch,routePlanPreferred,routePlanIsPaused,routePlanPauseAutomatic,routePlanMissingCopies,routePlanSyncNotice,routePlanVisibleSuggestions,fetchRoadRoute,calculateProposalPreview,recalculateRoadRoute,routePlanRemoteCurrent,routePlanHydrateTrip,routePlanPackTrip,routePlanEncodeGeometry,routePlanDecodeGeometry,routePlanCreateSuggestion,routePlanForkLegacy,routePlanDuplicateProposals,routePlanRecoverCopies,routePlanProposalGroup,routePlanCapture,routePlanLetter,routePlanCompatible,routePlanEligibleCars,routePlanSuggestionCars,routePlanExcludeProposal,routePlanProposalForView,routePlanFindStoredStop,routeSignature,ttCommonCars,ttPairKey,ttRequestKey,ttBuildStoredCache,ttEffectivePolicy,tollLegKey,applyRouteTimings,plannerPutStop,plannerStart,cloudData,pendingSuggestions,selectedSuggestionCars,stopScopeCars,routePlanBar,routePanel,itineraryPanel,routePlanCommit,handleAction,saveTrip,idbAll,routeRequests,routeSaveRequests})`,ui);
const stop=(id,lng,time,minutes)=>({id,name:id,lat:45,lng,date:'2026-12-19',time,activityMinutes:minutes,moments:['morning'],notes:'Nota '+id});
const t=h.blankTrip('Trip'),a=stop('a',1,'08:00',0),b=stop('b',2,'10:00',90),c=stop('c',3,'13:00',60);a.isDeparture=true;b.insertAfter='a';t.stops=[a,b,c];t.startDate='2026-12-19';t.endDate='2026-12-20';t.expenses=[{id:'expense',amount:42}];t.packingItems=[{id:'skis',title:'Esquís',stopIds:['b']}];t.attachmentIds=['file'];
h.state.trip=t;h.state.trips=[t];h.state.tab='ruta';h.initializeDayPlanner(t);t.tollOptions={mode:'custom',legs:{[h.tollLegKey(a,b)]:true},profile:'driving-car'};
function makeLeg(t,from,to,minutes){return {legKey:h.tollLegKey(from,to),requestKey:h.ttRequestKey(t,from,to),durationSec:minutes*60,distanceKm:minutes,geometry:[[from.lng,from.lat],[to.lng,to.lat]],segments:[],tripId:t.id,token:'token-'+from.id}}
t.routeLegCache=[makeLeg(t,a,b,45),makeLeg(t,b,c,60)];t.routeCache=h.ttBuildStoredCache(t);h.applyRouteTimings(t);const originalSignature=h.routeSignature(t),original=structuredClone(h.routePlanCapture(t));
assert.equal(h.routePlanName(t),'Opción A');assert.equal(h.routePlanLetter(25),'Z');assert.equal(h.routePlanLetter(26),'AA');
const optionB=h.routePlanDuplicate(t);assert.equal(h.routePlanName(t),'Opción B');assert.equal(h.routePlanId(t),optionB);assert.equal(t.stops.length,3);assert.ok(t.stops.every(s=>!['a','b','c'].includes(s.id)));assert.equal(new Set(t.stops.map(s=>s.id)).size,3);
assert.equal(t.stops[1].notes,'Nota b');assert.equal(t.stops[1].activityMinutes,90);assert.equal(t.stops[1].time,'08:45');assert.equal(t.routeCache.distanceKm,105);assert.equal(t.routeCache.signature,h.routeSignature(t));assert.notEqual(h.routeSignature(t),originalSignature);assert.equal(t.routeCache.legs[0].legKey,h.tollLegKey(t.stops[0],t.stops[1]));assert.equal(t.tollOptions.legs[h.tollLegKey(t.stops[0],t.stops[1])],true);assert.equal(t.routePlans.options[0].route.routeCache.signature,originalSignature);
assert.deepEqual(JSON.parse(JSON.stringify(t.routePlans.options[0].route)),JSON.parse(JSON.stringify(original)));assert.equal(t.expenses.length,1);assert.equal(t.packingItems.length,1);assert.equal(t.attachmentIds.length,1);assert.equal(h.routePlanFindStoredStop('b',t).option.name,'Opción A');
// Edit the alternative: a different order, a new stop, hours, peajes, route bounds and date.
const second=t.stops[1],third=t.stops[2];second.activityMinutes=240;second.moments.push('night');h.plannerPutStop(t,third.id,'2026-12-20',null);t.stops.push(stop('new','4','',30));t.dayStartTimes['2026-12-20']='07:15';t.endDate='2026-12-21';t.tollOptions.mode='avoid';t.expenses.push({id:'another',amount:5});t.car.consumption=7;
assert.equal(h.routePlanActivate(t,'main'),true);assert.equal(h.routePlanName(t),'Opción A');assert.deepEqual(JSON.parse(JSON.stringify(h.routePlanCapture(t))),JSON.parse(JSON.stringify(original)));assert.equal(t.expenses.length,2);assert.equal(t.car.consumption,7);assert.equal(h.routePlanActivate(t,optionB),true);assert.equal(t.stops.length,4);assert.equal(t.stops.find(s=>s.id===second.id).activityMinutes,240);assert.equal(h.plannerStart(t,'2026-12-20'),'07:15');assert.equal(t.endDate,'2026-12-21');assert.equal(t.tollOptions.mode,'avoid');
const optionC=h.routePlanDuplicate(t);assert.equal(h.routePlanName(t),'Opción C');assert.equal(t.stops.length,4);assert.ok(!t.stops.some(s=>s.id===second.id));assert.equal(t.routePlans.options.length,3);assert.equal(t.routePlans.options.filter(o=>Object.hasOwn(o,'route')).length,2);assert.ok(!t.routePlans.options.some(o=>o.route?.routePlans));assert.equal(h.cloudData(t).routePlans.options.length,3);assert.equal(h.cloudData(t).expenses,undefined);
assert.match(h.routePlanBar(t),/>Opción A<\/option>/);assert.match(h.routePlanBar(t),/>Opción B<\/option>/);assert.match(h.routePlanBar(t),/>Opción C<\/option>/);assert.match(h.routePlanBar(t),/aria-label="Duplicar opción activa"/);assert.doesNotMatch(h.routePlanBar(t),/route-plan-head|paradas|Opciones de este coche/);assert.match(h.routePanel(),/class="route-heading-main"><h2>Ruta<\/h2><div class="route-plan-bar"/);assert.match(h.itineraryPanel(),/route-plan-select/);
// Both cars can use their main route, but neither a chosen leg nor a stop assignment may leak to B/C.
const other=h.blankTrip('Other car');other.id='other';other.stops=structuredClone(original.stops);other.tollOptions={mode:'all'};h.account.user={id:'admin'};h.account.trips=new Map([[t.id,{admin_id:'admin',data:t}],[other.id,{admin_id:'admin',data:other}]]);h.state.trips=[t,other];h.tripCars.rows=[{trip_id:t.id,group_id:other.id},{trip_id:other.id,group_id:other.id}];
assert.equal(h.routePlanCompatible(t,other),false);assert.equal(h.routePlanEligibleCars(t).length,1);assert.equal(h.stopScopeCars().length,1);assert.equal(h.ttCommonCars(t,h.ttPairKey(t.stops[0],t.stops[1])).length,1);
const proposal=(id,trip,routePlanId)=>({id,trip_id:trip,status:'pending',created_by:'admin',stop:{name:id,...(routePlanId?{routePlanId}:{})}});const sharedMain=proposal('main-idea',other.id),optionIdea=proposal('c-idea',t.id,optionC);h.account.suggestions=[sharedMain,optionIdea];assert.deepEqual(Array.from(h.pendingSuggestions(),s=>s.id),['main-idea','c-idea']);assert.deepEqual(Array.from(h.routePlanSuggestionCars(optionIdea),c=>c.trip_id),[t.id]);assert.deepEqual(Array.from(h.selectedSuggestionCars(optionIdea)),[t.id]);
assert.equal(h.routePlanActivate(t,'main'),true);assert.deepEqual(Array.from(h.pendingSuggestions(),s=>s.id),['main-idea','c-idea']);assert.equal(h.ttCommonCars(t,h.ttPairKey(t.stops[0],t.stops[1])).length,2);assert.equal(h.routePlanEligibleCars(t).length,2);
 // A newly created proposal is shared, but exclusions and insertion anchors are per plan.
 const newIdea=proposal('new-idea',t.id,'main');newIdea.stop.insertAfter='b';h.account.suggestions.push(newIdea);
 assert.equal(h.routePlanProposalForView(newIdea,t).stop.insertAfter,'b');
 h.routePlanExcludeProposal(t,'new-idea');assert.ok(!h.pendingSuggestions().some(p=>p.id==='new-idea'));
 assert.equal(h.routePlanActivate(t,optionB),true);assert.ok(h.pendingSuggestions().some(p=>p.id==='new-idea'));
 assert.equal(h.pendingSuggestions().find(p=>p.id==='new-idea').stop.insertAfter,second.id);
 assert.equal(h.routePlanActivate(t,'main'),true);

// An inherited shared default must be frozen into a copied route, not silently revert to avoid tolls.
const inherited=h.routePlanDuplicate(t);assert.equal(h.ttEffectivePolicy(t,t.stops[1],t.stops[2]).allowed,true);assert.equal(h.routePlanId(t),inherited);assert.equal(h.routePlanEligibleCars(t).length,1);
// Persist alternatives through the actual trip storage; reopening restores both the active and inactive plans.
h.account.trips.clear();h.account.user=null;h.tripCars.rows=[];vm.runInContext("storageMode='local';render=()=>{};closeModal=()=>{}",ui);
(async()=>{assert.equal(await h.routePlanCommit(x=>h.routePlanActivate(x,'main')),true);const saved=(await h.idbAll('trips'))[0];assert.equal(h.routePlanId(saved),'main');assert.ok(saved.excludedProposalIds.includes('new-idea'));assert.equal(saved.expenses.length,2);assert.equal(saved.routePlans.options.length,4);assert.equal(h.routePlanActivate(saved,optionB),true);assert.equal(saved.stops.find(s=>s.id===second.id).activityMinutes,240);assert.deepEqual(alerts,[]);
 // Shared save uses the existing revision-checked RPC and keeps actual expenses in the original row.
 h.account.user={id:'admin'};h.account.trips=new Map([[saved.id,{id:saved.id,admin_id:'admin',data:h.cloudData(saved),expenses:structuredClone(saved.expenses),revision:7}]]);h.state.trip={...structuredClone(saved),expenses:structuredClone(saved.expenses)};h.state.trips=[h.state.trip];
 let writes=0,fail=false;h.account.client={rpc:async(name,params)=>{assert.equal(name,'tt_save_trip');assert.equal(params.expenses.length,0);assert.equal(params.removed_ids.length,0);assert.equal(params.trip_data.expenses,undefined);if(fail)return {error:new Error('Revision conflict')};const row=h.account.trips.get(params.t);assert.equal(params.expected_revision,row.revision);row.data=structuredClone(params.trip_data);row.revision++;writes++;return {data:row.revision}}};
 vm.runInContext("refreshShared=async()=>{throw new Error('Unnecessary full refresh') }",ui);
 // An outstanding ORS preview is deliberately unresolved; switching still completes.
 h.routeRequests.set(saved.id+'|proposal',new Promise(()=>{}));
 assert.equal(await Promise.race([h.routePlanCommit(x=>h.routePlanActivate(x,'main')),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Blocked on ORS')),2000))]),true);assert.equal(writes,1);
 h.routeRequests.clear();assert.equal(h.account.trips.get(saved.id).data.routePlans.activeId,'main');assert.equal(h.state.trip.expenses.length,2);
 fail=true;assert.equal(await h.routePlanCommit(x=>h.routePlanActivate(x,optionC)),false);assert.equal(h.routePlanId(h.state.trip),'main');assert.equal(writes,1);assert.deepEqual(alerts,['Revision conflict']);
 // Save a duplicate using the real shared route-only write, retaining original proposals and exclusions.
 fail=false;assert.equal(await h.routePlanCommit(x=>{h.routePlanDuplicate(x);return true}),true);assert.equal(writes,2);
 assert.ok(h.state.trip.excludedProposalIds.includes('new-idea'));assert.equal(h.account.trips.get(saved.id).revision,9);
 assert.equal(h.routePlanActivate(h.state.trip,optionB),true);assert.ok(!h.state.trip.excludedProposalIds?.includes('new-idea'));
 // Switch only changes the local view; a cloud revision and all other data remain untouched.
 const remoteId=h.routePlanId(h.account.trips.get(saved.id).data),beforeWrites=writes;
 assert.equal(h.routePlanSwitch('main'),true);assert.equal(h.routePlanId(h.state.trip),'main');assert.equal(writes,beforeWrites);assert.equal(h.routePlanId(h.account.trips.get(saved.id).data),remoteId);
 const fresh=structuredClone(h.account.trips.get(saved.id).data);h.routePlanPreferred(fresh);assert.equal(h.routePlanId(fresh),'main');
 // Geometry serialization preserves every coordinate, choices and per-leg information. Includes
 // high-precision fallback and realistic repeated geometry across five route alternatives.
 const shape=Array.from({length:12000},(_,i)=>[Math.round((1+i*.00001)*1e6)/1e6,Math.round((45+i*.000003)*1e6)/1e6]);
 const leg={geometry:shape,distanceKm:80,durationSec:3600,segments:[]},cache={provider:'ors',geometry:shape.map(([x,y])=>[y,x]),legs:[leg]};
 const large={routeCache:cache,routeLegCache:[leg],routeChoices:{x:{route:leg}},routePlans:{activeId:'main',options:[{id:'main'},...Array.from({length:4},(_,i)=>({id:'opt'+i,route:{routeCache:cache,routeLegCache:[leg],routeChoices:{x:{route:leg}}}}))]}};
 const canonical=JSON.parse(JSON.stringify(large)),packed=h.routePlanPackTrip(JSON.parse(JSON.stringify(large)));
 assert.equal(packed.routePlanGeometryPool.length,1);assert.ok(JSON.stringify(packed).length<JSON.stringify(canonical).length/10);
 assert.deepEqual(JSON.parse(JSON.stringify(h.routePlanHydrateTrip(packed))),canonical);
 const precise=[[1.123456789123,45.1],[-1.987654321234,46]];assert.deepEqual(JSON.parse(JSON.stringify(h.routePlanDecodeGeometry(h.routePlanEncodeGeometry(precise)))),precise);
 // Existing Supabase table API: a new proposal is inserted as one distinct row per option.
 const records=new Map();h.account.suggestions=[];let inserted=0;
 h.account.client.from=name=>{assert.equal(name,'tt_suggestions');return {upsert:async(rows,opts)=>{assert.equal(opts.ignoreDuplicates,true);for(const row of rows){if(!records.has(row.id)){records.set(row.id,{...structuredClone(row),status:'pending'});inserted++}}return {data:null}},select:()=>({in:(field,ids)=>{const data=[...records.values()].filter(r=>ids.includes(r[field])).map(x=>structuredClone(x));return Object.assign(Promise.resolve({data}),{order:async()=>({data})})},order:async()=>({data:[...records.values()].map(x=>structuredClone(x))})})}};
 await h.routePlanCreateSuggestion(h.state.trip,{name:'Esquí nuevo',lat:45,lng:2,date:'2026-12-19',time:'10:00',activityMinutes:180},'idea',12);
 const count=h.routePlanEntries().length;assert.equal(inserted,count);assert.equal(records.size,count);
 const aCopy=h.pendingSuggestions().find(p=>p.stop.name==='Esquí nuevo');assert.equal(aCopy.stop.routePlanId,'main');assert.equal(h.routePlanSwitch(optionB),true);
 const bCopy=h.pendingSuggestions().find(p=>p.stop.name==='Esquí nuevo');assert.notEqual(bCopy.id,aCopy.id);assert.equal(h.routePlanProposalGroup(aCopy),h.routePlanProposalGroup(bCopy));
 records.get(bCopy.id).stop.date='2026-12-20';records.get(bCopy.id).stop.time='15:00';records.get(bCopy.id).status='accepted';h.account.suggestions=[...records.values()].map(x=>structuredClone(x));
 assert.ok(!h.pendingSuggestions().some(p=>p.id===bCopy.id));h.routePlanSwitch('main');assert.equal(h.pendingSuggestions().find(p=>p.id===aCopy.id).stop.date,'2026-12-19');assert.equal(h.pendingSuggestions().find(p=>p.id===aCopy.id).stop.time,'10:00');
 // Legacy v74 proposal is materialized before mutation so edits and rejection never leak.
 const legacy={id:'legacy',trip_id:h.state.trip.id,created_by:'admin',status:'pending',reason:'Legacy',estimated_cost:0,stop:{name:'Legacy',lat:45,lng:2,date:'2026-12-19',routePlanId:'main'}};records.set(legacy.id,legacy);h.account.suggestions=[...records.values()].map(x=>structuredClone(x));
 const root=await h.routePlanForkLegacy(legacy,h.state.trip);assert.equal(root.id,'legacy');assert.equal([...records.values()].filter(x=>h.routePlanProposalGroup(x)==='legacy').length,count);
 const oldInsert=inserted;await h.routePlanForkLegacy(legacy,h.state.trip);assert.equal(inserted,oldInsert);
 records.get('legacy').status='rejected';h.account.suggestions=[...records.values()].map(x=>structuredClone(x));h.routePlanSwitch(optionB);assert.equal(h.pendingSuggestions().find(p=>p.stop.name==='Legacy').status,'pending');
 // Duplicate active B with all currently pending proposals, persist the intended independent
 // rows and retry their insert safely without ever resetting existing accepted/rejected rows.
 const cv=structuredClone(h.state.trip),numPending=h.pendingSuggestions().length;h.routePlanDuplicate(cv);await h.routePlanDuplicateProposals(h.state.trip,cv);assert.equal(cv.proposalCopySeeds.length,numPending);assert.ok(cv.proposalCopySeeds.every(x=>x.stop.routePlanId===h.routePlanId(cv)));
 // Actual UI action uses the per-option RPC row, first ensuring that the server
 // active route is the one currently viewed. The other proposal remains pending.
 const legacyB=h.pendingSuggestions().find(p=>p.stop.name==='Legacy'),legacyA=records.get('legacy');
 assert.notEqual(legacyB.id,legacyA.id);
 const sharedRow=h.account.trips.get(saved.id),calls=[];
 h.account.client.rpc=async(name,params)=>{
  calls.push([name,structuredClone(params)]);
  if(name==='tt_save_trip'){assert.equal(params.expected_revision,sharedRow.revision);const hydrated=h.routePlanHydrateTrip(structuredClone(params.trip_data));sharedRow.data=hydrated;sharedRow.revision++;return {data:sharedRow.revision}}
  assert.ok(['tt_review_stop','tt_review_stop_cars'].includes(name));assert.equal(params.s,legacyB.id);assert.equal(params.accept_stop,true);
  const remote=h.account.trips.get(saved.id);assert.equal(h.routePlanId(remote.data),optionB);const proposal=records.get(params.s);proposal.status='accepted';remote.data.stops.push({...structuredClone(proposal.stop),id:proposal.id});remote.revision++;return {data:null};
 };
 vm.runInContext("refreshShared=async()=>{const r=account.trips.get(state.trip.id);state.trip={...structuredClone(r.data),id:r.id,expenses:structuredClone(r.expenses),attachmentIds:[]};state.trips=[state.trip];await routePlanRefreshSuggestions()}",ui);
 // Make remote revision object track the latest confirmed row for the mock.
 h.account.client.rpc=async(name,params)=>{
  calls.push([name,structuredClone(params)]);const remote=h.account.trips.get(saved.id);
  if(name==='tt_save_trip'){assert.equal(params.expected_revision,remote.revision);return {data:remote.revision+1}}
  assert.ok(['tt_review_stop','tt_review_stop_cars'].includes(name));assert.equal(params.s,legacyB.id);assert.equal(params.accept_stop,true);assert.equal(h.routePlanId(remote.data),optionB);
  const proposal=records.get(params.s);proposal.status='accepted';remote.data.stops.push({...structuredClone(proposal.stop),id:proposal.id});remote.revision++;return {data:null};
 };
 await h.handleAction({act:'final-suggestion',choice:'yes',id:legacyB.id});assert.ok(calls.some(([name])=>name==='tt_review_stop'||name==='tt_review_stop_cars'));assert.ok(h.state.trip.stops.some(s=>s.id===legacyB.id));assert.equal(records.get(legacyB.id).status,'accepted');assert.equal(records.get(aCopy.id).status,'pending');
 h.routePlanSwitch('main');assert.ok(h.pendingSuggestions().some(p=>p.id===aCopy.id));
 // Simulate a v75 option with durable but unsynchronized copies and missing ORS legs.
 // Site-wide render starts both route calculations; neither may access Supabase when switching.
 const target=h.routePlanEntries().find(o=>o.id===optionB),targetRoute=target.route;
 assert.ok(targetRoute);targetRoute.routeCache=null;targetRoute.routeLegCache=[];targetRoute.routeChoices={};
 const unsynced={id:'copy-not-in-db',trip_id:h.state.trip.id,created_by:'admin',reason:'Pendiente',estimated_cost:0,stop:{name:'Copia pendiente',lat:46,lng:4,date:'2026-12-19',routePlanIndependent:true,routePlanId:optionB,proposalGroupId:'copy-group'}};
 targetRoute.proposalCopySeeds=[unsynced];let network=0;
 h.account.client={rpc:async()=>{network++;throw Error('canceling statement due to statement timeout')},from:()=>{network++;throw Error('canceling statement due to statement timeout')},functions:{invoke:async()=>{network++;throw Error('canceling statement due to statement timeout')}}};
 vm.runInContext("var switchJobs=[];render=()=>{switchJobs.push(fetchRoadRoute(state.trip),calculateProposalPreview(state.trip))}",ui);
 const priorAlerts=alerts.length;assert.equal(h.routePlanSwitch(optionB),true);assert.ok(h.routePlanIsPaused());assert.equal(h.routePlanMissingCopies().length,1);assert.ok(h.pendingSuggestions().some(p=>p.id===unsynced.id&&p._pendingSync));assert.match(h.routePlanSyncNotice(),/Sincronizar propuestas/);assert.match(h.routePanel(),/Sincronizar propuestas/);
 const jobs=vm.runInContext('switchJobs',ui);await Promise.all(jobs);assert.equal(network,0);assert.equal(alerts.length,priorAlerts);
 // A second switch also ignores unsynced data, and no render retries automatically.
 assert.equal(h.routePlanSwitch('main'),true);await Promise.all(vm.runInContext('switchJobs',ui));assert.equal(network,0);assert.equal(alerts.length,priorAlerts);
 // Explicit recovery is permitted, but a timeout preserves the durable copy and
 // displays a useful inline status. Opening the option again never retries it.
 h.routePlanSwitch(optionB);await Promise.all(vm.runInContext('switchJobs',ui));assert.equal(await h.routePlanRecoverCopies(h.state.trip),false);assert.equal(h.routePlanMissingCopies().length,1);assert.match(h.routePlanSyncNotice(),/tardó demasiado/);assert.equal(alerts.length,priorAlerts);
 const failedCalls=network;h.routePlanSwitch('main');h.routePlanSwitch(optionB);await Promise.all(vm.runInContext('switchJobs',ui));assert.equal(network,failedCalls);
 // A successful explicit retry confirms only this copy; the existing proposals are retained.
 h.account.client.from=name=>({upsert:async(rows)=>{for(const r of rows)records.set(r.id,{...structuredClone(r),status:'pending'});return {data:null}},select:()=>({in:(field,ids)=>Promise.resolve({data:[...records.values()].filter(r=>ids.includes(r[field])).map(r=>structuredClone(r))})})});
 assert.equal(await h.routePlanRecoverCopies(h.state.trip),true);assert.equal(h.routePlanMissingCopies().length,0);assert.ok(h.pendingSuggestions().some(p=>p.id===unsynced.id&&!p._pendingSync));
 const version=index.match(/route-plans\.js\?v=(\d+)/)[1];assert.ok(fs.readFileSync('sw.js','utf8').includes('route-plans.js?v='+version));assert.ok(fs.readFileSync('tools/package-pages.mjs','utf8').includes("'route-plans.js'"));console.log('PASS: independent full-route copies, alphabetic labels, cache and policy remapping, switching and repeat duplication, local persistence, shared car isolation, proposal scope, no cloned expenses or people, UI and deployment assets')})().catch(err=>{console.error(err);process.exitCode=1});

