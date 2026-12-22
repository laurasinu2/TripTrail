// Shared trips stay out of device storage so logout cannot expose another account's data.
const account = {client:null,user:null,trips:new Map(),busy:false};
function isShared(t=state.trip){return !!t && account.trips.has(t.id)}
function isTripAdmin(t=state.trip){return !isShared(t) || account.trips.get(t.id).admin_id===account.user?.id}
async function checked(request){const {data,error}=await request;if(error)throw error;return data}
async function accountTask(button,fn){
  if(account.busy)return;
  account.busy=true;if(button)button.disabled=true;
  try{await fn()}catch(error){alert(error.message||String(error))}
  finally{account.busy=false;if(button)button.disabled=false}
}
function cloudData(t){const data=sanitizeTripRoute(structuredClone(t));delete data.expenses;data.attachmentIds=[];data.people=data.people.map(p=>{delete p.accountRef;return p});return data}
async function refreshShared(){
  if(!account.user)return;
  const userId=account.user.id;
  const rows=await checked(account.client.from('tt_trips').select('*'));
  if(typeof routePlanHydrateTrip==='function')rows.forEach(row=>routePlanHydrateTrip(row.data));
  const expenses=await checked(account.client.from('tt_expenses').select('*'));
  const local=await idbAll('trips');
  if(account.user?.id!==userId)return;
  account.trips=new Map(rows.map(row=>[row.id,{...row,expenses:expenses.filter(e=>e.trip_id===row.id).map(e=>({...e.payload,id:e.id}))}]));
  const shared=rows.map(row=>({...structuredClone(row.data),id:row.id,expenses:account.trips.get(row.id).expenses,attachmentIds:[]}));
  shared.forEach(t=>{if(typeof routePlanPreferred==='function')routePlanPreferred(t);sortStopsBySchedule(t)});
  state.trips=[...local,...shared];
  if(state.trip){state.trip=structuredClone(state.trips.find(t=>t.id===state.trip.id)||null)}
}
const localSaveTrip=saveTrip;
saveTrip=async function(){
  sortStopsBySchedule(state.trip);
  const accountPeople=participantAccounts(state.trip?.people||[]);
  if(!isShared()){
    if(!accountPeople.length)return localSaveTrip();
    if(!account.user)throw new Error('Inicia sesi\u00f3n para a\u00f1adir cuentas existentes.');
    const source=state.trip,id=uid();
    await checked(account.client.rpc('tt_save_trip_accounts',{t:id,expected_revision:null,trip_data:cloudData({...source,id}),expenses:expensesForSharing(source.expenses),removed_ids:[],account_people:accountPeople}));
    await refreshShared();state.trip=structuredClone(state.trips.find(t=>t.id===id));prefs.currentTrip=id;
    return;
  }
  if(!account.user)throw new Error('Inicia sesi\u00f3n para guardar.');
  const trip=state.trip,remote=account.trips.get(trip.id);
  if(typeof routePlanRemember==='function')routePlanRemember(trip);
  try{
    const old=new Map(remote.expenses.map(e=>[e.id,e]));
    const added=trip.expenses.filter(e=>!old.has(e.id));
    if(!isTripAdmin()){
      if(trip.expenses.length!==remote.expenses.length+added.length || remote.expenses.some(e=>JSON.stringify(e)!==JSON.stringify(trip.expenses.find(x=>x.id===e.id))))throw new Error('Solo el admin puede modificar o eliminar gastos.');
      if(!added.length)return; // Route calculations may update their temporary cache.
      if(added.length!==1)throw new Error('Solo puedes a\u00f1adir un gasto cada vez.');
      await checked(account.client.from('tt_expenses').insert({trip_id:trip.id,id:added[0].id,payload:added[0]}));
    }else{
      const changed=trip.expenses.filter(e=>JSON.stringify(e)!==JSON.stringify(old.get(e.id)));
      const removedAccount=(remote.data.people||[]).some(p=>p.accountId&&!trip.people.some(x=>x.accountId===p.accountId));
      const params={t:trip.id,expected_revision:remote.revision,trip_data:cloudData(trip),expenses:changed,removed_ids:remote.expenses.filter(e=>!trip.expenses.some(x=>x.id===e.id)).map(e=>e.id)};
      if(accountPeople.length||removedAccount)params.account_people=accountPeople;
      await checked(account.client.rpc('account_people' in params?'tt_save_trip_accounts':'tt_save_trip',params));
    }
    await refreshShared();
  }catch(error){
    // Restore the last confirmed state; never present a rejected write as saved.
    const restored={...structuredClone(remote.data),id:remote.id,expenses:structuredClone(remote.expenses),attachmentIds:[]};
    if(state.trip?.id===remote.id)state.trip=restored;
    state.trips=state.trips.map(t=>t.id===remote.id?structuredClone(restored):t);
    throw error;
  }
};
function accountButton(){return `<button type="button" class="btn ghost" data-act="account">${account.user?.email?`Hi, ${esc(account.user.email.split('@')[0])}`:'Cuenta'}</button>`}
const originalTopbar=topbar;
topbar=function(){return originalTopbar().replace('<div class="top-actions">','<div class="top-actions">'+accountButton())};
const originalRenderTrips=renderTrips;
renderTrips=function(){
  originalRenderTrips();
  $('.top-actions').insertAdjacentHTML('afterbegin',accountButton());
  const caption=$('.brand .small');if(caption)caption.textContent=account.user?'Viajes locales y compartidos':'Viajes en este dispositivo';
  $$('[data-act="delete-trip"]').forEach(b=>{const t=state.trips.find(t=>t.id===b.dataset.id);if(isShared(t)&&!isTripAdmin(t))b.hidden=true});
  renderTripInvite();
  bindCommon();
};
const originalRender=render;
render=function(){
  originalRender();
  if(!isShared())return;
  $('#panel').insertAdjacentHTML('afterbegin',`<section class="card card-pad" style="margin-bottom:16px"><div class="row wrap"><span class="pill">${isTripAdmin()?'Admin':'Miembro'}</span><button class="btn" data-act="collaboration">${isTripAdmin()?'Miembros y compartir':'Miembros'}</button><button class="btn" data-act="refresh-shared">Actualizar</button></div><p class="small muted">Los miembros proponen paradas y a\u00f1aden gastos. Solo el admin modifica el viaje y elimina gastos.</p></section>`);
  if(!isTripAdmin()){
    $$('[data-act="add-stop"]').forEach(b=>b.textContent='Proponer parada');
    $$('[data-act="edit-stop"],[data-act="up-stop"],[data-act="down-stop"],[data-act="edit-expense"],[data-act="budget"],[data-act="settings"],[data-act="optimize"],[data-act="settle"]').forEach(b=>b.hidden=true);
  }
  bindCommon();
};
const originalAction=handleAction;
handleAction=async function(d){
  return accountTask(null,async()=>{
    if(d.act==='account')return openAccount();
    if(d.act==='collaboration')return openCollaboration();
    if(d.act==='refresh-shared'){await refreshShared();render();return}
    if(d.act==='open-trip'&&account.trips.has(d.id))await refreshShared();
    const target=state.trips.find(t=>t.id===d.id)||state.trip;
    if(d.act==='delete-trip'&&isShared(target)){
      if(!isTripAdmin(target))throw new Error('Solo el admin puede eliminar el viaje.');
      if(!confirm('Eliminar el viaje compartido para todos los miembros?'))return;
      await checked(account.client.from('tt_trips').delete().eq('id',target.id));await refreshShared();render();return;
    }
    if(isShared()&&!isTripAdmin()&&['settings','edit-stop','up-stop','down-stop','optimize','edit-expense','budget','settle'].includes(d.act))throw new Error('Esta acci\u00f3n requiere el admin del viaje.');
    await originalAction(d);
  });
};
function protectModalButtons(){
  $$('#modalActions button').forEach(button=>{
    const handler=button.onclick;
    if(handler)button.onclick=()=>accountTask(button,handler);
  });
}
const originalBudget=openBudget;
openBudget=function(){if(!isTripAdmin())return;originalBudget();protectModalButtons()};
function participantAccounts(people){
  return people.filter(p=>Object.hasOwn(p,'accountRef')&&!(p.accountId&&p.accountId===account.user?.id)).map(p=>{
    const reference=p.accountRef.trim();
    if(!reference)throw new Error('Introduce el email o ID de la cuenta existente.');
    return {person_id:p.id,account:reference};
  });
}
const originalPeopleEditor=peopleEditor;
peopleEditor=function(people=state.trip.people){
  return people.map(person=>originalPeopleEditor([person]).replace('</div></div></div>',`</div></div>${person.accountId||Object.hasOwn(person,'accountRef')?`<div class="field" style="grid-column:1/-1"><label for="person-account-${esc(person.id)}">Cuenta existente: email o ID</label><input id="person-account-${esc(person.id)}" data-account-ref value="${esc(person.accountRef??person.accountId??'')}" placeholder="persona@gmail.com" required ${person.accountId?'readonly':''}></div>`:''}</div>`)).join('');
};
function readPeopleEditor(){
  return $$('.person-row').map(row=>{
    const ref=$('[data-account-ref]',row),previous=state.trip?.people.find(p=>p.id===row.dataset.id);
    const person={id:row.dataset.id,name:$('[data-pname]',row).value.trim()||ref?.value.trim().split('@')[0]||'Persona',share:Number($('[data-pshare]',row).value)};
    if(!Number.isFinite(person.share)||person.share<0||person.share>100)throw new Error('El reparto debe estar entre 0 y 100.');
    if(previous?.accountId)person.accountId=previous.accountId;
    if(ref)person.accountRef=ref.value.trim();
    return person;
  });
}
function bindAccountPeople(people){
  const add=$('#addPerson');
  add.insertAdjacentHTML('afterend','<button type="button" class="btn" id="addAccountPerson">+ Cuenta existente</button>');
  const accountAdd=$('#addAccountPerson');accountAdd.disabled=!account.user;
  accountAdd.title=account.user?'Compartir el viaje con una cuenta registrada':'Inicia sesi\u00f3n para compartir el viaje';
  function redraw(next){
    $('#peopleEditor').innerHTML=peopleEditor(next);
    $$('[data-account-ref]').forEach(input=>input.disabled=!account.user);
    $$('[data-del-person]').forEach(button=>button.onclick=()=>{
      const rows=readPeopleEditor();
      if(rows.length<=1)return alert('Debe quedar al menos una persona.');
      redraw(rows.filter(p=>p.id!==button.dataset.delPerson));
    });
  }
  add.onclick=()=>redraw([...readPeopleEditor(),{id:uid(),name:'Nueva persona',share:0}]);
  accountAdd.onclick=()=>redraw([...readPeopleEditor(),{id:uid(),name:'',share:0,accountRef:''}]);
  redraw(people);
}
const originalTripModal=openTripModal;
openTripModal=function(){
  originalTripModal();
  const trip=blankTrip();
  $('#modalBody').insertAdjacentHTML('beforeend','<div class="divider"></div><div class="section-title"><h3>Viajeros</h3><button type="button" class="btn" id="addPerson">+ Persona</button></div><p class="small muted">A\u00f1adir una cuenta existente comparte el viaje al guardarlo.</p><div id="peopleEditor"></div>');
  bindAccountPeople(trip.people);
  const save=$('[data-modal-action="save"]');
  save.onclick=()=>accountTask(save,async()=>{
    trip.name=$('#t-name').value.trim()||'Nuevo viaje';trip.startDate=$('#t-start').value;trip.endDate=$('#t-end').value;trip.budget=Number($('#t-budget').value||0);
    if(!Number.isFinite(trip.budget)||trip.budget<0)throw new Error('El presupuesto debe ser positivo o cero.');
    trip.people=readPeopleEditor();participantAccounts(trip.people);
    const previous=state.trip;state.trip=trip;normalizeShares();
    try{await saveTrip()}catch(error){state.trip=previous;throw error}
    prefs.currentTrip=state.trip.id;closeModal();render();
  });
};
const originalSettings=openSettings;
openSettings=async function(){
  if(isShared()&&!isTripAdmin())return openCollaboration();
  await originalSettings();
  bindAccountPeople(state.trip.people.filter(p=>!p.inactive));
  const save=$('[data-modal-action="save"]'),handler=save.onclick;
  save.onclick=async()=>{
    const people=readPeopleEditor();participantAccounts(people);
    const previous=structuredClone(state.trip);
    state.trip.people=people.concat(state.trip.people.filter(p=>p.inactive));
    $$('.person-row').forEach((row,i)=>$('[data-pname]',row).value=people[i].name);
    try{await handler()}catch(error){state.trip=previous;throw error}
  };
  protectModalButtons();
  if(isShared()){
    const add=$('#addAttach');add.disabled=true;add.title='Los adjuntos solo est\u00e1n disponibles en viajes locales.';
  }
};
const originalExpense=openExpenseModal;
openExpenseModal=function(exp=null){
  if(isShared()&&!isTripAdmin()&&exp)return alert('Solo el admin puede editar gastos.');
  if(!exp&&!state.trip.people.some(p=>!p.inactive))return originalExpense(exp);
  originalExpense(exp);
  if(!$('#modal').open||!$('#e-amount'))return;
  const save=$('[data-modal-action="save"]'),handler=save.onclick;
  save.onclick=()=>accountTask(save,async()=>{
    const amount=Number($('#e-amount').value);
    if(!Number.isFinite(amount)||amount<=0)throw new Error('El importe debe ser mayor que cero.');
    const shares=$$('.share-input').map(i=>Number(i.value));
    if(shares.some(n=>!Number.isFinite(n)||n<0||n>100))throw new Error('Revisa los porcentajes.');
    await handler();
  });
  const del=$('[data-modal-action="delete"]'),remove=del.onclick;
  if(!isTripAdmin())del.hidden=true;
  del.onclick=()=>accountTask(del,remove);
};
const originalStop=openStopModal;
openStopModal=function(stop=null){
  $('#modal').dataset.proposalId=stop?.proposalId||'';
  $('#modal').dataset.suggestion='';
  if(!isShared()||(isTripAdmin()&&!stop?.suggestion)){originalStop(stop);protectModalButtons();return}
  $('#modal').dataset.suggestion='true';
  if(stop&&state.trip.stops.some(s=>s.id===stop.id))return alert('Solo el admin puede editar la ruta.');
  originalStop(stop);
  $('#modalTitle').textContent='Proponer parada';
  $('#modalBody').insertAdjacentHTML('beforeend',`<div class="field"><label for="proposal-reason">Motivo de la propuesta</label><textarea id="proposal-reason" maxlength="4000" required>${esc(stop?.reason||'')}</textarea></div><div class="field"><label for="proposal-cost">Coste estimado (EUR)</label><input id="proposal-cost" type="number" min="0" max="9999999999.99" step="0.01" required value="${esc(stop?.estimatedCost??'')}"></div>`);
  const proposalDate=$('#s-date'),proposalTime=$('#s-time');
  proposalDate.removeAttribute('required');
  proposalDate.closest('.field').querySelector('label').textContent='Fecha (opcional)';
  proposalDate.insertAdjacentHTML('afterend','<small class="muted">Sin fecha: se guarda como idea, sin calcular ruta.</small>');
  function syncProposalDate(){proposalTime.disabled=!proposalDate.value;if(!proposalDate.value){proposalTime.value='';$('#s-departure').checked=false}}
  proposalDate.addEventListener('input',syncProposalDate);syncProposalDate();
  const button=$('[data-modal-action="save"]');button.textContent=stop?.proposalId?'Guardar propuesta':'Enviar propuesta';const proposalDraftId=uid();
  button.onclick=()=>accountTask(button,async()=>{
    const day=$('#s-date').value;if(day)requireStopSchedule(day,$('#s-time').value);
    const name=$('#s-name').value.trim(),reason=$('#proposal-reason').value.trim(),cost=Number($('#proposal-cost').value),lat=Number($('#s-lat').value),lng=Number($('#s-lng').value);
    if(!name||!reason||!$('#proposal-cost').value||!Number.isFinite(cost)||cost<0||!$('#s-lat').value||!$('#s-lng').value||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)throw new Error('Completa el nombre, motivo, coste y coordenadas v\u00e1lidas.');
    const proposalData={...(typeof routePlanId==='function'?{routePlanId:stop?.proposalId?(account.suggestions.find(s=>s.id===stop.proposalId)?.stop?.routePlanId||'main'):routePlanId()}:{}),...stopOSMIdentity(),...collectStopLinks(),emoji:collectStopEmoji(),...(typeof collectStopTiming==='function'?collectStopTiming():{dayAnchor:null,timeAnchor:'auto',arrivalAnchor:null,departureAnchor:null,legDeparture:null,arrivalPending:false}),name,lat,lng,insertAfter:day?stop?.insertAfter||null:null,isDeparture:!!day&&$('#s-departure').checked===true,type:$('#s-type').value,date:day,time:day?$('#s-time').value:'',address:$('#s-address').value.trim(),notes:$('#s-notes').value.trim(),done:false};
    if(stop?.proposalId){const original=account.suggestions.find(s=>s.id===stop.proposalId);const metadata=original?.stop||{};for(const k of ['routePlanId','routePlanIndependent','proposalGroupId','sourceAuthorId'])if(Object.hasOwn(metadata,k))proposalData[k]=metadata[k];await checked(account.client.rpc('tt_edit_stop_proposal',{s:stop.proposalId,stop_data:proposalData,new_reason:reason,new_cost:cost}));}
    else if(typeof routePlanCreateSuggestion==='function')await routePlanCreateSuggestion(state.trip,proposalData,reason,cost,proposalDraftId);
    else await checked(account.client.from('tt_suggestions').insert({trip_id:state.trip.id,reason,estimated_cost:cost,stop:proposalData}));
    closeModal();state.tab='ruta';if(typeof routePlanRefreshSuggestions==='function'){if(stop?.proposalId)await routePlanRefreshSuggestions([stop.proposalId]);}else await refreshShared();if(typeof routePlanAllowAutomatic==='function')routePlanAllowAutomatic(state.trip);render();
  });
};
const originalMapPicker=openMapPicker;
openMapPicker=function(){
  if(isShared()&&$('#modal').dataset.suggestion==='true'){
    // Preserve proposal fields while the existing map picker recreates its form.
    const reason=$('#proposal-reason')?.value,cost=$('#proposal-cost')?.value;
    const restore=()=>{if($('#proposal-reason')){$('#proposal-reason').value=reason||'';$('#proposal-cost').value=cost||'';observer.disconnect()}};
    const observer=new MutationObserver(restore);observer.observe($('#modalBody'),{childList:true});
    $('#modal').addEventListener('close',()=>setTimeout(()=>{if(!$('#modal').open)observer.disconnect()},100),{once:true});
  }
  originalMapPicker();
};

