const tripCars={rows:[],targets:new Map()};
function tripGroup(id=state.trip?.id){return tripCars.rows.find(c=>c.trip_id===id)?.group_id||id}
function groupCars(id=state.trip?.id){
  const group=tripGroup(id),rows=tripCars.rows.filter(c=>c.group_id===group);
  return rows.length?rows:[{trip_id:id,group_id:group}];
}
function carName(id){return state.trips.find(t=>t.id===id)?.car?.name||account.trips.get(id)?.data.car?.name||'Mi coche'}
const refreshWithoutCars=refreshShared;
refreshShared=async function(){
  const userId=account.user?.id,previousGroup=tripGroup();
  await refreshWithoutCars();
  if(!userId||account.user?.id!==userId)return;
  const rows=await checked(account.client.from('tt_trip_cars').select('*').order('created_at'));
  if(account.user?.id!==userId)return;
  tripCars.rows=rows;
  if(!state.trip&&previousGroup){
    const own=rows.find(c=>c.group_id===previousGroup&&state.trips.some(t=>t.id===c.trip_id));
    if(own){state.trip=structuredClone(state.trips.find(t=>t.id===own.trip_id));prefs.currentTrip=own.trip_id}
  }
};
const resetWithoutCars=resetAccount;
resetAccount=async function(user){tripCars.rows=[];tripCars.targets.clear();return resetWithoutCars(user)};
const topbarWithoutCars=topbar;
topbar=function(){
  const html=topbarWithoutCars();
  if(!state.trip)return html;
  const admin=isTripAdmin(),cars=groupCars();
  return html+`<div class="car-toolbar">${admin?`<div id="active-car" class="car-switch" role="group" aria-label="Coche activo">${cars.map(c=>`<button type="button" class="car-segment" data-car-switch="${c.trip_id}" aria-pressed="${c.trip_id===state.trip.id}">${esc(carName(c.trip_id))}</button>`).join('')}</div><button class="mini-btn" data-act="manage-cars">Coches y personas</button>`:`<span class="pill">${esc(state.trip.car?.name||'Mi coche')}</span>`}</div>`;
};
const bindWithoutCars=bindCommon;
bindCommon=function(){
  bindWithoutCars();
  $$('[data-car-switch]').forEach(button=>button.onclick=()=>{
    const target=state.trips.find(t=>t.id===button.dataset.carSwitch);
    if(!isTripAdmin()||!target||tripGroup(target.id)!==tripGroup())return;
    state.trip=structuredClone(target);prefs.currentTrip=target.id;
    localStorage.setItem('tt-car-'+tripGroup(),target.id);render();
  });
};
const tripsWithoutCars=renderTrips;
renderTrips=function(){
  const all=state.trips,groups=new Map();
  for(const trip of all){
    const key=tripGroup(trip.id),preferred=localStorage.getItem('tt-car-'+key);
    if(!groups.has(key)||trip.id===preferred)groups.set(key,trip);
  }
  state.trips=[...groups.values()];
  try{tripsWithoutCars()}finally{state.trips=all}
};
function includeCarAdmin(people,defaultCar){
  if(people.some(p=>p.accountId===account.user.id))return people;
  const own=people.find(p=>!p.accountId&&['yo','admin'].includes(p.name?.trim().toLowerCase()));
  if(own)own.accountId=account.user.id;
  else people.push({id:account.user.id,accountId:account.user.id,name:'Admin',share:0,carId:defaultCar});
  return people;
}
function carRoster(cars,members){
  const people=new Map();
  for(const car of cars){
    const data=state.trips.find(t=>t.id===car.trip_id)||account.trips.get(car.trip_id)?.data;
    for(const person of data?.people||[])if(!person.inactive&&!people.has(person.id))people.set(person.id,{...person,carId:car.trip_id});
  }
  for(const member of members)if(![...people.values()].some(p=>p.accountId===member.user_id))people.set(member.user_id,{id:member.user_id,accountId:member.user_id,name:'Cuenta '+member.user_id.slice(0,6),share:0,carId:member.trip_id});
  return includeCarAdmin([...people.values()],cars[0].trip_id);
}
async function openCarManager(){
  if(!isTripAdmin())throw new Error('Solo el admin puede administrar coches.');
  if(!account.user){openAccount();return}
  const source=structuredClone(state.trip),shared=isShared(),root=shared?tripGroup():uid();
  const existing=shared?groupCars():[{trip_id:root,group_id:root}];
  const members=shared?await checked(account.client.from('tt_members').select('*').in('trip_id',existing.map(c=>c.trip_id))):[];
  const roster=shared?carRoster(existing,members):includeCarAdmin(source.people.filter(p=>!p.inactive).map(p=>({...p,carId:root})),root);
  roster.sort((a,b)=>Number(b.accountId===account.user.id)-Number(a.accountId===account.user.id)||a.name.localeCompare(b.name));
  const cars=existing.map(c=>({id:c.trip_id,name:shared?carName(c.trip_id):source.car?.name||'Mi coche'}));
  const assignments=new Map(roster.map(p=>[p.id,p.carId]));
  const revisions=Object.fromEntries(existing.map(c=>[c.trip_id,shared?account.trips.get(c.trip_id).revision:0]));
  const a=modal('Coches y personas',`<section class="car-manager-section"><div class="section-title"><div><h3>1. Tus coches</h3><p>Pon un nombre a cada coche que vaya al viaje.</p></div><button type="button" class="mini-btn" id="add-car">+ A\u00f1adir coche</button></div><div id="car-editor" class="car-name-list"></div></section><section class="car-manager-section"><div class="section-title"><div><h3>2. Asignar personas</h3><p>Elige a la derecha el coche de cada participante.</p></div></div><div class="car-people-header" aria-hidden="true"><span>Participante</span><span>Coche asignado</span></div><div id="car-people" class="car-people-list"></div></section><p class="small muted">Los cambios se aplican al guardar. Los gastos anteriores se quedan en su coche original.${shared?'':' Se crear\u00e1 una copia compartida; tu viaje local se conserva.'}</p>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}]);
  function drawPeople(){
    $('#car-people').innerHTML=roster.map(p=>{
      const admin=p.accountId===account.user.id;
      const name=admin&&(p.name==='Admin'||p.name.trim().toLowerCase()==='yo')?account.user.email?.split('@')[0]||'Admin':p.name;
      const role=admin?'Admin':p.accountId?'Colaborador':'Persona sin cuenta';
      return `<div class="car-person-row" data-contributor="${esc(p.id)}"><div class="car-person-identity"><span class="car-person-avatar" aria-hidden="true">${esc(name.trim().slice(0,2).toUpperCase())}</span><div class="car-person-text"><label for="person-car-${esc(p.id)}">${esc(name)}</label><div class="small muted">${role}${admin&&account.user.email?' - '+esc(account.user.email):''}</div></div></div><select id="person-car-${esc(p.id)}" data-person-car="${esc(p.id)}" aria-label="Coche de ${esc(name)}">${cars.map(c=>`<option value="${c.id}" ${assignments.get(p.id)===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>`;
    }).join('');
    $$('[data-person-car]').forEach(select=>select.onchange=()=>assignments.set(select.dataset.personCar,select.value));
  }
  function drawCars(){
    $('#car-editor').innerHTML=cars.map((c,index)=>`<div class="car-name-row"><label for="car-label-${c.id}">Coche ${index+1}</label><input id="car-label-${c.id}" data-car-name="${c.id}" value="${esc(c.name)}" placeholder="Ej. Coche de Ana" required></div>`).join('');
    $$('[data-car-name]').forEach(input=>input.oninput=()=>{
      cars.find(c=>c.id===input.dataset.carName).name=input.value;
      drawPeople();
    });
    drawPeople();
  }
  drawCars();$('#add-car').onclick=()=>{cars.push({id:uid(),name:'Coche '+(cars.length+1)});drawCars()};
  a.cancel.onclick=closeModal;
  a.save.onclick=()=>accountTask(a.save,async()=>{
    const names=cars.map(c=>c.name.trim().toLowerCase());
    if(names.some(n=>!n)||new Set(names).size!==names.length)throw new Error('Pon un nombre distinto a cada coche.');
    const params={t:shared?source.id:root,expected_revisions:revisions,cars:cars.map(c=>({...c,name:c.name.trim()})),assignments:roster.map(p=>({person_id:p.id,car_id:assignments.get(p.id)}))};
    if(!shared){params.initial_data=cloudData({...source,id:root});params.initial_expenses=expensesForSharing(source.expenses)}
    await checked(account.client.rpc('tt_save_trip_cars',params));
    await refreshShared();state.trip=structuredClone(state.trips.find(t=>t.id===(shared?source.id:root)));prefs.currentTrip=state.trip.id;
    closeModal();render();
  });
}
function suggestionEligibleCars(s){return typeof routePlanSuggestionCars==='function'?routePlanSuggestionCars(s):groupCars(s.trip_id)}
function selectedSuggestionCars(s){
  if(!tripCars.targets.has(s.id)){const cars=suggestionEligibleCars(s),preferred=cars.find(c=>c.trip_id===s.trip_id)||cars.find(c=>c.trip_id===state.trip.id)||cars[0];tripCars.targets.set(s.id,new Set(preferred?[preferred.trip_id]:[]))}
  const valid=new Set(suggestionEligibleCars(s).map(c=>c.trip_id));for(const id of tripCars.targets.get(s.id))if(!valid.has(id))tripCars.targets.get(s.id).delete(id);
  if(valid.size===1)tripCars.targets.set(s.id,new Set(valid));
  return tripCars.targets.get(s.id);
}
function suggestionCarChoices(s){
  if(!isTripAdmin()||suggestionEligibleCars(s).length<2)return '';
  const cars=suggestionEligibleCars(s),selected=selectedSuggestionCars(s);
  return `<div class="suggestion-car-choices" role="group" aria-label="Coches para esta parada"><span class="small muted">Aplicar a:</span><button type="button" class="car-chip" data-act="toggle-suggestion-car" data-id="${s.id}" data-car="all" aria-pressed="${cars.every(c=>selected.has(c.trip_id))}">Todos</button>${cars.map(c=>`<button type="button" class="car-chip" style="--car-color:${routeAccountColor(c.trip_id)}" data-act="toggle-suggestion-car" data-id="${s.id}" data-car="${c.trip_id}" aria-pressed="${selected.has(c.trip_id)}">${esc(carName(c.trip_id))}</button>`).join('')}</div>`;
}
async function reviewSuggestionCars(s,accept){
  if(!isTripAdmin())throw new Error('Solo el admin puede decidir.');
  if(!tripCars.rows.some(c=>c.trip_id===s.trip_id))return checked(account.client.rpc('tt_review_stop',{s:s.id,accept_stop:accept}));
  const chosen=[...selectedSuggestionCars(s)];
  if(accept&&!chosen.length)throw new Error('Selecciona al menos un coche con esta opción activa.');
  await checked(account.client.rpc('tt_review_stop_cars',{s:s.id,accept_stop:accept,car_trips:accept?chosen:[]}));
  tripCars.targets.delete(s.id);
}
const actionWithoutCars=handleAction;
handleAction=async function(d){
  if(d.act==='manage-cars')return accountTask(null,openCarManager);
  if(d.act==='toggle-suggestion-car'){
    if(!isTripAdmin())return;
    const suggestion=pendingSuggestions().find(s=>s.id===d.id);if(!suggestion)return;
    const choices=selectedSuggestionCars(suggestion),cars=suggestionEligibleCars(suggestion);
    if(d.car==='all'){
      const all=cars.every(c=>choices.has(c.trip_id));choices.clear();if(!all)cars.forEach(c=>choices.add(c.trip_id));
    }else if(cars.some(c=>c.trip_id===d.car)){
      if(choices.has(d.car))choices.delete(d.car);else choices.add(d.car);
    }
    const card=$(`[data-suggestion="${d.id}"]`);
    if(card){card.outerHTML=suggestionCard(suggestion);bindCommon()}
    return;
  }
  if(d.act==='delete-trip'&&tripCars.rows.some(c=>c.trip_id===d.id))return accountTask(null,async()=>{
    const target=state.trips.find(t=>t.id===d.id);
    if(!target||!isTripAdmin(target))throw new Error('Solo el admin puede eliminar el viaje.');
    if(!confirm('Eliminar este viaje y todos sus coches?'))return;
    await checked(account.client.rpc('tt_delete_trip_cars',{t:d.id}));await refreshShared();state.trip=null;render();
  });
  return actionWithoutCars(d);
};
