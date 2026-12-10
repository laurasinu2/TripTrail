const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {parseHTML}=require(process.argv[2]||'linkedom');
const {window}=parseHTML(fs.readFileSync('index.html','utf8'));
const values=new Map(),alerts=[],calls=[];
const context=vm.createContext({window,document:window.document,localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)},console,structuredClone,crypto:require('node:crypto').webcrypto,Intl,URL,clearTimeout,setTimeout:()=>0,confirm:()=>true,alert:message=>alerts.push(message)});
const modal=window.document.querySelector('#modal');modal.showModal=()=>modal.open=true;modal.close=()=>modal.open=false;
for(const file of ['app.js','accounts.js','route-suggestions.js'])vm.runInContext(fs.readFileSync(file,'utf8'),context);
window.startTripTrailAccounts=async()=>{};vm.runInContext(fs.readFileSync('trip-cars.js','utf8'),context);
vm.runInContext("storageMode='local';globalThis.hooks={account,state,tripCars,refreshShared,resetAccount,blankTrip,render,renderTrips,openCarManager,openSettings,openExpenseModal,handleAction,reviewSuggestionCars};",context);
const h=context.hooks,$=selector=>window.document.querySelector(selector),$$=selector=>[...window.document.querySelectorAll(selector)];
const root='00000000-0000-4000-8000-000000000010',blue='00000000-0000-4000-8000-000000000020',red='00000000-0000-4000-8000-000000000030';
const base=h.blankTrip('Trip');base.stops=[{id:'start',name:'Start',lat:40,lng:0,date:'2026-06-01',time:'09:00'}];base.car.name='Green';base.people=[{id:'a',name:'Admin',share:100},{id:'m',name:'Member',share:25,inactive:true}];
const rows={tt_trips:[{id:root,admin_id:'admin',data:{...structuredClone(base),id:root},revision:0},{id:blue,admin_id:'admin',data:{...structuredClone(base),id:blue,car:{...base.car,name:'Blue'},people:[{id:'m',name:'Member',accountId:'member',share:100}]},revision:0},{id:red,admin_id:'admin',data:{...structuredClone(base),id:red,car:{...base.car,name:'Red'},people:[{id:'f',name:'Friend',accountId:'friend',share:100}]},revision:0}],tt_expenses:[{trip_id:root,id:'old',payload:{id:'old',title:'Old expense',category:'Otro',date:'2026-06-01',amount:100,paidBy:'m',shares:[{personId:'a',percent:50},{personId:'m',percent:50}]}},{trip_id:blue,id:'own',payload:{id:'own',title:'Blue expense',category:'Otro',date:'2026-06-01',amount:7,paidBy:'m',shares:[{personId:'m',percent:100}]}}],tt_trip_cars:[{trip_id:root,group_id:root},{trip_id:blue,group_id:root},{trip_id:red,group_id:root}],tt_members:[{trip_id:blue,user_id:'member'},{trip_id:red,user_id:'friend'}],tt_suggestions:[{id:'proposal',trip_id:blue,status:'pending',created_by:'member',stop:{name:'Lake',lat:41,lng:1,date:'2026-06-01',time:'10:00'},reason:'View',estimated_cost:0}],tt_suggestion_votes:[]};
h.account.user={id:'admin',email:'admin@example.com'};
function visible(table){if(h.account.user.id==='admin')return rows[table];const own=rows.tt_members.find(m=>m.user_id===h.account.user.id)?.trip_id;
 const group=id=>rows.tt_trip_cars.find(c=>c.trip_id===id)?.group_id||id;
 return rows[table].filter(r=>table==='tt_trips'?r.id===own:table==='tt_trip_cars'||table==='tt_suggestions'?!!own&&group(r.trip_id)===group(own):table==='tt_suggestion_votes'?!!own&&rows.tt_suggestions.some(s=>s.id===r.suggestion_id&&group(s.trip_id)===group(own)):r.trip_id===own)}
