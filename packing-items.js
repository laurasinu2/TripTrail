// Packing stays in each car's trip data so backups and sharing keep it together.
function packingItems(t=state.trip){const data=packingCatalogFor(t)||t;return Array.isArray(data?.packingItems)?data.packingItems:[]}
// The cloud inventory is canonical and never written into per-car trip documents.
const packingCatalogCache=new Map(),packingCatalogPending=new Map(),packingCatalogErrors=new Map();
let packingCatalogEpoch=0;
function packingCatalogKey(t){return (account.user?.id||'')+'|'+t.id}
function packingCatalogFor(t){return t&&isShared(t)?packingCatalogCache.get(packingCatalogKey(t))||null:null}
function packingCatalogError(t=state.trip){return t&&isShared(t)?packingCatalogErrors.get(packingCatalogKey(t)):null}
function validPackingCatalog(data){return Array.isArray(data?.packingItems)&&Array.isArray(data?.packingContainers)}
async function loadPackingCatalog(t=state.trip,force=false){
 if(!t||!isShared(t)||!account.user)return null;
 const key=packingCatalogKey(t);if(!force&&packingCatalogCache.has(key))return packingCatalogCache.get(key);
 if(packingCatalogPending.has(key))return packingCatalogPending.get(key);
 const actor=account.user.id,epoch=packingCatalogEpoch;
 const job=Promise.resolve().then(async()=>{
  try{
   const data=await checked(account.client.rpc('tt_packing_group',{t:t.id,action:'read',payload:{}}));
   if(account.user?.id!==actor||packingCatalogEpoch!==epoch)return null;
   if(!validPackingCatalog(data))throw new Error('Invalid packing catalog');
   packingCatalogCache.set(key,data);packingCatalogErrors.delete(key);return data;
  }catch(error){if(account.user?.id===actor&&packingCatalogEpoch===epoch)packingCatalogErrors.set(key,'No se ha podido cargar el equipaje compartido. Comprueba el SQL de equipaje compartido o la conexión.');return null}
  finally{if(packingCatalogPending.get(key)===job)packingCatalogPending.delete(key)}
 });
 packingCatalogPending.set(key,job);return job;
}
function clearPackingCatalog(){packingCatalogEpoch++;packingCatalogCache.clear();packingCatalogPending.clear();packingCatalogErrors.clear()}
async function groupPackingWrite(action,payload){
 const t=state.trip,actor=account.user?.id,key=packingCatalogKey(t);
 if(!await loadPackingCatalog(t))throw new Error('Aplica primero el SQL de equipaje compartido o actualiza la conexión.');
 if(account.user?.id!==actor||state.trip?.id!==t.id)throw new Error('El viaje ha cambiado.');
 let data;
 if(action==='stop-items'&&typeof routePlanEnsureRemoteActive==='function')await routePlanEnsureRemoteActive();
 try{data=await checked(account.client.rpc('tt_packing_group',{t:t.id,action,payload}))}
 catch(error){
  if(action==='proposal-items'){
   const message=error.message||String(error);
   if(/unsupported packing action|activity no longer exists|could not find the function|schema cache/i.test(message)||error.code==='PGRST202')throw new Error('El SQL de equipaje de propuestas (v52) no está actualizado en Supabase. Ejecuta supabase/add-proposal-packing.sql y vuelve a intentarlo. Detalle: '+message);
   throw new Error('No se pudo guardar el equipaje de la propuesta: '+message);
  }
  throw error;
 }
 if(account.user?.id!==actor)return;
 if(!validPackingCatalog(data))throw new Error('Respuesta de equipaje inválida. Actualiza el viaje.');
 clearPackingCatalog();packingCatalogCache.set(key,data);
}
const refreshWithoutPackingCatalog=refreshShared;
refreshShared=async function(){await refreshWithoutPackingCatalog();clearPackingCatalog();if(state.trip&&isShared())await loadPackingCatalog(state.trip)};
const resetWithoutPackingCatalog=resetAccount;
resetAccount=async function(user){clearPackingCatalog();return resetWithoutPackingCatalog(user)};
const renderWithoutPackingCatalog=render;
render=function(){
 const t=state.trip,result=renderWithoutPackingCatalog();
 if(t&&isShared(t)&&['equipaje','ruta','itinerario'].includes(state.tab)&&!(state.tab!=='equipaje'&&typeof routePlanIsPaused==='function'&&routePlanIsPaused(t))&&!packingCatalogFor(t)&&!packingCatalogError(t)&&!packingCatalogPending.has(packingCatalogKey(t))){
  const actor=account.user?.id;
  loadPackingCatalog(t).then(()=>{if(account.user?.id===actor&&state.trip?.id===t.id&&['equipaje','ruta','itinerario'].includes(state.tab))render()});
 }
 return result;
};
function packingEffectiveScope(item,t=state.trip){const g=packingContainers(t).find(x=>x.id===packingContainerId(item));return item.scopeCarId||g?.scopeCarId||null}
function packingScopeBadge(scope){return '<span class="packing-scope '+(scope?'packing-scope-car':'packing-scope-shared')+'">'+(scope?'Solo este coche':'Compartido')+'</span>'}
function packingScopeField(id,value='shared'){return '<div class="field"><label for="'+id+'">Visibilidad</label><select id="'+id+'"><option value="shared" '+(value==='shared'?'selected':'')+'>Todos los coches del viaje</option><option value="car" '+(value==='car'?'selected':'')+'>Solo este coche</option></select></div>'}
function packingReadScope(id){return document.getElementById(id)?.value==='car'?'car':'shared'}
function bindPackingScopeHint(containerSelect,hintId){
 const hint=document.getElementById(hintId);if(!containerSelect||!hint)return;
 function update(){if(containerSelect.value==='__new_container__'){hint.textContent='Guarda el nuevo contenedor antes de añadir objetos.';return}const g=packingContainers().find(g=>g.id===containerSelect.value);hint.textContent=g?.scopeCarId?'Este contenedor es exclusivo del coche. Los objetos que contiene solo se muestran aquí, aunque no tengan una restricción individual.':'Puedes dejar el objeto compartido o limitarlo individualmente a este coche.'}
 containerSelect.addEventListener('change',update);update();
}

