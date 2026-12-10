// Packing stays in each car's trip data so backups and sharing keep it together.
function packingItems(t=state.trip){return Array.isArray(t?.packingItems)?t.packingItems:[]}
function packingIcon(){return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M6 6h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><path d="M8 11h8v6H8zM8 6v3m8-3v3"/></svg>'}
function packingCanRemove(item){return isTripAdmin()||item.createdBy===account.user?.id}
function packingPanel(){
 const items=packingItems(),done=items.filter(i=>i.packed).length,groups=new Map();
 for(const item of items){const key=item.stopId||'';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item)}
 return `<section class="card card-pad packing-panel"><div class="section-title"><div><h2>Equipaje</h2><p>${esc(state.trip.car?.name||'Mi coche')} \u00b7 ${done} de ${items.length} preparados</p></div><button class="btn primary" data-act="add-packing" aria-label="A\u00f1adir objetos">+ A\u00f1adir</button></div>${items.length?`<div class="progress packing-progress"><span style="width:${done/items.length*100}%"></span></div>${[...groups].map(([id,rows])=>`<section class="packing-group"><div class="packing-group-heading"><h3>${esc(id?state.trip.stops.find(s=>s.id===id)?.name||rows[0].stopName||'Actividad':'Equipaje general')}</h3><span class="small muted">${rows.filter(i=>i.packed).length}/${rows.length}</span></div><div class="list">${rows.map(item=>`<div class="packing-row ${item.packed?'is-packed':''}"><label><input type="checkbox" data-packing-check="${esc(item.id)}" ${item.packed?'checked':''}><span>${esc(item.title)}</span></label>${packingCanRemove(item)?`<button class="mini-btn" data-act="remove-packing" data-id="${esc(item.id)}" aria-label="Quitar ${esc(item.title)}" title="Quitar objeto">&times;</button>`:''}</div>`).join('')}</div></section>`).join('')}`:'<div class="empty"><strong>Todo listo para preparar el viaje</strong>A\u00f1ade lo que necesitas llevar o usa el icono de mochila de una parada para preparar esa actividad.</div>'}</section>`;
}
async function changePacking(action,item){
 const trip=state.trip,actor=account.user?.id;
 if(isShared(trip)){await checked(account.client.rpc('tt_packing_item',{t:trip.id,action,item}));if(account.user?.id!==actor)return;await refreshShared()}
 else{
  const before=structuredClone(packingItems(trip));
  try{
   if(action==='add')trip.packingItems=[...before,...item.items.map(i=>({id:uid(),title:i.title,packed:false,stopId:item.stopId||null,stopName:trip.stops.find(s=>s.id===item.stopId)?.name||null,createdBy:actor||null}))];
   else if(action==='remove')trip.packingItems=before.filter(i=>i.id!==item.id);
   else trip.packingItems=before.map(i=>i.id===item.id?{...i,packed:item.packed}:i);
   await saveTrip();
  }catch(error){trip.packingItems=before;throw error}
 }
}
function openPackingEditor(stopId=null){
 const tripId=state.trip.id,stop=state.trip.stops.find(s=>s.id===stopId);if(stopId&&!stop)throw new Error('La actividad ya no existe.');
 const a=modal(stop?'Equipaje para '+stop.name:'A\u00f1adir al equipaje',`<p class="small muted">${stop?'Los objetos aparecer\u00e1n en Equipaje, dentro de esta actividad.':'Lista de cosas que quieres llevar en este coche.'}</p><div class="field"><label for="packing-names">Objetos, uno por l\u00ednea</label><textarea id="packing-names" rows="4" maxlength="8050" placeholder="Botella de agua&#10;Chaqueta&#10;Cargador" autofocus></textarea></div>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'A\u00f1adir',class:'primary'}]);
 a.cancel.onclick=closeModal;a.save.onclick=()=>accountTask(a.save,async()=>{
  if(state.trip?.id!==tripId)throw new Error('El viaje ha cambiado. Abre de nuevo el equipaje.');
  const titles=[...new Set($('#packing-names').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))];
  if(!titles.length||titles.length>50||titles.some(x=>x.length>160)||packingItems().length+titles.length>1000)throw new Error('A\u00f1ade entre 1 y 50 objetos de hasta 160 caracteres.');
  await changePacking('add',{stopId:stop?.id||null,items:titles.map(title=>({title}))});closeModal();render();
 });
}
function stopCarIds(stop){
 if(stop?.carTargets)return stop.carTargets;
 const cars=groupCars();if(!stop?.id)return cars.map(c=>c.trip_id);
 return cars.filter(c=>(c.trip_id===state.trip.id?state.trip:state.trips.find(t=>t.id===c.trip_id))?.stops.some(s=>s.id===stop.id)).map(c=>c.trip_id);
}
function stopCarFields(stop,form=false){
 const cars=groupCars(),chosen=stopCarIds(stop),all=cars.every(c=>chosen.includes(c.trip_id)),key=form?'draft':stop.id;
 return `<fieldset class="stop-car-choices" data-stop-car-scope="${esc(key)}"><legend class="small muted">Parada para</legend><label class="car-chip"><input type="checkbox" data-stop-car-all ${all?'checked':''}><span>Todos</span></label>${cars.map(c=>`<label class="car-chip"><input type="checkbox" data-stop-car-id="${c.trip_id}" ${chosen.includes(c.trip_id)?'checked':''}><span>${esc(carName(c.trip_id))}</span></label>`).join('')}${form?'':`<button type="button" class="mini-btn" data-act="apply-stop-cars" data-id="${esc(stop.id)}">Guardar</button>`}</fieldset>`;
}
function selectedStopCars(field){return [...field.querySelectorAll('[data-stop-car-id]')].filter(i=>i.checked).map(i=>i.dataset.stopCarId)}
function bindStopCarFields(){
 $$('.stop-car-choices').forEach(field=>{
  const all=field.querySelector('[data-stop-car-all]'),inputs=[...field.querySelectorAll('[data-stop-car-id]')];
  all.onchange=()=>inputs.forEach(i=>i.checked=all.checked);
  inputs.forEach(i=>i.onchange=()=>all.checked=inputs.every(x=>x.checked));
 });
}
function collectStopCars(){const field=$('[data-stop-car-scope="draft"]');return field?{carTargets:selectedStopCars(field)}:{}}
async function saveStopCars(stop,targets){
 if(!isTripAdmin())throw new Error('Solo el admin puede asignar paradas a coches.');
 if(!targets.length)throw new Error('Selecciona al menos un coche.');
 const t=state.trip,actor=account.user?.id,revisions=Object.fromEntries(groupCars().map(c=>[c.trip_id,account.trips.get(c.trip_id)?.revision]));
 await checked(account.client.rpc('tt_set_stop_cars',{t:t.id,stop_data:stop,car_trips:targets,expected_revisions:revisions,source_data:cloudData(t)}));
 if(account.user?.id!==actor)return;await refreshShared();
}
let stopScopeSave=null;
const saveWithoutStopCars=saveTrip;
saveTrip=async function(){
 const ctx=stopScopeSave;
 if(ctx&&!ctx.claimed&&ctx.trip===state.trip&&isShared()&&isTripAdmin()&&groupCars().length>1){
  ctx.claimed=true;sortStopsBySchedule(state.trip);const stop=state.trip.stops.find(s=>ctx.id?s.id===ctx.id:!ctx.before.has(s.id));if(!stop)throw new Error('No se encuentra la parada para compartir.');
  try{await saveStopCars(stop,ctx.targets)}catch(error){if(account.user?.id===ctx.actor){const remote=account.trips.get(ctx.trip.id);state.trip=remote?structuredClone({...remote.data,id:ctx.trip.id,expenses:remote.expenses||[]}):ctx.trip}throw error}return;
 }
 return saveWithoutStopCars();
};
const openWithoutStopCars=openStopModal;
openStopModal=function(stop=null){
 openWithoutStopCars(stop);
 if(!$('#s-name')||!isTripAdmin()||$('#modal').dataset.suggestion==='true'||groupCars().length<2)return;
 $('#s-address').closest('.field').insertAdjacentHTML('beforebegin',`<details class="stop-car-editor"><summary class="small">Coches de esta parada</summary>${stopCarFields(stop,true)}</details>`);bindStopCarFields();
 const button=$('[data-modal-action="save"]'),save=button.onclick;
 button.onclick=async()=>{
  const targets=collectStopCars().carTargets;if(!targets.length)return alert('Selecciona al menos un coche.');
  const ctx={trip:state.trip,actor:account.user?.id,id:state.trip.stops.some(s=>s.id===stop?.id)?stop.id:null,before:new Set(state.trip.stops.map(s=>s.id)),targets};stopScopeSave=ctx;
  try{return await save()}finally{if(stopScopeSave===ctx)stopScopeSave=null}
 };
};
const cardWithoutPacking=stopCard;
stopCard=function(stop){
 let html=cardWithoutPacking(stop),buttons=`<button type="button" class="mini-btn" data-act="stop-packing" data-id="${esc(stop.id)}" aria-label="Equipaje para ${esc(stop.name)}" title="Equipaje para esta actividad">${packingIcon()}</button>`;
 if(isTripAdmin()&&groupCars().length>1)buttons+=`<details class="stop-car-picker"><summary class="mini-btn" aria-label="Coches de ${esc(stop.name)}" title="Coches de esta parada"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 10 2-6h12l2 6M3 10h18v9H3zM6 19v3m12-3v3M6 14h2m8 0h2"/></svg></summary><div class="stop-car-popover">${stopCarFields(stop)}</div></details>`;
 return html.replace('<div class="item-actions">','<div class="item-actions">'+buttons);
};
const bindWithoutPacking=bindCommon;
bindCommon=function(){
 bindWithoutPacking();bindStopCarFields();
 $$('[data-packing-check]').forEach(input=>input.onchange=()=>{
  if(account.busy){input.checked=!!packingItems().find(i=>i.id===input.dataset.packingCheck)?.packed;return}
  const controls=$$('[data-packing-check]');controls.forEach(i=>i.disabled=true);
  return accountTask(input,async()=>{try{await changePacking('check',{id:input.dataset.packingCheck,packed:input.checked});render()}catch(error){input.checked=!input.checked;throw error}finally{controls.forEach(i=>i.disabled=false)}});
 });
};
const actionWithoutPacking=handleAction;
handleAction=async function(d){
 if(d.act==='add-packing'||d.act==='stop-packing')return openPackingEditor(d.act==='stop-packing'?d.id:null);
 if(d.act==='remove-packing')return accountTask(null,async()=>{const item=packingItems().find(i=>i.id===d.id);if(!item||!packingCanRemove(item))throw new Error('No puedes quitar este objeto.');await changePacking('remove',{id:d.id});render()});
 if(d.act==='apply-stop-cars')return accountTask(null,async()=>{const field=$$('.stop-car-choices').find(f=>f.dataset.stopCarScope===d.id),stop=state.trip.stops.find(s=>s.id===d.id);if(!field||!stop)throw new Error('No se encuentra la parada.');await saveStopCars(stop,selectedStopCars(field));render()});
 return actionWithoutPacking(d);
};
