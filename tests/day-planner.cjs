const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
// No DOM/network dependencies: run the production planner and real schedule helpers.
const context=vm.createContext({console,structuredClone,state:{trip:null},compareStopSchedule:(a,b)=>(a.date+'T'+a.time).localeCompare(b.date+'T'+b.time),sortStopsBySchedule(t){t.stops.sort((a,b)=>Number(!!b.isDeparture)-Number(!!a.isDeparture)||((a.date||'')+'T'+(a.time||'')).localeCompare((b.date||'')+'T'+(b.time||'')))},saveTrip(){},openStopModal(){},stopCard(){return ''},stopList(){return ''},handleAction(){},render(){},bindCommon(){},migrateRouteFields(){},invalidateRoadRoute(t){if(t.routeCache)t.routeLegCache=t.routeCache.legs;t.routeCache=null},tollLegKey:(a,b)=>JSON.stringify([a.id,b.id]),routeProfile:()=> 'driving-car',tollAllowed:()=>true});
const app=fs.readFileSync('app.js','utf8');vm.runInContext(app.slice(app.indexOf('function stopScheduleKey'),app.indexOf('function compareStopSchedule')),context);
vm.runInContext(fs.readFileSync('itinerary-times.js','utf8'),context);vm.runInContext(fs.readFileSync('day-planner.js','utf8'),context);
const h=vm.runInContext('({initializeDayPlanner,sortStopsBySchedule,applyRouteTimings,plannerDay,plannerPutStop,plannerOrdered,plannerDates,plannerMinutes,plannerMoments,plannerStart})',context);
const d1='2026-12-18',d2='2026-12-19',d3='2026-12-20';
const stop=(id,date,time,minutes)=>({id,name:id,lat:id.charCodeAt(0),lng:0,date,time,...(minutes===undefined?{}:{activityMinutes:minutes})});
const s=stop('a',d1,'15:30',0),b=stop('b',d1,'21:30',60),c=stop('c',d2,'09:00',180),d=stop('d',d2,'13:00',30),e=stop('e',d3,'09:00',0);s.isDeparture=true;
const t={timelineVersion:2,stops:[s,b,c,d,e],startDate:d1,endDate:d3};
const route=(from,to,minutes)=>({legKey:JSON.stringify([from.id,to.id]),requestKey:JSON.stringify([from.lat,from.lng,to.lat,to.lng,'driving-car',true,false]),durationSec:minutes*60,distanceKm:minutes});
const setLegs=(...pairs)=>{t.routeLegCache=pairs.map(([a,b,m])=>route(a,b,m));t.routeCache=null};
h.initializeDayPlanner(t);assert.equal(t.timelineVersion,3);assert.equal(h.plannerStart(t,d1),'15:30');assert.equal(h.plannerStart(t,d2),'08:00');
setLegs([s,b,360],[b,c,90],[c,d,4],[d,e,60]);h.applyRouteTimings(t);
assert.equal(b.time,'21:30');assert.equal(c.time,'09:30');assert.equal(c.activityEnd,d2+'T12:30');assert.equal(d.time,'12:34');assert.equal(e.time,'09:00');
assert.equal(h.plannerPutStop(t,'d',d2,'c'),true);assert.deepEqual(Array.from(t.stops,x=>x.id),['a','b','d','c','e']);assert.equal(t.routeCache,null);assert.equal(c.routeDurationFromPrevious,0);h.applyRouteTimings(t);assert.equal(d.time,'');assert.equal(d.arrivalPending,true);assert.equal(c.time,'');assert.equal(e.time,'');
setLegs([s,b,360],[b,d,30],[d,c,20],[c,e,45]);h.applyRouteTimings(t);assert.equal(d.time,'08:30');assert.equal(c.time,'09:20');assert.equal(e.time,'08:45');
t.dayStartTimes[d2]='07:15';h.applyRouteTimings(t);assert.equal(d.time,'07:45');assert.equal(c.time,'08:35');assert.equal(d.activityEnd,d2+'T08:15');
assert.equal(h.plannerPutStop(t,'c',d3,'e'),true);h.sortStopsBySchedule(t);assert.deepEqual(Array.from(t.stops,x=>x.id),['a','b','d','c','e']);assert.equal(h.plannerDay(c),d3);setLegs([s,b,360],[b,d,30],[d,c,20],[c,e,45]);h.applyRouteTimings(t);assert.equal(c.time,'08:20');assert.equal(e.time,'12:05');assert.equal(e.activityEnd,d3+'T12:05');
assert.equal(h.plannerPutStop(t,'a',d3,null),false);c.moments=['morning','night','invalid','morning'];assert.deepEqual(Array.from(h.plannerMoments(c)),['morning','night']);assert.equal(h.plannerMinutes({activityMinutes:0}),0);assert.equal(h.plannerMinutes({}),120);
s.departureAnchor=d1+'T16:00';assert.equal(h.plannerStart(t,d1),'16:00');s.departureAnchor=null;
const p={...stop('p',d3,'',60),proposalId:'p',dayAnchor:d3,insertAfter:'c'};assert.deepEqual(Array.from(h.plannerOrdered([...t.stops,p]),x=>x.id),['a','b','d','c','p','e']);
// Schedule spillover must not silently move a card into another planned day or pretend a negative wait.
t.dayStartTimes[d3]='23:30';h.applyRouteTimings(t);assert.equal(c.date,d3);assert.equal(e.date,'2026-12-21');assert.equal(h.plannerDay(e),d3);assert.equal(e.scheduleConflict,true);assert.deepEqual(Array.from(h.plannerDates(t)),[d1,d2,d3]);
console.log('PASS: day migration, daily departure, duration propagation, reorder, cross-day move, stale route invalidation, zero duration, moments, proposals, overnight warning');
// Load the full frontend in its actual index.html script order; exercise generated route markup.
const fakeElement={dataset:{},addEventListener(){}};
const ui=vm.createContext({console,structuredClone,crypto:require('node:crypto').webcrypto,window:{addEventListener(){}},document:{documentElement:fakeElement,querySelector:()=>fakeElement,querySelectorAll:()=>[],addEventListener(){}},localStorage:{getItem:()=>null,setItem(){}},setTimeout(){},clearTimeout(){},URL,Intl});
const index=fs.readFileSync('index.html','utf8'),scripts=[...index.matchAll(/<script src="([^"?]+)\?v=\d+"/g)].map(x=>x[1]);
for(const script of scripts)vm.runInContext(fs.readFileSync(script,'utf8').replace('startTravel().catch(error=>alert(error.message));',''),ui,{filename:script});
const markup=vm.runInContext(`state.trip=blankTrip();state.trip.startDate='2026-12-18';state.trip.endDate='2026-12-20';state.trip.stops=[{id:'a',name:'Salida',type:'Parking',lat:40,lng:0,date:'2026-12-18',time:'15:30',isDeparture:true},{id:'b',name:'Ski',type:'Actividad',lat:41,lng:1,date:'2026-12-19',time:'09:00',activityMinutes:300,moments:['morning','noon']}];state.trips=[state.trip];state.tab='ruta';initializeDayPlanner(state.trip);sortStopsBySchedule(state.trip);applyRouteTimings(state.trip);stopList(state.trip.stops)`,ui);
assert.match(markup,/data-planner-day="2026-12-18"/);assert.match(markup,/data-planner-day="2026-12-20"/);assert.match(markup,/data-planner-start="2026-12-19"[^>]*value="08:00"/);assert.match(markup,/data-planner-grip="b"/);assert.doesNotMatch(markup,/data-planner-grip="a"/);assert.match(markup,/aria-label="Mañana"/);assert.match(markup,/aria-label="Mediodía"/);assert.match(markup,/Trayecto pendiente desde Salida/);assert.doesNotMatch(markup,/\+2 h/);
const field=vm.runInContext("plannerMomentField({moments:['morning','night']})",ui);assert.equal((field.match(/data-planner-moment=/g)||[]).length,6);assert.equal((field.match(/aria-pressed=\"true\"/g)||[]).length,2);
const plannerVersion=index.match(/day-planner\.js\?v=(\d+)/)[1];assert.ok(fs.readFileSync('sw.js','utf8').includes('day-planner.js?v='+plannerVersion));assert.ok(fs.readFileSync('tools/package-pages.mjs','utf8').includes("'day-planner.js'"));
console.log('PASS: full script integration, day separators including empty days, pinned departure, drag handle, six moment controls and offline/deploy packaging');