function packingIcon(){return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M6 6h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><path d="M8 11h8v6H8zM8 6v3m8-3v3"/></svg>'}
function packingCanRemove(item){return isTripAdmin()||item.createdBy===account.user?.id}
// Objects are stored once; activity associations are separate from physical containers.
function packingContainerId(i){return Object.hasOwn(i,'containerId')?i.containerId||null:i.stopId?'activity:'+i.stopId:null}
function packingStopIds(i){return [...new Set((Array.isArray(i.stopIds)?i.stopIds:i.stopId?[i.stopId]:[]).filter(Boolean))]}
function packingContainers(t=state.trip){
 const groups=new Map(((packingCatalogFor(t)||t).packingContainers||[]).map(g=>[g.id,g]));
 for(const i of packingItems(t)){const id=packingContainerId(i);if(id&&!groups.has(id))groups.set(id,{id,name:t.stops.find(s=>s.id===i.stopId)?.name||i.stopName||'Contenedor',legacy:true,createdBy:i.createdBy||null})}
 return [...groups.values()];
}
function packingForStop(id,t=state.trip){return packingItems(t).filter(i=>packingStopIds(i).includes(id))}
// A proposal and its eventual accepted stop share the same stable UUID.
function packingActivity(id,t=state.trip){
 if(!id||!t)return null;
 const stop=t.stops.find(s=>s.id===id);if(stop)return stop;
 if(t.id!==state.trip?.id||!isShared(t)||typeof pendingSuggestions!=='function')return null;
 const proposal=pendingSuggestions().find(s=>s.id===id);
 return proposal?{...proposal.stop,id:proposal.id,packingProposal:true}:null;
}
function proposalPackingButton(s){
 const n=packingForStop(s.id).length,label='Equipaje de la propuesta'+(n?' ('+n+')':'');
 return '<button type="button" class="mini-btn proposal-packing-button" data-act="proposal-packing" data-id="'+esc(s.id)+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+packingIcon()+(n?'<span class="proposal-packing-count">'+n+'</span>':'')+'</button>';
}

function packingGroups(t=state.trip){return [{id:null,name:'Sin contenedor'},...packingContainers(t)]}
function packingCanEditContainer(g){return isTripAdmin()||!g.legacy&&g.createdBy===account.user?.id}
function packingContainerOptions(id=null){return packingGroups().map(g=>'<option value="'+esc(g.id||'')+'" '+(g.id===id?'selected':'')+'>'+esc(g.name)+'</option>').join('')}
function packingRowsHTML(items){return items.map(i=>'<div class="packing-row '+(i.packed?'is-packed':'')+'"><label><input type="checkbox" data-packing-check="'+esc(i.id)+'" '+(i.packed?'checked':'')+'><span>'+esc(i.title)+' '+packingScopeBadge(packingEffectiveScope(i))+'<small class="packing-associations">'+esc(packingStopIds(i).map(id=>packingActivity(id)?.name||(typeof routePlanFindStoredStop==='function'?(()=>{const found=routePlanFindStoredStop(id);return found?found.stop.name+' ('+found.option.name+')':''})():'')).filter(Boolean).join(' · '))+'</small></span></label>'+(packingCanRemove(i)?'<button class="mini-btn" data-act="edit-packing-item" data-id="'+esc(i.id)+'" title="Editar objeto">✎</button><button class="mini-btn" data-act="remove-packing" data-id="'+esc(i.id)+'" title="Eliminar objeto">&times;</button>':'')+'</div>').join('')}
function packingPanel(){
 if(isShared()&&!packingCatalogFor(state.trip))return '<section class="card card-pad packing-panel"><h2>Equipaje</h2><p class="small muted">'+esc(packingCatalogError()||'Cargando equipaje compartido…')+'</p><p class="small muted">Los datos anteriores se conservan. Se necesita el catálogo compartido antes de editar.</p><button class="btn" data-act="refresh-packing-catalog">Actualizar</button></section>';
 const items=packingItems(),done=items.filter(i=>i.packed).length;
 return '<section class="card card-pad packing-panel"><div class="section-title"><div><h2>Equipaje</h2><p>'+esc(state.trip.car?.name||'Mi coche')+' · '+done+' de '+items.length+' preparados</p></div><div class="row wrap"><button class="btn" data-act="reorganize-packing" '+(items.some(packingCanRemove)?'':'disabled')+'>↔ Reorganizar</button><button class="btn" data-act="new-packing-container">+ Contenedor</button><button class="btn primary" data-act="add-packing">+ Objeto</button></div></div>'+(items.length?'<div class="progress packing-progress"><span style="width:'+done/items.length*100+'%"></span></div>':'')+packingGroups().map(g=>{
 const rows=items.filter(i=>packingContainerId(i)===g.id);
 return '<section class="packing-group packing-container"><div class="packing-group-heading"><div class="packing-container-heading"><span class="packing-container-icon">'+packingIcon()+'</span><div><h3>'+esc(g.name)+'</h3>'+(g.id?packingScopeBadge(g.scopeCarId):'')+' <span class="small muted">'+rows.filter(i=>i.packed).length+'/'+rows.length+' preparados</span></div></div><div class="row wrap"><button class="mini-btn" data-act="add-container-item" data-id="'+esc(g.id||'')+'" title="Añadir objetos">＋</button>'+(g.id&&packingCanEditContainer(g)?'<button class="mini-btn" data-act="edit-packing-container" data-id="'+esc(g.id)+'" title="Editar contenedor">✎</button><button class="mini-btn" data-act="remove-packing-container" data-id="'+esc(g.id)+'" title="Eliminar contenedor conservando objetos">&times;</button>':'')+'</div></div><div class="list">'+(packingRowsHTML(rows)||'<p class="small muted">Vacío. Añade objetos aquí o mueve los existentes.</p>')+'</div></section>';
 }).join('')+'</section>';
}
function applyPackingEdit(t,action,input,actor,admin){
 const items=structuredClone(packingItems(t)),containers=structuredClone(t.packingContainers||[]);
 const all=new Map(packingContainers(t).map(g=>[g.id,g])),cid=input.containerId||null,scope=input.scope==='car'?t.id:null;
 const valid=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=160;
 const canEdit=x=>admin||x.createdBy===actor;
 const find=id=>{const i=items.find(i=>i.id===id);if(!i)throw new Error('El objeto ya no existe.');return i};
 const checkContainer=()=>{if(cid&&!all.has(cid))throw new Error('El contenedor ya no existe.')};
 const add=(rows,sid=null)=>{
  if(!Array.isArray(rows)||rows.length>50||items.length+rows.length>1000)throw new Error('Máximo 50 objetos por operación y 1000 por coche.');
  checkContainer();
  for(const r of rows){if(!valid(r.title)||!valid(r.id)||items.some(i=>i.id===r.id))throw new Error('Objeto no válido.');items.push({id:r.id,title:r.title.trim(),packed:false,containerId:cid,stopId:sid,stopName:t.stops.find(s=>s.id===sid)?.name||null,stopIds:sid?[sid]:[],scopeCarId:scope,createdBy:actor||null})}
 };
 if(action==='container-create'){
  if(!valid(input.name)||!valid(input.id)||all.has(input.id)||containers.length>=100)throw new Error('Contenedor no válido o límite alcanzado.');
  containers.push({id:input.id,name:input.name.trim(),scopeCarId:scope,createdBy:actor||null});
 }else if(['container-rename','container-remove'].includes(action)){
  const g=all.get(input.id);if(!g||!admin&&(g.legacy||!canEdit(g)))throw new Error('Solo el autor o administrador puede editar este contenedor.');
  const pos=containers.findIndex(c=>c.id===input.id);
  if(action==='container-rename'){if(!valid(input.name))throw new Error('Escribe un nombre válido.');const next={...g,id:g.id,name:input.name.trim(),scopeCarId:Object.hasOwn(input,'scope')?scope:g.scopeCarId||null,createdBy:g.createdBy||actor||null};delete next.legacy;if(pos<0)containers.push(next);else containers[pos]=next}
  else {if(pos>=0)containers.splice(pos,1);for(const i of items)if(packingContainerId(i)===g.id){if(!canEdit(i))throw new Error('El contenedor tiene objetos de otras personas.');i.scopeCarId=i.scopeCarId||g.scopeCarId||null;i.containerId=null}}
 }else if(action==='item-edit'){const i=find(input.id);if(!canEdit(i))throw new Error('Solo el autor o administrador puede editar este objeto.');if(!valid(input.title))throw new Error('Escribe un nombre válido.');checkContainer();i.title=input.title.trim();if(Object.hasOwn(input,'scope'))i.scopeCarId=scope;else if(packingContainerId(i)!==cid)i.scopeCarId=i.scopeCarId||all.get(packingContainerId(i))?.scopeCarId||null;i.containerId=cid}
 else if(action==='move-items'){
  checkContainer();
  if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>1000)throw new Error('Selecciona al menos un objeto.');
  const selected=[...new Set(input.ids)].map(find);
  if(selected.some(i=>!canEdit(i)))throw new Error('Solo el autor o administrador puede mover estos objetos.');
  for(const i of selected){if(packingContainerId(i)!==cid)i.scopeCarId=i.scopeCarId||all.get(packingContainerId(i))?.scopeCarId||null;i.containerId=cid}
 }
 else if(action==='add-items')add(input.items);
 else if(action==='stop-items'){
  const sid=input.stopId;if(!t.stops.some(s=>s.id===sid))throw new Error('La parada ya no existe.');
  const ids=new Set(input.selectedIds||[]);for(const id of ids)find(id);
  for(const i of items){const old=packingStopIds(i);i.stopIds=ids.has(i.id)?[...new Set([...old,sid])]:old.filter(id=>id!==sid)}
  add(input.items||[],sid);
 }else throw new Error('Acción no válida.');
 return {packingItems:items,packingContainers:containers};
}
async function editPacking(action,input){
 const t=state.trip,actor=account.user?.id,admin=isTripAdmin();
 if(isShared(t))return groupPackingWrite(action,input);
 const next=applyPackingEdit(t,action,input,actor,admin),old={packingItems:t.packingItems,packingContainers:t.packingContainers};
 Object.assign(t,next);try{await saveTrip()}catch(e){if(state.trip===t)Object.assign(t,old);throw e}
}
async function movePackingSelection(ids,containerId){
 if(!Array.isArray(ids)||!ids.length)throw new Error('Selecciona al menos un objeto.');
 await editPacking('move-items',{ids,containerId});return ids.length;
}
function openPackingReorganizer(){
 const tripId=state.trip.id,groups=packingGroups(),items=packingItems().filter(packingCanRemove);
 if(!items.length)throw new Error('No hay objetos que puedas mover.');
 const catalog=groups.map(g=>{
  const rows=items.filter(i=>packingContainerId(i)===g.id);if(!rows.length)return '';
  return '<details class="packing-selection-group"><summary><span class="packing-selection-title">'+esc(g.name)+'</span><span class="packing-selection-count" data-reorg-count>0/'+rows.length+'</span></summary><div class="packing-selection-contents"><label class="packing-select-row packing-select-all"><input type="checkbox" data-reorg-all><strong>Seleccionar todo</strong></label>'+rows.map(i=>'<label class="packing-select-row"><input type="checkbox" data-reorg-item="'+esc(i.id)+'"><span>'+esc(i.title)+(i.packed?' <small class="muted">✓ preparado</small>':'')+'</span></label>').join('')+'</div></details>';
 }).join('');
 const a=modal('Reorganizar equipaje','<p class="small muted">Selecciona objetos de uno o varios contenedores y muévelos juntos. Se mantienen sus actividades y estado de preparación.</p><div class="packing-reorg-total" id="packing-reorg-total" role="status" aria-live="polite">0 seleccionados</div><div class="packing-selection">'+catalog+'</div><div class="field"><label for="packing-reorg-target">Mover a</label><select id="packing-reorg-target"><option value="__choose__" selected disabled>Selecciona el contenedor de destino</option>'+packingContainerOptions()+'</select></div>',[{id:'cancel',label:'Cancelar'},{id:'save',label:'Mover objetos',class:'primary'}]);
 const target=$('#packing-reorg-target'),controls=Array.from(document.querySelectorAll('[data-reorg-item]'));
 function update(){
  const n=controls.filter(i=>i.checked).length;
  $('#packing-reorg-total').textContent=n+' seleccionados';
  for(const group of document.querySelectorAll('.packing-selection-group')){
   const rows=[...group.querySelectorAll('[data-reorg-item]')],count=rows.filter(i=>i.checked).length,all=group.querySelector('[data-reorg-all]');
   group.querySelector('[data-reorg-count]').textContent=count+'/'+rows.length;
   all.checked=count===rows.length;all.indeterminate=count>0&&count<rows.length;
  }
  a.save.disabled=!n||target.value==='__choose__'||!target.value&&target.selectedIndex===0;
 }
 for(const group of document.querySelectorAll('.packing-selection-group')){
  const all=group.querySelector('[data-reorg-all]'),rows=[...group.querySelectorAll('[data-reorg-item]')];
  all.onchange=()=>{rows.forEach(i=>i.checked=all.checked);update()};
  rows.forEach(i=>i.onchange=update);
 }
 target.onchange=update;update();a.cancel.onclick=closeModal;
 a.save.onclick=()=>accountTask(a.save,async()=>{
  if(state.trip?.id!==tripId)throw new Error('El viaje ha cambiado.');
  if(target.value==='__choose__'||target.selectedIndex===0)throw new Error('Selecciona un destino.');
  const ids=controls.filter(i=>i.checked).map(i=>i.dataset.reorgItem);
  await movePackingSelection(ids,target.value||null);closeModal();render();
 });
}

