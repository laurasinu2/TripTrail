const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const context=vm.createContext({
 structuredClone,console,clearTimeout,setTimeout,Map,Promise,
 state:{trips:[],trip:null},prefs:{},window:{startTripTrail:()=>new Promise(()=>{})},
 saveTrip:async()=>{context.localWrites++},localWrites:0,
 topbar:()=>'',renderTrips(){},render(){},handleAction(){},openSettings(){},openExpenseModal(){},openStopModal(){},openMapPicker(){},openBudget(){},openTripModal(){},peopleEditor(){},
 sanitizeTripRoute:trip=>trip, // Storage sanitization is exercised by the routing integration suite.
 idbAll:async()=>[],alert(){},sortStopsBySchedule(){},expensesForSharing:expenses=>expenses,uid:()=> 'new-trip',
});
vm.runInContext(fs.readFileSync('accounts.js','utf8')+';globalThis.hooks={account,isShared,isTripAdmin,cloudData,refreshShared,save:saveTrip,participantAccounts};',context);
const h=context.hooks;
const trip={id:'trip',name:'Test',people:[],stops:[],expenses:[{id:'one',amount:12}],attachmentIds:['local-file'],routeCache:{signature:'cached'}};
const remote={id:'trip',admin_id:'admin',data:{...trip,expenses:undefined},revision:0,expenses:structuredClone(trip.expenses)};
function setup(user='member'){
 h.account.user={id:user};h.account.trips=new Map([['trip',structuredClone(remote)]]);
 context.state.trip=structuredClone(trip);context.state.trips=[context.state.trip];
}
(async()=>{
 let inserted=[];
 h.account.client={from(table){return {
  select:async()=>({data:table==='tt_trips'?[remote]:trip.expenses.concat(inserted).map(e=>({trip_id:'trip',id:e.id,payload:e}))}),
  insert:async(row)=>{inserted.push(row.payload);return {data:null}}
 }}};
 setup();assert.equal(h.isShared(),true);assert.equal(h.isTripAdmin(),false);
 assert.equal(h.cloudData(trip).expenses,undefined);assert.equal(h.cloudData(trip).attachmentIds.length,0);
 assert.equal(h.cloudData(trip).routeCache.signature,'cached');
 context.state.trip.expenses=[];
 await assert.rejects(h.save(),/Solo el admin/);
 assert.equal(context.state.trip.expenses.length,1);assert.equal(inserted.length,0);
 context.state.trip.expenses[0].amount=1;
 await assert.rejects(h.save(),/Solo el admin/);assert.equal(inserted.length,0);
 setup();context.state.trip.expenses.push({id:'two',amount:5});await h.save();
 assert.equal(inserted.length,1);assert.equal(context.state.trip.expenses.length,2);assert.equal(context.localWrites,0);
 setup('admin');let params;
 h.account.client.rpc=async(name,args)=>{params=args;return {data:1}};
 context.state.trip.expenses[0].amount=20;
 await h.save();assert.equal(params.expenses.length,1);assert.equal(params.expenses[0].amount,20);
 setup('admin');h.account.client.rpc=async()=>({error:new Error('conflict')});
 context.state.trip.name='unsaved';await assert.rejects(h.save(),/conflict/);assert.equal(context.state.trip.name,'Test');
 setup();let release;
 h.account.client.from=()=>({select:()=>new Promise(resolve=>{release=resolve})});
 const refresh=h.refreshShared();h.account.user=null;h.account.trips.clear();
 release({data:[]});await new Promise(resolve=>setTimeout(resolve,0));release({data:[]});await refresh;
 assert.equal(h.account.trips.size,0);
 context.state.trip={id:'local'};await h.save();assert.equal(context.localWrites,1);
 assert.equal(h.participantAccounts([{id:'local',name:'Offline'}]).length,0);
 const refs=h.participantAccounts([{id:'friend',accountRef:' friend@example.com '}]);
 assert.equal(refs[0].account,'friend@example.com');
 assert.throws(()=>h.participantAccounts([{id:'friend',accountRef:' '}]),/email o ID/);
 setup('admin');params=null;
 context.state.trip.people=[{id:'friend',name:'Friend',share:0,accountRef:'member@example.com'}];
 h.account.client.from=(table)=>({select:async()=>({data:table==='tt_trips'?[remote]:[]})});
 let rpcName;h.account.client.rpc=async(name,args)=>{rpcName=name;params=args;return {data:null}};
 await h.save();assert.equal(rpcName,'tt_save_trip_accounts');assert.equal(params.account_people[0].account,'member@example.com');
 assert.equal(params.trip_data.people[0].accountRef,undefined);
 setup('admin');h.account.trips.get('trip').data.people=[{id:'friend',accountId:'member'}];
 context.state.trip.people=[];await h.save();assert.equal(rpcName,'tt_save_trip_accounts');assert.equal(params.account_people.length,0);
 h.account.trips.clear();context.state.trip={...structuredClone(trip),people:[{id:'friend',accountRef:'member@example.com'}]};
 h.account.client.rpc=async(name,args)=>{rpcName=name;params=args;return {error:new Error('Account not found')}};
 await assert.rejects(h.save(),/Account not found/);assert.equal(context.localWrites,1);assert.equal(params.expected_revision,null);
 setup('admin');h.account.client.rpc=async()=>{context.state.trip={id:'another-car',people:[],expenses:[]};return {error:new Error('late failure')}};
 await assert.rejects(h.save(),/late failure/);assert.equal(context.state.trip.id,'another-car');
 h.account.user={id:'admin'};assert.equal(h.participantAccounts([{id:'owner',accountId:'admin',accountRef:'admin'}]).length,0);
 h.account.user=null;assert.equal(h.participantAccounts([{id:'friend',accountRef:'friend@example.com'}]).length,1);
 console.log('PASS: client permissions, rollback, route cache, local storage isolation, and logout race');
})().catch(error=>{console.error(error);process.exitCode=1});