function validInviteId(value){return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)?value.toLowerCase():null}
function inviteIdFromUrl(href){try{return validInviteId(new URL(href).searchParams.get('join'))}catch{return null}}
function tripInviteId(){return inviteIdFromUrl(window.location?.href)}
function makeTripInviteLink(id,href=window.location?.href){
 const group=validInviteId(id);if(!group)throw new Error('Invitación no válida');
 const url=new URL(href);url.search='';url.hash='';url.searchParams.set('join',group);return url.href;
}
// Email confirmation always returns to the deployed app, never localhost.
function signupRedirectUrl(invite=tripInviteId()){
 const url='https://laurasinu2.github.io/TripTrail/';
 return validInviteId(invite)?makeTripInviteLink(invite,url):url;
}
function inviteGroup(id){return typeof tripGroup==='function'?tripGroup(id):id}
function inviteMemberCar(group){
 if(!account.user)return null;
 return [...account.trips.keys()].find(id=>inviteGroup(id)===group)||null;
}
function inviteButton(label,action,primary=false){
 const button=document.createElement('button');button.type='button';button.className='btn'+(primary?' primary':'');button.textContent=label;button.onclick=action;return button;
}
function dismissTripInvite(){
 const url=new URL(window.location.href);url.searchParams.delete('join');window.history.replaceState(window.history.state,'',url.href);render();
}
function renderTripInvite(){
 const group=tripInviteId();
 if(!group)return;
 const shell=$('#app .app-shell');if(!shell)return;
 const box=document.createElement('section');box.className='card card-pad trip-invite-card';
 const title=document.createElement('h2');title.textContent='Invitación a un viaje';
 const message=document.createElement('p');message.className='muted';
 const actions=document.createElement('div');actions.className='row wrap';
 const dismiss=inviteButton('Cerrar invitación',dismissTripInvite);
 box.append(title,message,actions);shell.querySelector('.topbar')?.after(box);
 function show(text,buttons){message.textContent=text;actions.replaceChildren(...buttons,dismiss)}
 if(!account.user){
  show('Inicia sesión o crea una cuenta para solicitar acceso. El administrador debe aprobar tu solicitud.',[inviteButton('Iniciar sesión / Crear cuenta',()=>openAccount(),true)]);return;
 }
 const userId=account.user.id;
 const car=inviteMemberCar(group);
 if(car){show('Ya tienes acceso a este viaje.',[inviteButton('Abrir viaje',()=>{dismissTripInvite();handleAction({act:'open-trip',id:car})},true)]);return}
 const request=inviteButton('Solicitar acceso',()=>accountTask(request,async()=>{
  await checked(account.client.rpc('tt_request_trip_access',{t:group}));
  await refreshShared();render();
 }),true);
 const refresh=inviteButton('Comprobar autorización',()=>accountTask(refresh,async()=>{await refreshShared();render()}));
 show('Consultando tu solicitud…',[]);
 checked(account.client.from('tt_access_requests').select('status,assigned_trip_id').eq('trip_id',group).eq('user_id',userId).maybeSingle()).then(row=>{
  if(!box.isConnected||account.user?.id!==userId)return;
  if(row?.status==='pending')show('Solicitud enviada. Espera a que el administrador te autorice y te asigne un coche.',[refresh]);
  else if(row?.status==='rejected')show('El administrador ha rechazado tu solicitud.',[refresh]);
  else if(row?.status==='approved')show('La solicitud fue autorizada. Comprueba si tu acceso sigue activo.',[refresh]);
  else show('Solicita acceso al viaje. No podrás ver la ruta ni los gastos hasta que el administrador te autorice.',[request]);
 }).catch(error=>{if(box.isConnected&&account.user?.id===userId)show('No se pudo consultar la invitación: '+error.message,[refresh])});
}
async function attachTripInvites(id){
 const group=inviteGroup(id);
 if(!account.user||!account.trips.has(id)||account.trips.get(group)?.admin_id!==account.user.id)return;
 const body=$('#modalBody'),actor=account.user.id;
 if(!body)return;
 const box=document.createElement('section');box.className='trip-invite-admin';
 const title=document.createElement('h3');title.textContent='Compartir viaje';
 const help=document.createElement('p');help.className='small muted';help.textContent='Envía este enlace. Cada persona debe iniciar sesión y solicitar acceso; tú decides si entra y en qué coche.';
 const input=document.createElement('input');input.type='url';input.readOnly=true;input.value=makeTripInviteLink(group);input.setAttribute('aria-label','Enlace de invitación');
 const copy=inviteButton('Copiar enlace',async()=>{
  try{await navigator.clipboard.writeText(input.value);copy.textContent='Copiado';}
  catch{input.focus();input.select();copy.textContent='Seleccionado: copia el enlace';}
 },true);
 const linkRow=document.createElement('div');linkRow.className='trip-invite-link';linkRow.append(input,copy);
 const heading=document.createElement('h3');heading.textContent='Solicitudes de acceso';
 const list=document.createElement('div');list.className='list';list.textContent='Consultando solicitudes…';
 const refresh=inviteButton('Actualizar solicitudes',()=>loadRequests());
 box.append(title,help,linkRow,heading,refresh,list);body.prepend(box);
 async function loadRequests(){
  try{
   const rows=await checked(account.client.from('tt_access_requests').select('user_id,email,status,created_at').eq('trip_id',group).eq('status','pending').order('created_at'));
   if(!box.isConnected||account.user?.id!==actor||state.trip?.id!==id)return;
   list.replaceChildren();
   if(!rows.length){list.textContent='No hay solicitudes pendientes.';return}
   const cars=(typeof groupCars==='function'?groupCars(id):[{trip_id:id}]).filter(c=>account.trips.get(c.trip_id)?.admin_id===actor);
   for(const row of rows){
    const card=document.createElement('div');card.className='item trip-invite-request';
    const name=document.createElement('strong');name.textContent=row.email;
    const select=document.createElement('select');select.setAttribute('aria-label','Coche para '+row.email);
    for(const car of cars){const option=document.createElement('option');option.value=car.trip_id;option.textContent=typeof carName==='function'?carName(car.trip_id):'Mi coche';select.append(option)}
    select.value=cars.some(c=>c.trip_id===id)?id:cars[0]?.trip_id||'';
    const actions=document.createElement('div');actions.className='row wrap';
    const decide=(approve,button)=>accountTask(button,async()=>{
     if(account.user?.id!==actor||state.trip?.id!==id)throw new Error('Vuelve a abrir las solicitudes del viaje.');
     if(approve&&!validInviteId(select.value))throw new Error('Selecciona un coche.');
     await checked(account.client.rpc('tt_decide_trip_access',{t:group,requester:row.user_id,approve,car:approve?select.value:null}));
     await refreshShared();closeModal();render();if(state.trip?.id===id)await openCollaboration();
    });
    const accept=inviteButton('Autorizar',()=>decide(true,accept),true);
    const reject=inviteButton('Rechazar',()=>decide(false,reject));
    accept.disabled=!cars.length;actions.append(accept,reject);card.append(name,select,actions);list.append(card);
   }
  }catch(error){if(box.isConnected&&account.user?.id===actor)list.textContent='No se pudieron cargar las solicitudes: '+error.message}
 }
 await loadRequests();
}