function openPackingContainerEditor(id=null){
 const trip=state.trip.id,g=id?packingContainers().find(g=>g.id===id):null;if(id&&(!g||!packingCanEditContainer(g)))throw new Error('No puedes editar este contenedor.');
 const a=modal(g?'Editar contenedor':'Nuevo contenedor','<div class="field"><label>Nombre</label><input id="packing-container-name" maxlength="160" placeholder="Mochila, maleta, bolsa de esquí…" value="'+esc(g?.name||'')+'"></div>'+packingScopeField('packing-group-scope',g?.scopeCarId?'car':'shared')+'<p class="small muted">Si limitas un contenedor a este coche, todo su contenido queda limitado. Puedes mantener excepciones individuales dentro de un contenedor compartido.</p>',[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}]);
 a.cancel.onclick=closeModal;a.save.onclick=()=>accountTask(a.save,async()=>{if(state.trip?.id!==trip)throw new Error('El viaje ha cambiado.');await editPacking(g?'container-rename':'container-create',{id:g?.id||uid(),name:$('#packing-container-name').value.trim(),scope:packingReadScope('packing-group-scope')});closeModal();render()});
}
function openPackingItemEditor(id){
 const i=packingItems().find(i=>i.id===id),trip=state.trip.id;if(!i||!packingCanRemove(i))throw new Error('No puedes editar este objeto.');
 const a=modal('Editar objeto','<div class="field"><label>Nombre</label><input id="packing-title" maxlength="160" value="'+esc(i.title)+'"></div><div class="field"><label>Contenedor</label><select id="packing-container-select">'+packingContainerOptions(packingContainerId(i))+'</select></div>'+packingScopeField('packing-item-scope',i.scopeCarId?'car':'shared')+'<p id="packing-item-scope-hint" class="small muted"></p>',[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}]);
 bindPackingScopeHint($('#packing-container-select'),'packing-item-scope-hint');
 a.cancel.onclick=closeModal;a.save.onclick=()=>accountTask(a.save,async()=>{if(state.trip?.id!==trip)throw new Error('El viaje ha cambiado.');await editPacking('item-edit',{id,title:$('#packing-title').value.trim(),containerId:$('#packing-container-select').value||null,scope:packingReadScope('packing-item-scope')});closeModal();render()});
}
async function openPackingEditor(stopId=null,containerId=null){
 // Fetch outside accountTask: the dialog must not inherit the global busy lock.
 const tripId=state.trip?.id,actor=account.user?.id;
 if(!tripId)return;
 if(isShared()&&!packingCatalogFor(state.trip)){
  if(!await loadPackingCatalog(state.trip,true)){alert(packingCatalogError()||'No se pudo cargar el catálogo de equipaje compartido.');return}
  if(state.trip?.id!==tripId||account.user?.id!==actor)return;
 }
 const trip=state.trip.id,stop=packingActivity(stopId);if(stopId&&!stop){alert('La actividad ya no está disponible. Actualiza el viaje.');return}
 const groups=packingGroups(),catalog=groups.map(g=>{
  const rows=packingItems().filter(i=>packingContainerId(i)===g.id);
  if(!rows.length)return '';
  const count=rows.filter(i=>packingStopIds(i).includes(stopId)).length;
  return '<details class="packing-selection-group"><summary><span class="packing-selection-title">'+esc(g.name)+'</span><span class="packing-selection-count" data-packing-count>'+count+'/'+rows.length+'</span></summary><div class="packing-selection-contents">'+rows.map(i=>'<label class="packing-select-row"><input type="checkbox" data-packing-select="'+esc(i.id)+'" '+(packingStopIds(i).includes(stopId)?'checked':'')+'><span>'+esc(i.title)+(i.packed?' <small class="muted">✓ preparado</small>':'')+'</span></label>').join('')+'</div></details>';
 }).join('');
 const initialContainer=containerId||(stop&&groups.some(g=>g.id==='activity:'+stop.id)?'activity:'+stop.id:null);
 const optionNew='<option value="__new_container__">＋ Crear contenedor nuevo…</option>';
 const existing=stop?'<details class="packing-editor-section" id="packing-existing-section"><summary><span>Seleccionar material existente</span><small id="packing-existing-count">0 seleccionados</small></summary><div class="packing-editor-section-body"><div class="packing-selection">'+(catalog||'<p class="small muted">Todavía no hay material.</p>')+'</div></div></details>':'';
 const fresh='<details class="packing-editor-section" id="packing-new-section" '+(stop?'':'open')+'><summary><span>Crear material nuevo</span><small id="packing-new-count">0 nuevos</small></summary><div class="packing-editor-section-body"><div class="field"><label for="packing-container-select">Contenedor</label><div class="packing-inline-container"><select id="packing-container-select">'+packingContainerOptions(initialContainer)+optionNew+'</select><div id="packing-create-inline" hidden><input id="packing-inline-name" aria-label="Nombre del nuevo contenedor" maxlength="160" placeholder="Nombre del contenedor"><button type="button" class="mini-btn primary" id="packing-inline-save" title="Guardar contenedor">Guardar</button><button type="button" class="mini-btn" id="packing-inline-cancel" aria-label="Cancelar nuevo contenedor" title="Cancelar">×</button></div></div><label id="packing-inline-scope-row" class="check-row small" hidden><input type="checkbox" id="packing-inline-private"> Contenedor solo para este coche</label></div>'+packingScopeField('packing-new-scope')+'<p id="packing-new-scope-hint" class="small muted"></p><div class="field"><label for="packing-names">Objetos nuevos (uno por línea)</label><textarea id="packing-names" rows="3" maxlength="8050" placeholder="Botella de agua&#10;Chaqueta&#10;Cargador"></textarea></div></div></details>';
 const a=modal(stop?(stop.packingProposal?'Equipaje de la propuesta · ':'Equipaje para ')+stop.name:'Añadir al equipaje','<div class="packing-editor-sections">'+existing+fresh+'</div>'+(stop?'<p class="small muted packing-editor-note">Desmarcar solo desvincula.'+(stop.packingProposal?' Si se descarta la propuesta, se elimina únicamente su material exclusivo.':'')+'</p>':''),[{id:'cancel',label:'Cancelar'},{id:'save',label:stop?'Guardar selección':'Añadir',class:'primary'}]);
 const select=$('#packing-container-select'),inline=$('#packing-create-inline'),inlineName=$('#packing-inline-name'),inlineSave=$('#packing-inline-save'),inlineCancel=$('#packing-inline-cancel'),inlineScope=$('#packing-inline-private'),inlineScopeRow=$('#packing-inline-scope-row'),names=$('#packing-names');
 let previousContainer=select.value||'',creating=false;
 function updateContainerEditor(){
  const show=select.value==='__new_container__';
  inline.hidden=!show;inlineScopeRow.hidden=!show;
  a.save.disabled=show||creating;
  if(show)inlineName.focus();
  else previousContainer=select.value||'';
 }
 function resetContainerEditor(id){
  select.innerHTML=packingContainerOptions(id||null)+optionNew;select.value=id||'';
  inlineName.value='';inlineScope.checked=false;updateContainerEditor();
  select.dispatchEvent(new Event('change'));
 }
 select.addEventListener('change',updateContainerEditor);
 inlineCancel.onclick=()=>{if(!creating)resetContainerEditor(previousContainer)};
 inlineSave.onclick=()=>accountTask(inlineSave,async()=>{
  if(creating)return;
  if(state.trip?.id!==trip||account.user?.id!==actor)throw new Error('El viaje ha cambiado.');
  const name=inlineName.value.trim();if(!name||name.length>160)throw new Error('Escribe un nombre de contenedor válido.');
  const id=uid();creating=true;a.save.disabled=true;select.disabled=true;inlineCancel.disabled=true;inlineName.disabled=true;inlineScope.disabled=true;
  try{
   await editPacking('container-create',{id,name,scope:inlineScope.checked?'car':'shared'});
   if(state.trip?.id===trip&&account.user?.id===actor&&select.isConnected)resetContainerEditor(id);
  }finally{
   creating=false;select.disabled=false;inlineCancel.disabled=false;inlineName.disabled=false;inlineScope.disabled=false;
   a.save.disabled=select.value==='__new_container__';
  }
 });
 inlineName.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();inlineSave.click()}});
 bindPackingScopeHint(select,'packing-new-scope-hint');
 const countSelected=()=>{const count=$('#packing-existing-count');if(count)count.textContent=Array.from(document.querySelectorAll('[data-packing-select]')).filter(i=>i.checked).length+' seleccionados'};
 const countNew=()=>{$('#packing-new-count').textContent=new Set(names.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)).size+' nuevos'};
 names.addEventListener('input',countNew);countNew();
 if(stop)for(const group of document.querySelectorAll('.packing-selection-group')){
  const inputs=[...group.querySelectorAll('[data-packing-select]')],count=group.querySelector('[data-packing-count]');
  const update=()=>{count.textContent=inputs.filter(i=>i.checked).length+'/'+inputs.length;countSelected()};
  inputs.forEach(input=>input.addEventListener('change',update));update();
 }
 countSelected();
 a.cancel.onclick=closeModal;a.save.onclick=()=>accountTask(a.save,async()=>{
  if(state.trip?.id!==trip)throw new Error('El viaje ha cambiado.');
  if(creating||select.value==='__new_container__')throw new Error('Guarda o cancela primero el nuevo contenedor.');
  const titles=[...new Set($('#packing-names').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))],cid=$('#packing-container-select').value||null;
  if((!stop&&!titles.length)||titles.length>50||titles.some(x=>x.length>160))throw new Error('Añade entre 1 y 50 objetos de hasta 160 caracteres.');
  const rows=titles.map(title=>({id:uid(),title}));
  if(stopId&&!packingActivity(stopId))throw new Error('La actividad ya no está disponible. Actualiza el viaje.');
  await editPacking(stop?(stop.packingProposal?'proposal-items':'stop-items'):'add-items',{stopId:stop?.id||null,containerId:cid,scope:packingReadScope('packing-new-scope'),selectedIds:Array.from(document.querySelectorAll('[data-packing-select]')).filter(i=>i.checked).map(i=>i.dataset.packingSelect),items:rows});
  closeModal();render();
 });
}
function packingStopListHTML(stop){
 const rows=packingForStop(stop.id);if(!rows.length)return '';
 return '<details class="stop-packing-list" open><summary>'+packingIcon()+' Equipaje · '+rows.filter(i=>i.packed).length+'/'+rows.length+'</summary><ul>'+rows.map(i=>'<li class="'+(i.packed?'is-packed':'')+'">'+(i.packed?'✓ ':'○ ')+esc(i.title)+(packingContainerId(i)?'<small>'+esc(packingContainers().find(g=>g.id===packingContainerId(i))?.name||'Contenedor')+'</small>':'')+'</li>').join('')+'</ul></details>';
}
function openStopPackingView(id){
 if(isShared()&&!packingCatalogFor(state.trip))return accountTask(null,async()=>{if(!await loadPackingCatalog(state.trip,true))throw new Error('No se pudo cargar el catálogo de equipaje compartido.');openStopPackingView(id)});
 const stop=packingActivity(id);if(!stop)return;
 const a=modal('Equipaje · '+stop.name,packingStopListHTML(stop)||'<p class="small muted">Aún no hay equipaje asociado.</p>',[{id:'close',label:'Cerrar'},{id:'edit',label:'Seleccionar material',class:'primary'}]);
 a.close.onclick=closeModal;a.edit.onclick=()=>{closeModal();openPackingEditor(id)};
}