h.account.client={from(table){return {select(){let data=visible(table);const query={in(key,ids){data=data.filter(r=>ids.includes(r[key]));return query},eq(key,value){data=data.filter(r=>r[key]===value);return query},order(){return query},then(resolve,reject){return Promise.resolve({data:structuredClone(data)}).then(resolve,reject)}};return query}}},async rpc(name,args){
 calls.push({name,args});
 if(name==='tt_save_trip'||name==='tt_save_trip_accounts'){const row=rows.tt_trips.find(r=>r.id===args.t);row.data=structuredClone(args.trip_data);row.revision++;return {data:row.revision}}
 if(name==='tt_save_trip_cars'){
  const source=args.initial_data||rows.tt_trips.find(r=>r.id===args.t).data;
  const roster=source.people.filter(p=>!p.inactive);
  for(const car of args.cars){let row=rows.tt_trips.find(r=>r.id===car.id);if(!row){row={id:car.id,admin_id:'admin',revision:0,data:{...structuredClone(source),id:car.id,people:[]}};rows.tt_trips.push(row)}row.data.car.name=car.name;if(!rows.tt_trip_cars.some(c=>c.trip_id===car.id))rows.tt_trip_cars.push({trip_id:car.id,group_id:args.t})}
  return {data:null};
 }
 if(name==='tt_review_stop_cars'){rows.tt_suggestions.find(s=>s.id===args.s).status=args.accept_stop?'accepted':'rejected';return {data:null}}
 throw new Error('Unexpected RPC '+name);
}};
(async()=>{
 await h.refreshShared();h.state.trip=structuredClone(h.state.trips.find(t=>t.id===root));
 for(const tab of ['inicio','ruta','itinerario','gastos','balance','stats']){
  h.state.tab=tab;h.render();assert.equal($('[data-car-switch="'+root+'"]').getAttribute('aria-pressed'),'true');assert.ok($('[data-act="manage-cars"]'));
  await $('[data-car-switch="'+blue+'"]').onclick();
  assert.equal(h.state.trip.id,blue);assert.equal(h.state.tab,tab);assert.equal($('[data-car-switch="'+blue+'"]').getAttribute('aria-pressed'),'true');
  if(tab==='gastos'){assert.ok($('#panel').textContent.includes('Blue expense'));assert.ok(!$('#panel').textContent.includes('Old expense'))}
  h.state.trip=structuredClone(h.state.trips.find(t=>t.id===root));
 }
 h.renderTrips();assert.equal($$('.trip-card').length,1);assert.equal(h.state.trips.length,3);
 h.state.trip=structuredClone(h.state.trips.find(t=>t.id===root));h.openExpenseModal();assert.equal($('#e-paid').querySelectorAll('option').length,1);assert.equal($('#e-paid option').value,'a');modal.close();
 h.openExpenseModal(h.state.trip.expenses[0]);assert.equal($('#e-paid').value,'m');assert.equal($('#e-paid').querySelectorAll('option').length,2);modal.close();
 await h.openSettings();assert.equal($$('.person-row').length,1);await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);assert.equal(h.state.trip.people.find(p=>p.id==='m').inactive,true);
 await h.openCarManager();assert.equal($$('[data-car-name]').length,3);assert.equal($$('[data-person-car]').length,3);
 assert.ok($('#modalBody').textContent.includes('1. Tus coches'));assert.ok($('#modalBody').textContent.includes('2. Asignar personas'));
 assert.equal($$('.car-person-row').length,3);
 const ownerRow=$('.car-person-row');assert.ok(ownerRow.textContent.includes('Admin'));assert.ok(ownerRow.textContent.includes('admin@example.com'));
 assert.equal(ownerRow.querySelector('select').dataset.personCar,'a');
 assert.ok(ownerRow.querySelector('select').getAttribute('aria-label'));assert.equal(ownerRow.children.length,2);
 const renamed=$('[data-car-name="'+root+'"]');renamed.value='Family car';renamed.oninput();
 assert.equal($('[data-person-car="a"] option[value="'+root+'"]').textContent,'Family car');

 $('#add-car').onclick();assert.equal($$('[data-car-name]').length,4);
 const memberSelect=$('[data-person-car="m"]');memberSelect.querySelectorAll('option').forEach(option=>option.removeAttribute('selected'));memberSelect.querySelector('option[value="'+red+'"]').setAttribute('selected','');memberSelect.onchange();
 await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);
 assert.equal(calls.at(-1).name,'tt_save_trip_cars');assert.equal(calls.at(-1).args.assignments.find(a=>a.person_id==='m').car_id,red);assert.equal(calls.at(-1).args.cars.length,4);
 h.account.user={id:'friend',email:'friend@example.com'};await h.refreshShared();h.state.trip=structuredClone(h.state.trips.find(t=>t.id===red));h.state.tab='ruta';h.render();
 assert.ok($('[data-suggestion="proposal"]'));assert.equal(h.state.trips.length,1);assert.equal($('.suggestion-car-choices'),null);
 h.account.user={id:'admin',email:'admin@example.com'};await h.refreshShared();
 h.state.trip=structuredClone(h.state.trips.find(t=>t.id===root));h.state.tab='ruta';h.render();assert.ok($('[data-suggestion="proposal"]'));
 h.state.trip=structuredClone(h.state.trips.find(t=>t.id===red));h.render();assert.ok($('[data-suggestion="proposal"]'));
 h.state.trip=structuredClone(h.state.trips.find(t=>t.id===blue));h.state.tab='ruta';h.render();
 assert.ok($('.suggestion-car-choices'));assert.equal($$('.car-chip').length,5);
 const all=$('[data-act="toggle-suggestion-car"][data-car="all"]');await all.onclick({currentTarget:all});
 assert.equal($('[data-car="all"]').getAttribute('aria-pressed'),'true');
 const skip=$('[data-car="'+blue+'"]');await skip.onclick({currentTarget:skip});assert.equal($('[data-car="'+blue+'"]').getAttribute('aria-pressed'),'false');
 const approve=$('[data-act="final-suggestion"][data-choice="yes"]');await approve.onclick({currentTarget:approve});
 assert.deepEqual(alerts,[]);assert.equal(calls.at(-1).name,'tt_review_stop_cars');assert.equal(calls.at(-1).args.car_trips.length,3);assert.ok(!calls.at(-1).args.car_trips.includes(blue));
 const empty=h.blankTrip();empty.people=[];h.state.trip=empty;h.openExpenseModal();assert.match(alerts.pop(),/Asigna al menos/);
 h.account.user={id:'member',email:'member@example.com'};await h.refreshShared();h.state.trip=structuredClone(h.state.trips.find(t=>t.id===blue));
 for(const tab of ['inicio','ruta','itinerario','gastos','balance','stats']){h.state.tab=tab;h.render();assert.equal($('#active-car'),null);assert.equal($('[data-act="manage-cars"]'),null);assert.equal($('.suggestion-car-choices'),null);assert.ok($('.car-toolbar').textContent.includes('Blue'))}
 assert.equal(h.state.trips.length,1);await h.handleAction({act:'manage-cars'});assert.match(alerts.pop(),/Solo el admin/);
 h.account.user={id:'admin',email:'admin@example.com'};h.account.trips.clear();h.tripCars.rows=[];
 const noOwner=h.blankTrip('No owner record');noOwner.people=[{id:'guest',name:'Guest',share:100}];h.state.trip=noOwner;h.state.trips=[noOwner];
 await h.openCarManager();assert.equal($$('.car-person-row').length,2);
 assert.equal($('.car-person-row select').dataset.personCar,'admin');assert.ok($('.car-person-row').textContent.includes('Admin'));$('[data-modal-action="cancel"]').onclick();
 h.account.user={id:'admin',email:'admin@example.com'};h.account.trips.clear();h.tripCars.rows=[];const local=h.blankTrip('Local');h.state.trip=local;h.state.trips=[local];
 await h.openCarManager();$('#add-car').onclick();await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);
 assert.ok(calls.at(-1).args.initial_data);assert.equal(calls.at(-1).args.cars.length,2);assert.notEqual(h.state.trip.id,local.id);
 await h.resetAccount(null);assert.equal(h.tripCars.rows.length,0);assert.equal(h.tripCars.targets.size,0);
 console.log('PASS: car switching across pages, admin controls, fixed member scope, expense-history forms, person assignment, car target chips, local publishing, and logout');
})().catch(error=>{console.error(error);process.exitCode=1});