function openAccount(){
  const configured=!!account.client;
  const actions=account.user?[{id:'logout',label:'Cerrar sesi\u00f3n'}]:[{id:'login',label:'Entrar',class:'primary'},{id:'signup',label:'Crear cuenta'}];
  const a=modal('Cuenta · v77',account.user?`<p>${esc(account.user.email)}</p><p class="small muted">El admin puede a\u00f1adirte desde Viajeros con tu email o este ID.</p><div class="field"><label for="account-id">ID de cuenta</label><input id="account-id" readonly value="${esc(account.user.id)}"></div>${state.trip&&!isShared()?'<button type="button" class="btn primary" id="share-trip">Compartir este viaje</button><p class="small muted">Se crea una copia compartida; la original permanece en este dispositivo. Los adjuntos siguen siendo locales.</p>':''}`:`${configured?'':'<p class="notice">Configura Supabase en supabase-config.js y aplica supabase/schema.sql.</p>'}<div class="field"><label for="account-email">Email</label><input id="account-email" type="email" autocomplete="email" required></div><div class="field"><label for="account-password">Contrase\u00f1a</label><input id="account-password" type="password" minlength="8" autocomplete="current-password" required></div>`,actions);
  if(account.user){
    a.logout.onclick=()=>accountTask(a.logout,async()=>{await checked(account.client.auth.signOut());await resetAccount(null);closeModal()});
    if($('#share-trip'))$('#share-trip').onclick=e=>accountTask(e.currentTarget,async()=>{
      const source=structuredClone(state.trip),id=crypto.randomUUID();
      // Initial data and expenses are created together by the database RPC.
      await checked(account.client.rpc('tt_create_trip',{t:id,trip_data:cloudData({...source,id}),expenses:expensesForSharing(source.expenses)}));
      await refreshShared();state.trip=structuredClone(state.trips.find(t=>t.id===id));prefs.currentTrip=id;closeModal();render();
    });
    return;
  }
  for(const mode of ['login','signup']){
    a[mode].disabled=!configured;
    a[mode].onclick=()=>accountTask(a[mode],async()=>{
      const email=$('#account-email'),password=$('#account-password');
      if(!email.reportValidity()||!password.reportValidity())return;
      const credentials={email:email.value.trim(),password:password.value};
      const result=await checked(mode==='login'?account.client.auth.signInWithPassword(credentials):account.client.auth.signUp({...credentials,options:{emailRedirectTo:signupRedirectUrl()}}));
      if(result.session){await resetAccount(result.user);closeModal()}
      else alert('Revisa tu email para confirmar la cuenta y despu\u00e9s inicia sesi\u00f3n.');
    });
  }
}
async function resetAccount(user){
  account.user=user;account.trips.clear();state.trip=null;prefs.currentTrip='';state.trips=await idbAll('trips');
  render();
  if(user){await refreshShared();render()}
}
async function openCollaboration(){
  if(!isShared())return openAccount();
  const id=state.trip.id,admin=isTripAdmin();
  const members=await checked(account.client.from('tt_members').select('user_id').eq('trip_id',id));
  const a=modal('Miembros',`<p>Admin: ${esc(account.trips.get(id).admin_id)}</p><div class="list">${members.map(m=>`<div class="item"><span>${esc(m.user_id)}</span>${admin?`<button type="button" class="mini-btn" data-remove-member="${esc(m.user_id)}">Quitar</button>`:''}</div>`).join('')}</div>${admin?'<button type="button" class="btn" id="add-member">A\u00f1adir desde Viajeros</button>':''}`,[{id:'close',label:'Cerrar'}]);
  a.close.onclick=closeModal;
  if(admin){
    $('#add-member').onclick=()=>{closeModal();return openSettings()};
    $$('[data-remove-member]').forEach(button=>button.onclick=()=>accountTask(button,async()=>{
      if(state.trip.people.some(p=>p.accountId===button.dataset.removeMember)){
        closeModal();await openSettings();
        alert('Quita la persona vinculada en Viajeros y guarda los cambios para revocar su acceso.');
        return;
      }
      await checked(account.client.from('tt_members').delete().eq('trip_id',id).eq('user_id',button.dataset.removeMember));
      closeModal();await openCollaboration();
    }));
  }
  if(admin)await attachTripInvites(id);
}
window.startTripTrailAccounts=async()=>{
  await window.startTripTrail();
  if(!window.__triptrailBooted)return;
  if(tripInviteId()){state.trip=null;prefs.currentTrip='';render()}
  const config=window.TRIPTRAIL_SUPABASE;
  if(!config?.url||!window.supabase)return;
  account.client=window.supabase.createClient(config.url,config.publishableKey);
  if(tripInviteId())render();
  try{
    const {session}=await checked(account.client.auth.getSession());
    if(session)await resetAccount(session.user);
  }catch(error){alert('No se pudo cargar la cuenta: '+error.message)}
  account.client.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_OUT')setTimeout(()=>resetAccount(null).catch(e=>alert(e.message)),0);
    if(event==='SIGNED_IN'&&session?.user.id!==account.user?.id)setTimeout(()=>resetAccount(session.user).catch(e=>alert(e.message)),0);
  });
};

