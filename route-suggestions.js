account.suggestions=[];
account.votes=[];
const suggestionMarkers=new Map();
const refreshWithoutSuggestions=refreshShared;
refreshShared=async function(){
  const userId=account.user?.id;
  await refreshWithoutSuggestions();
  if(!userId||account.user?.id!==userId)return;
  const [suggestions,votes]=await Promise.all([
    checked(account.client.from('tt_suggestions').select('*').order('created_at')),
    checked(account.client.from('tt_suggestion_votes').select('*'))
  ]);
  if(account.user?.id!==userId)return;
  account.suggestions=suggestions;account.votes=votes;
};
const resetWithoutSuggestions=resetAccount;
resetAccount=async function(user){
  account.suggestions=[];account.votes=[];suggestionMarkers.clear();
  return resetWithoutSuggestions(user);
};
function pendingSuggestions(){if(!isShared())return [];const group=id=>typeof tripGroup==='function'?tripGroup(id):id;return (typeof routePlanVisibleSuggestions==='function'?routePlanVisibleSuggestions(state.trip):account.suggestions).filter(s=>s.status==='pending'&&group(s.trip_id)===group(state.trip.id)&&(typeof routePlanSuggestionMatches!=='function'||routePlanSuggestionMatches(s,state.trip))).map(s=>typeof routePlanProposalForView==='function'?routePlanProposalForView(s,state.trip):s)}
function proposalHasDay(s){return !!stopScheduleKey({date:s?.stop?.date,time:'00:00'})}
function scheduledSuggestions(){return pendingSuggestions().filter(proposalHasDay)}
function proposalDateLabel(s,shown){return proposalHasDay(s)?dateFmt(shown.date)+(shown.time?' - '+esc(shown.time):''):'Sin día asignado'}
function planSuggestion(s){
 if(!isTripAdmin())throw new Error('Solo el admin puede asignar el día.');
 const a=modal('Asignar día',`<p>${esc(s.stop.name)}</p><div class="field"><label for="proposal-day">Día de la actividad</label><input id="proposal-day" type="date" required value="${esc(s.stop.date||'')}"></div><p class="small muted">Al asignar el día se calculará la ruta provisional. La propuesta seguirá pendiente y conservará sus votos.</p>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'Asignar día',class:'primary'}],'Propuesta');
 a.cancel.onclick=closeModal;
 a.save.onclick=()=>accountTask(a.save,async()=>{
  const day=$('#proposal-day').value;requireStopSchedule(day,'');
  await checked(account.client.rpc('tt_schedule_stop_proposal',{s:s.id,proposal_day:day}));
  closeModal();if(typeof routePlanRefreshSuggestions==='function')await routePlanRefreshSuggestions([s.id]);else await refreshShared();if(typeof routePlanAllowAutomatic==='function')routePlanAllowAutomatic(state.trip);render();
 });
}
function routeAccountColor(userId){
  if(!isShared())return 'var(--brand)';
  const id=userId||account.trips.get(state.trip.id).admin_id;
  let hash=2166136261;
  for(const char of id)hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;
  return `hsl(${hash%360} 72% 48%)`;
}
function contributorName(userId){
  return state.trip.people.find(p=>p.accountId===userId)?.name
    ||state.trips.filter(t=>isShared(t)&&(typeof tripGroup==='function'?tripGroup(t.id)===tripGroup(state.trip.id):t.id===state.trip.id)).flatMap(t=>t.people||[]).find(p=>p.accountId===userId)?.name
    ||(userId===account.user?.id?account.user.email?.split('@')[0]:null)
    ||(userId===account.trips.get(state.trip.id)?.admin_id?'Admin':`Cuenta ${userId.slice(0,6)}`);
}
function safeAvatar(value){
  if(typeof value!=='string'||value.length>2048)return '';
  try{const url=new URL(value);return url.protocol==='https:'?url.href:''}catch{return ''}
}
function voteAvatar(vote){
  const name=vote.display_name||contributorName(vote.user_id);
  const initials=name.trim().split(/\s+/).slice(0,2).map(word=>word[0]||'').join('').toUpperCase();
  const avatar=safeAvatar(vote.avatar_url),label=`${name}: ${vote.approves?'a favor':'en contra'}`;
  return `<span class="vote-avatar ${vote.approves?'vote-yes':'vote-no'}" style="--author-color:${routeAccountColor(vote.user_id)}" title="${esc(label)}" role="img" aria-label="${esc(label)}"><span class="avatar-initials" aria-hidden="true">${esc(initials)}</span>${avatar?`<img src="${esc(avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`:''}<span class="vote-mark" aria-hidden="true">${vote.approves?'\u2713':'\u2715'}</span></span>`;
}
function suggestionDescription(s,includeLinks=true){
  const shown=displayedSuggestion(s);
  return `<strong>${esc(s.stop.name)}</strong><div>${proposalDateLabel(s,shown)}</div><p>${esc(s.reason)}</p>${s.stop.notes?`<p>${esc(s.stop.notes)}</p>`:''}${includeLinks?stopLinksHTML(s.stop):''}<span>${money(s.estimated_cost)} - ${esc(contributorName(s.stop.sourceAuthorId||s.created_by))}</span>`;
}
function suggestionCard(s){
  const shown=displayedSuggestion(s);
  if(s._pendingSync)return '<article class="item suggestion-item" data-suggestion="'+esc(s.id)+'"><div class="suggestion-content"><div class="stop-num suggestion-number">?</div><div class="suggestion-summary"><strong>'+esc(stopDisplayIcon(s.stop))+' '+esc(s.stop.name)+'</strong><div class="small muted">'+proposalDateLabel(s,shown)+'</div><div class="small muted">Copia guardada · pendiente de sincronizar</div>'+ (typeof plannerActive==='function'&&plannerActive()?plannerCardDetails(shown):'')+'</div></div></article>';
  const votes=account.votes.filter(v=>v.suggestion_id===s.id),mine=votes.find(v=>v.user_id===account.user.id);
  const admin=isTripAdmin(),action=admin?'final-suggestion':'vote-suggestion';
  const approveLabel=admin?(proposalHasDay(s)?'Aceptar parada en la ruta':'Asignar día antes de aceptar'):'Votar a favor de la propuesta';
  const rejectLabel=admin?'Descartar propuesta':'Votar en contra de la propuesta';
  return `<article class="item suggestion-item" style="--author-color:${routeAccountColor(s.created_by)}" data-suggestion="${s.id}"><div class="suggestion-content"><div class="stop-num suggestion-number" aria-label="Propuesta pendiente">?</div><div class="suggestion-summary"><button type="button" class="suggestion-title" data-act="suggestion-info" data-id="${s.id}" aria-controls="suggestion-detail-${s.id}" aria-expanded="false">${esc(stopDisplayIcon(s.stop))} ${esc(s.stop.name)}</button><div class="small muted">${proposalDateLabel(s,shown)}</div>${s.stop.immediateDeparture&&s.stop.departureAnchor?`<span class="pill immediate-stop">Ir ahora · ${esc(s.stop.departureAnchor.replace('T',' '))}</span>`:''}${shown.nextDeparture&&!(typeof plannerActive==='function'&&plannerActive()&&state.tab==='ruta')?`<div class="small muted">Salida siguiente: ${esc(shown.nextDeparture.replace('T',' '))} ${typeof plannerActive==='function'&&plannerActive()?'':'(+2 h)'}</div>`:''}${typeof plannerActive==='function'&&plannerActive()&&state.tab==='ruta'?plannerCardDetails(shown):''}${shown._previewLeg?`<div class="small muted">${num(shown._previewLeg.distanceKm)} km desde ${esc(shown._previewPrevious)} \u00b7 ${fmtDuration(shown._previewLeg.durationSec)}</div>`:''}<div class="small muted">${s.stop.isDeparture?'Salida propuesta - ':''}Propuesta de ${esc(contributorName(s.stop.sourceAuthorId||s.created_by))} - ${money(s.estimated_cost)}</div>${admin&&typeof suggestionCarChoices==='function'?suggestionCarChoices(s):''}${admin?`<button type="button" class="mini-btn" data-act="plan-suggestion" data-id="${s.id}">${proposalHasDay(s)?'Cambiar día':'Asignar día'}</button>`:''}${s.created_by===account.user.id?`<button type="button" class="mini-btn" data-act="edit-proposal" data-id="${s.id}" aria-label="Editar propuesta">Editar propuesta</button>`:''}<div class="suggestion-votes" aria-label="Votos del grupo">${votes.map(voteAvatar).join('')}<span class="small muted">${votes.filter(v=>v.approves).length} a favor / ${votes.filter(v=>!v.approves).length} en contra</span></div>${typeof packingStopListHTML==='function'?packingStopListHTML({id:s.id}):''}<div class="suggestion-details" id="suggestion-detail-${s.id}" hidden>${suggestionDescription(s,false)}</div></div></div><div class="suggestion-actions">${stopLinksHTML(s.stop)}${typeof proposalPackingButton==='function'?proposalPackingButton(s):''}<button type="button" class="mini-btn suggestion-action suggestion-approve" data-act="${action}" data-id="${s.id}" data-choice="yes" aria-label="${approveLabel}" title="${approveLabel}"${admin?'':` aria-pressed="${mine?.approves===true}"`}><span aria-hidden="true">\u2713</span></button><button type="button" class="mini-btn suggestion-action suggestion-reject" data-act="${action}" data-id="${s.id}" data-choice="no" aria-label="${rejectLabel}" title="${rejectLabel}"${admin?'':` aria-pressed="${mine?.approves===false}"`}><span aria-hidden="true">\u2715</span></button></div></article>`;
}
const routeWithoutSuggestions=routePanel;
routePanel=function(){
  const html=routeWithoutSuggestions();
  return isShared()&&isTripAdmin()?html.replace('<button class="btn primary" data-act="add-stop"','<button class="btn" data-act="propose-stop" title="Proponer una parada">+ Proponer</button><button class="btn primary" data-act="add-stop"'):html;
};
const stopsWithoutAccountColor=stopList;
function displayedSuggestion(s){return proposalHasDay(s)&&typeof proposalView==='function'?proposalView()?.stops.find(stop=>stop.proposalId===s.id)||s.stop:s.stop}
stopList=function(stops){
 if(!isShared())return stopsWithoutAccountColor(stops);
 const pending=state.tab==='ruta'&&stops===state.trip.stops?pendingSuggestions():[],proposals=pending.filter(proposalHasDay),ideas=pending.filter(s=>!proposalHasDay(s));
 const ideaList=ideas.length?`<section class="unscheduled-proposals" aria-label="Ideas sin día"><h3>Ideas sin día</h3><p class="small muted">Propuestas para organizar más adelante. No se incluyen en la ruta ni en los horarios.</p><div class="list">${ideas.map(suggestionCard).join('')}</div></section>`:'';
 const view=proposals.length&&typeof proposalView==='function'?proposalView():null;
 const approvedCard=stop=>stopCard(stop).replace('<article class="item stop-item"',`<article class="item stop-item account-stop" style="--author-color:${routeAccountColor(stop.createdBy)}"`);
 if(!stops.length&&!proposals.length)return stopsWithoutAccountColor(stops)+ideaList;
 const entries=[...stops.map(stop=>view?.stops.find(s=>s.id===stop.id)||stop),...proposals.map(s=>({...displayedSuggestion(s),id:s.id,proposalId:s.id}))];
 const departure=stops.find(s=>s.isDeparture);
 const ordered=typeof automaticStopOrder==='function'?automaticStopOrder(entries):entries.sort((a,b)=>Number(b.id===departure?.id)-Number(a.id===departure?.id)||compareStopSchedule(a,b));
 return `<div class="list route-stops">${ordered.map(stop=>{const suggestion=proposals.find(s=>s.id===stop.proposalId);return suggestion?suggestionCard(suggestion):approvedCard(stop)}).join('')}</div>`+ideaList;
};
const mapWithoutSuggestions=initMap;
initMap=async function(){
  const mapElement=$('#map');
  await mapWithoutSuggestions();
  if(!isShared()||!state.map||$('#map')!==mapElement||!mapElement?.isConnected)return;
  suggestionMarkers.clear();
  const points=state.trip.stops.map(s=>[s.lat,s.lng]);
  for(const s of pendingSuggestions()){
    const point=[s.stop.lat,s.stop.lng],color=routeAccountColor(s.created_by);
    const icon=L.divIcon({className:'',html:`<div class="suggestion-pin" style="--author-color:${color}">${stopMarkerContent(s.stop,'?')}</div>`,iconSize:[42,42],iconAnchor:[21,38]});
    const marker=L.marker(point,{icon,title:`Propuesta: ${s.stop.name}`,keyboard:true}).addTo(state.map).bindPopup(()=>{if(typeof stopNavigationPopup!=='function')return suggestionDescription(s);const menu=stopNavigationPopup({...s.stop,id:s.id},true),detail=document.createElement('div');detail.innerHTML=suggestionDescription(s);menu.prepend(detail);return menu});
    suggestionMarkers.set(s.id,marker);
    points.push(point);
  }
  if(pendingSuggestions().length){
    if(points.length===1)state.map.setView(points[0],12);
    else state.map.fitBounds(points,{padding:[35,35]});
  }
};
const actionWithoutSuggestions=handleAction;
handleAction=async function(d){
  if(!['propose-stop','suggestion-info','vote-suggestion','final-suggestion','edit-proposal','plan-suggestion'].includes(d.act))return actionWithoutSuggestions(d);
  return accountTask(null,async()=>{
    if(!isShared())throw new Error('Selecciona un viaje compartido.');
    if(d.act==='propose-stop')return openStopModal({suggestion:true});
    const suggestion=pendingSuggestions().find(s=>s.id===d.id);
    if(!suggestion)throw new Error('La propuesta ya no est\u00e1 pendiente. Actualiza el viaje.');
    if(d.act==='plan-suggestion')return planSuggestion(suggestion);
    if(d.act==='edit-proposal'){if(suggestion.created_by!==account.user.id)throw new Error('Solo el autor puede editar esta propuesta.');return openStopModal({...suggestion.stop,proposalId:suggestion.id,suggestion:true,reason:suggestion.reason,estimatedCost:suggestion.estimated_cost})}
    if(d.act==='suggestion-info'){
      const details=$(`#suggestion-detail-${d.id}`),button=$(`[data-act="suggestion-info"][data-id="${d.id}"]`);
      if(details){details.hidden=!details.hidden;button?.setAttribute('aria-expanded',String(!details.hidden))}
      suggestionMarkers.get(d.id)?.openPopup();return;
    }
    if(d.act==='final-suggestion'){
      if(!isTripAdmin())throw new Error('Solo el admin puede tomar la decisi\u00f3n final.');
      if(d.choice==='yes'&&!proposalHasDay(suggestion))return planSuggestion(suggestion);
      if(d.choice==='no'&&!confirm('¿Descartar definitivamente esta propuesta? El material asociado únicamente a ella se eliminará. El material de otras actividades se conservará.'))return;
      if(typeof reviewSuggestionCars==='function')await reviewSuggestionCars(suggestion,d.choice==='yes');
      else await checked(account.client.rpc('tt_review_stop',{s:d.id,accept_stop:d.choice==='yes'}));
    }else{
      const metadata=account.user.user_metadata||{};
      await checked(account.client.from('tt_suggestion_votes').upsert({suggestion_id:d.id,user_id:account.user.id,approves:d.choice==='yes',display_name:contributorName(account.user.id).slice(0,80),avatar_url:safeAvatar(metadata.avatar_url)||null},{onConflict:'suggestion_id,user_id'}));
    }
    await refreshShared();render();
  });
};



