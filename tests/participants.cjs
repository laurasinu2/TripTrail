const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {parseHTML}=require(process.argv[2]||'linkedom');
const {window}=parseHTML(fs.readFileSync('index.html','utf8'));
const values=new Map(),alerts=[];
const localStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
const context=vm.createContext({window,document:window.document,localStorage,console,structuredClone,crypto:require('node:crypto').webcrypto,Intl,clearTimeout,setTimeout,alert:message=>alerts.push(message)});
const modal=window.document.querySelector('#modal');
modal.showModal=()=>{modal.open=true};modal.close=()=>{modal.open=false};
vm.runInContext(fs.readFileSync('app.js','utf8'),context);
const source=fs.readFileSync('accounts.js','utf8');
vm.runInContext(source,context);
vm.runInContext("storageMode='local';render=()=>{};globalThis.hooks={account,state,openTripModal,openSettings,blankTrip};",context);
const h=context.hooks,$=selector=>window.document.querySelector(selector),$$=selector=>[...window.document.querySelectorAll(selector)];
let remote=[],calls=[];
h.account.client={
 from(table){return {select:async()=>({data:table==='tt_trips'?remote:[]})}},
 async rpc(name,args){
  calls.push({name,args});
  if(args.account_people?.some(p=>p.account==='missing@example.com'))return {error:new Error('Account not found')};
  const data=structuredClone(args.trip_data);
  for(const entry of args.account_people||[]){data.people.find(p=>p.id===entry.person_id).accountId='member-id'}
  remote=[{id:args.t,admin_id:'admin',data,revision:0}];return {data:null};
 }
};
(async()=>{
 h.openTripModal();assert.equal($('#addAccountPerson').disabled,true);
 $('[data-modal-action="cancel"]').onclick();
 h.account.user={id:'admin',email:'admin@example.com'};
 h.openTripModal();$('#t-name').value='Shared holiday';
 $('#addAccountPerson').onclick();assert.equal($$('.person-row').length,2);
 const ref=$('[data-account-ref]');assert.ok(ref);ref.value='friend@example.com';
 $('#addPerson').onclick();assert.equal($('[data-account-ref]').value,'friend@example.com');
 const normal=$$('.person-row').at(-1);normal.querySelector('[data-pname]').value='Guest';
 await $('[data-modal-action="save"]').onclick();
 assert.deepEqual(alerts,[]);assert.equal(calls.at(-1).name,'tt_save_trip_accounts');
 assert.equal(h.state.trip.name,'Shared holiday');assert.equal(h.state.trip.people.length,3);
 assert.equal(h.state.trip.people[1].accountId,'member-id');assert.equal(values.get('triptrail-trips-fallback'),undefined);
 await h.openSettings();assert.equal($('[data-account-ref]').value,'member-id');assert.ok($('[data-account-ref]').hasAttribute('readonly'));
 const before=h.state.trip.people.length;
 $('#addPerson').onclick();$('[data-modal-action="cancel"]').onclick();
 assert.equal(h.state.trip.people.length,before);
 await h.openSettings();
 const linked=$$('.person-row').find(row=>row.querySelector('[data-account-ref]'));
 linked.querySelector('[data-del-person]').onclick();
 await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);
 assert.equal(calls.at(-1).name,'tt_save_trip_accounts');assert.equal(calls.at(-1).args.account_people.length,0);
 assert.equal(h.state.trip.people.length,2);
 h.state.trip=h.blankTrip('Local holiday');h.state.trips=[h.state.trip];h.account.trips.clear();
 await h.openSettings();$('#addAccountPerson').onclick();$('[data-account-ref]').value='friend@example.com';
 await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);
 assert.equal(h.state.trip.people.length,2);assert.equal(calls.at(-1).args.expected_revision,null);
 const original=h.state.trip;h.openTripModal();$('#addAccountPerson').onclick();
 await $('[data-modal-action="save"]').onclick();assert.match(alerts.pop(),/email o ID/);assert.equal(h.state.trip,original);
 $('[data-account-ref]').value='missing@example.com';
 await $('[data-modal-action="save"]').onclick();assert.equal(alerts.pop(),'Account not found');assert.equal(h.state.trip,original);assert.equal(modal.open,true);
 h.account.user=null;h.account.trips.clear();h.state.trip=null;h.state.trips=[];
 h.openTripModal();$('#t-name').value='Local trip';$('#addPerson').onclick();
 await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);
 assert.equal(h.state.trip.name,'Local trip');assert.equal(h.state.trip.people.length,2);assert.ok(values.get('triptrail-trips-fallback'));
 console.log('PASS: participant forms, creating shared and local trips, sharing from settings, cancellation, validation, and removing linked people');
})().catch(error=>{console.error(error);process.exitCode=1});