async function changePacking(action,item){
 const trip=state.trip,actor=account.user?.id;
 if(isShared(trip)){return groupPackingWrite(action==='add'?'add-items':action,action==='add'?{...item,items:item.items.map(i=>({...i,id:i.id||uid()}))}:item)}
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
function stopScopeCars(){return typeof routePlanEligibleCars==='function'?routePlanEligibleCars():groupCars()}
function stopCarIds(stop){
 if(stop?.carTargets)return stop.carTargets.filter(id=>stopScopeCars().some(c=>c.trip_id===id));
 const cars=stopScopeCars();if(!stop?.id)return cars.map(c=>c.trip_id);
 return cars.filter(c=>(c.trip_id===state.trip.id?state.trip:state.trips.find(t=>t.id===c.trip_id))?.stops.some(s=>s.id===stop.id)).map(c=>c.trip_id);
}
function stopCarFields(stop,form=false){
 const cars=stopScopeCars(),chosen=stopCarIds(stop),all=cars.every(c=>chosen.includes(c.trip_id)),key=form?'draft':stop.id;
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
 if(targets.some(id=>!stopScopeCars().some(c=>c.trip_id===id)))throw new Error('Ese coche tiene otra opción de ruta activa.');
 const t=state.trip,actor=account.user?.id,revisions=Object.fromEntries(groupCars().map(c=>[c.trip_id,account.trips.get(c.trip_id)?.revision]));
 await checked(account.client.rpc('tt_set_stop_cars',{t:t.id,stop_data:stop,car_trips:targets,expected_revisions:revisions,source_data:cloudData(t)}));
 if(account.user?.id!==actor)return;await refreshShared();
}
let stopScopeSave=null;
const saveWithoutStopCars=saveTrip;
saveTrip=async function(){
 const ctx=stopScopeSave;
 if(ctx&&!ctx.claimed&&ctx.trip===state.trip&&isShared()&&isTripAdmin()&&stopScopeCars().length>1){
  ctx.claimed=true;sortStopsBySchedule(state.trip);const stop=state.trip.stops.find(s=>ctx.id?s.id===ctx.id:!ctx.before.has(s.id));if(!stop)throw new Error('No se encuentra la parada para compartir.');
  try{await saveStopCars(stop,ctx.targets)}catch(error){if(account.user?.id===ctx.actor){const remote=account.trips.get(ctx.trip.id);state.trip=remote?structuredClone({...remote.data,id:ctx.trip.id,expenses:remote.expenses||[]}):ctx.trip}throw error}return;
 }
 return saveWithoutStopCars();
};
const openWithoutStopCars=openStopModal;
openStopModal=function(stop=null){
 openWithoutStopCars(stop);
 if(!$('#s-name')||!isTripAdmin()||$('#modal').dataset.suggestion==='true'||stopScopeCars().length<2)return;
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
 if(isTripAdmin()&&stopScopeCars().length>1)buttons+=`<details class="stop-car-picker"><summary class="mini-btn" aria-label="Coches de ${esc(stop.name)}" title="Coches de esta parada"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 10 2-6h12l2 6M3 10h18v9H3zM6 19v3m12-3v3M6 14h2m8 0h2"/></svg></summary><div class="stop-car-popover">${stopCarFields(stop)}</div></details>`;
 if(!stop._preview&&state.trip.stops.some(s=>s.id===stop.id))html=html.replace('</div><div class="item-actions">',packingStopListHTML(stop)+'</div><div class="item-actions">');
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
 if(d.act==='proposal-packing')return openPackingEditor(d.id);
 if(d.act==='refresh-packing-catalog')return accountTask(null,async()=>{await loadPackingCatalog(state.trip,true);render()});
 if(d.act==='reorganize-packing')return openPackingReorganizer();
 if(['add-packing','stop-packing','add-container-item'].includes(d.act))return openPackingEditor(d.act==='stop-packing'?d.id:null,d.act==='add-container-item'?d.id:null);
 if(['new-packing-container','edit-packing-container'].includes(d.act))return openPackingContainerEditor(d.act==='edit-packing-container'?d.id:null);
 if(d.act==='edit-packing-item')return openPackingItemEditor(d.id);
 if(d.act==='remove-packing-container')return accountTask(null,async()=>{if(!confirm('¿Eliminar el contenedor? Los objetos se conservan.'))return;await editPacking('container-remove',{id:d.id});render()});
 if(d.act==='remove-packing')return accountTask(null,async()=>{const item=packingItems().find(i=>i.id===d.id);if(!item||!packingCanRemove(item))throw new Error('No puedes quitar este objeto.');await changePacking('remove',{id:d.id});render()});
 if(d.act==='apply-stop-cars')return accountTask(null,async()=>{const field=$$('.stop-car-choices').find(f=>f.dataset.stopCarScope===d.id),stop=state.trip.stops.find(s=>s.id===d.id);if(!field||!stop)throw new Error('No se encuentra la parada.');await saveStopCars(stop,selectedStopCars(field));render()});
 return actionWithoutPacking(d);
};

