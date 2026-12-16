// Day planner v3: day + array order are the plan. Arrival times are derived output.
const PLANNER_MOMENTS=[['dawn','🌅','Amanecer'],['morning','🌤️','Mañana'],['noon','☀️','Mediodía'],['afternoon','🌇','Tarde'],['dusk','🌆','Anochecer'],['night','🌙','Noche']];
const PLANNER_DEFAULT_START='08:00';
function plannerValidDay(day){return !!stopScheduleKey({date:day,time:'00:00'})}
function plannerDay(s){return [s?.dayAnchor,s?.date,s?.departureAnchor?.slice(0,10),s?.arrivalAnchor?.slice(0,10)].find(plannerValidDay)||''}
function plannerMoments(s){return PLANNER_MOMENTS.filter(([key])=>Array.isArray(s?.moments)&&s.moments.includes(key)).map(([key])=>key)}
function plannerMinutes(s){const n=s?.activityMinutes;return s?.isDeparture?0:typeof n==='number'&&Number.isFinite(n)&&n>=0?Math.min(10080,Math.round(n)):120}
function plannerStart(t,day){const origin=t.stops?.find(s=>s.isDeparture&&plannerDay(s)===day),anchor=origin?.departureAnchor?.split('T'),time=anchor?.[0]===day&&stopScheduleKey({date:day,time:anchor[1]})?anchor[1]:t.dayStartTimes?.[day];return stopScheduleKey({date:day,time})?time:PLANNER_DEFAULT_START}
function plannerActive(t=state.trip){return t?.timelineVersion===3}
function initializeDayPlanner(t){
 if(!t||plannerActive(t))return;
 // Keep the existing visit sequence and the original trip departure, not old per-stop time locks.
 sortStopsBySchedule(t);
 const first=t.stops[0],initial=first?.departureAnchor||clockISO(first);
 t.timelineVersion=3;t.stopOrder='manual';t.dayStartTimes={...t.dayStartTimes};
 for(const s of t.stops){s.dayAnchor=plannerDay(s);s.activityMinutes=plannerMinutes(s);s.moments=plannerMoments(s);s.insertAfter=null;if(!s.immediateDeparture){s.arrivalAnchor=null;s.departureAnchor=null;s.timeAnchor='auto'}}
 if(first?.isDeparture&&initial&&anchorClock(initial)){const [date,time]=initial.split('T');first.dayAnchor=date;if(!t.dayStartTimes[date])t.dayStartTimes[date]=time}
}
function plannerNormalize(t){
 t.stopOrder='manual';t.dayStartTimes=t.dayStartTimes||{};
 for(const s of t.stops){s.dayAnchor=plannerDay(s);s.activityMinutes=plannerMinutes(s);s.moments=plannerMoments(s)}
}
// Confirmed stops retain their array order within each day. Proposals may request insertion after an existing stop.
function plannerOrdered(entries){
 const departure=entries.findLast(s=>s.isDeparture&&s.proposalId)||entries.findLast(s=>s.isDeparture),ordered=[...entries].sort((a,b)=>Number(b===departure)-Number(a===departure)||(plannerDay(a)||'9999-99-99').localeCompare(plannerDay(b)||'9999-99-99'));
 const byId=new Map(ordered.map(s=>[s.id,s])),children=new Map(),seen=new Set(),out=[];
 for(const s of ordered){const parent=byId.get(s.insertAfter);if(s!==departure&&parent&&parent!==s&&plannerDay(parent)===plannerDay(s)){if(!children.has(parent.id))children.set(parent.id,[]);children.get(parent.id).push(s)}}
 const visit=s=>{if(seen.has(s.id))return;seen.add(s.id);out.push(s);for(const child of children.get(s.id)||[])visit(child)};
 for(const s of ordered)if(s===departure||!byId.has(s.insertAfter)||s.insertAfter===s.id||plannerDay(byId.get(s.insertAfter))!==plannerDay(s))visit(s);
 for(const s of ordered)visit(s);return out;
}
function plannerReplaceOrder(t,ordered,previous=t.stops){
 const predecessors=new Map(previous.map((s,i)=>[s.id,previous[i-1]?.id]));
 if(ordered.length===previous.length&&ordered.every((s,i)=>s.id===previous[i].id)){t.stops=ordered;return false}
 migrateRouteFields(t);invalidateRoadRoute(t);t.stops=ordered;
 for(const s of ordered)delete s.kmToNext;
 for(const [i,s] of ordered.entries())if(predecessors.get(s.id)!==ordered[i-1]?.id){s.kmFromPrevious=0;s.routeKmFromPrevious=0;s.routeDurationFromPrevious=0;delete s.legDeparture;delete s.nextDeparture}
 return true;
}
const sortBeforePlanner=sortStopsBySchedule;
sortStopsBySchedule=function(t){
 if(!plannerActive(t))return sortBeforePlanner(t);
 plannerNormalize(t);const departure=t.stops.findLast(s=>s.isDeparture&&s.proposalId)||t.stops.findLast(s=>s.isDeparture);
 if(departure){for(const s of t.stops)if(s!==departure&&s.isDeparture)s.isDeparture=false;departure.kmFromPrevious=0;departure.routeKmFromPrevious=0;departure.routeDurationFromPrevious=0}
 const ordered=plannerOrdered(t.stops);plannerReplaceOrder(t,ordered);
 // Insertion hints have now been applied. They must not constrain subsequent manual reordering.
 for(const s of t.stops)if(!s.proposalId)s.insertAfter=null;
};
function plannerPutStop(t,id,day,beforeId=null){
 if(!plannerValidDay(day))return false;
 const previous=[...t.stops],s=previous.find(x=>x.id===id),origin=previous.find(x=>x.isDeparture);
 if(!s||s.isDeparture||beforeId===id||origin&&day<plannerDay(origin))return false;
 const rest=previous.filter(x=>x!==s);let at=beforeId?rest.findIndex(x=>x.id===beforeId&&plannerDay(x)===day):-1;
 if(at<0){at=rest.findIndex(x=>plannerDay(x)>day||!plannerDay(x));if(at<0)at=rest.length}
 if(origin&&at===0)at=1;
 s.dayAnchor=day;s.date=day;s.time='';s.timeAnchor='auto';s.arrivalAnchor=null;s.departureAnchor=null;s.insertAfter=null;delete s.immediateDeparture;
 rest.splice(at,0,s);plannerReplaceOrder(t,rest,previous);return true;
}
function applyDayPlanner(t){
 if(!t?.stops?.length)return;
 let ready=null,lastDay=null;
 for(const [i,s] of t.stops.entries()){
  const day=plannerDay(s);delete s.nextDeparture;delete s.activityEnd;delete s.scheduleConflict;
  if(!day){s.time='';s.arrivalPending=false;ready=null;lastDay=null;continue}
  const dayStart=localClock(day,plannerStart(t,day));const immediate=s.immediateDeparture&&anchorClock(s.departureAnchor);
  let depart=i===0||day!==lastDay?dayStart:ready;
  if(ready&&depart&&ready>depart){depart=ready;s.scheduleConflict=true}
  if(immediate)depart=immediate;else if(i===0&&s.proposalId&&s.isDeparture&&anchorClock(s.departureAnchor))depart=anchorClock(s.departureAnchor);
  lastDay=day;
  if(i===0){const arrival=depart||dayStart;Object.assign(s,clockFields(arrival));s.legDeparture=null;s.arrivalPending=false;ready=new Date(arrival.getTime()+plannerMinutes(s)*60000);s.activityEnd=clockISO(clockFields(ready));continue}
  const from=t.stops[i-1],leg=savedRouteLeg(t,from,s);
  if(depart){s.legDeparture=clockISO(clockFields(depart));from.nextDeparture=s.legDeparture}else s.legDeparture=null;
  if(!leg||!depart){s.date=day;s.time='';s.arrivalPending=true;if(!leg){s.routeKmFromPrevious=0;s.routeDurationFromPrevious=0}ready=null;continue}
  const arrival=new Date(depart.getTime()+Math.ceil(leg.durationSec/60)*60000);Object.assign(s,clockFields(arrival));s.arrivalPending=false;s.routeDurationFromPrevious=leg.durationSec;s.routeKmFromPrevious=leg.distanceKm;
  ready=new Date(arrival.getTime()+plannerMinutes(s)*60000);s.activityEnd=clockISO(clockFields(ready));
  if(s.date!==day)s.scheduleConflict=true;
 }
}
const applyBeforePlanner=applyRouteTimings;
applyRouteTimings=function(t){return plannerActive(t)?applyDayPlanner(t):applyBeforePlanner(t)};
function plannerMomentField(s){const selected=plannerMoments(s);return `<div class="field planner-moment-field"><label>Momento previsto</label><div class="planner-moments" role="group" aria-label="Momentos previstos">${PLANNER_MOMENTS.map(([key,icon,label])=>`<button type="button" class="planner-moment" data-planner-moment="${key}" aria-label="${label}" title="${label}" aria-pressed="${selected.includes(key)}">${icon}</button>`).join('')}</div></div>`}
function setupDayPlannerForm(stop){
 const t=state.trip,proposal=$('#modal').dataset.suggestion==='true',date=$('#s-date'),time=$('#s-time'),timeField=time.closest('.field'),departure=$('#s-departure');
 const previous=t.stops.find(s=>s.id===stop?.insertAfter),assigned=plannerDay(stop)||(!proposal?(plannerDay(previous)||((typeof routeWorkspaceState!=='undefined'&&plannerValidDay(routeWorkspaceState.day))?routeWorkspaceState.day:null)||plannerDay(t.stops.at(-1))||t.startDate||''):'');
 date.value=assigned;date.closest('.field').querySelector('label').textContent=proposal?'Día previsto (opcional)':'Día previsto';
 const isOrigin=()=>departure.checked;
 timeField.insertAdjacentHTML('afterend',`<div class="field planner-duration"><label for="s-activity-hours">Duración estimada de actividad</label><div class="planner-duration-inputs"><input id="s-activity-hours" type="number" min="0" max="168" step="1" value="${Math.floor(plannerMinutes(stop)/60)}" aria-label="Horas"><span>h</span><input id="s-activity-minutes" type="number" min="0" max="59" step="1" value="${plannerMinutes(stop)%60}" aria-label="Minutos"><span>min</span></div></div>${plannerMomentField(stop)}`);
 const sync=()=>{
  const origin=isOrigin();timeField.querySelector('label').textContent=origin?'Hora de salida del viaje':'Llegada estimada (automática)';
  time.readOnly=!origin;time.disabled=!origin;timeField.hidden=!origin;$('.planner-duration').hidden=origin;$('.planner-moment-field').hidden=origin;
  if(origin&&!time.value)time.value=plannerStart(t,date.value);
  if(!origin)time.value='';
 };
 const previousChange=departure.onchange;departure.onchange=()=>{previousChange?.();sync()};sync();
 for(const button of $$('[data-planner-moment]'))button.onclick=()=>button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
 const save=$('[data-modal-action="save"]'),handler=save?.onclick;
 if(save)save.onclick=async()=>{
  const h=Number($('#s-activity-hours').value),m=Number($('#s-activity-minutes').value);
  if(!isOrigin()&&(!Number.isInteger(h)||!Number.isInteger(m)||h<0||m<0||m>59||h*60+m>10080))return alert('Introduce una duración válida (horas y minutos).');
  const before=t.dayStartTimes;
  if(!proposal&&isOrigin()&&date.value&&time.value&&stopScheduleKey({date:date.value,time:time.value}))t.dayStartTimes={...t.dayStartTimes,[date.value]:time.value};
  try{return await handler?.()}finally{if($('#modal').open&&state.trip===t)t.dayStartTimes=before}
 };
}
const collectBeforePlanner=collectStopTiming;
collectStopTiming=function(){
 if(!plannerActive()||!$('#s-activity-hours'))return collectBeforePlanner();
 const day=$('#s-date').value||null,origin=$('#s-departure').checked,time=$('#s-time').value;
 return {dayAnchor:day,timeAnchor:origin?'start':'auto',arrivalAnchor:null,departureAnchor:origin?clockISO({date:day,time}):null,legDeparture:null,arrivalPending:false,activityMinutes:origin?0:Number($('#s-activity-hours').value)*60+Number($('#s-activity-minutes').value),moments:$$('[data-planner-moment][aria-pressed="true"]').map(b=>b.dataset.plannerMoment),immediateDeparture:false};
};
function plannerTimeLabel(iso,day){if(!iso)return '—';const [date,time]=iso.split('T');return date===day?time:dateFmt(date)+' · '+time}
function plannerCardDetails(s){
 const day=plannerDay(s),momentHTML=PLANNER_MOMENTS.filter(([key])=>plannerMoments(s).includes(key)).map(([,icon,label])=>`<span title="${label}" aria-label="${label}">${icon}</span>`).join('');
 const minutes=plannerMinutes(s),arrival=s.arrivalPending?'pendiente de calcular':s.time?plannerTimeLabel(clockISO(s),day):'—';
 return `<div class="planner-card-times">${s.isDeparture?`<strong>Salida ${esc(arrival)}</strong>`:`${day?`<strong>Llegada ${esc(arrival)}</strong> · `:''}<span>${esc(fmtDuration(minutes*60)||'0 min')} de actividad</span>${s.activityEnd?`<span> · Fin ${esc(plannerTimeLabel(s.activityEnd,day))}</span>`:''}`}${s.nextDeparture?`<span class="planner-next">Salida siguiente ${esc(plannerTimeLabel(s.nextDeparture,day))}</span>`:''}${s.scheduleConflict?'<span class="planner-conflict">El horario supera el día o la salida prevista.</span>':''}${momentHTML?`<div class="planner-card-moments">${momentHTML}</div>`:''}</div>`;
}
const cardBeforePlanner=stopCard;
stopCard=function(s){
 let html=cardBeforePlanner(s);if(!plannerActive()||state.tab!=='ruta')return html;
 html=html.replace(/<button class="mini-btn" data-act="(?:up|down)-stop"[^>]*>[^<]*<\/button>/g,'');
 const date=s.date?`<span>${dateFmt(s.date)}${s.time?' - '+esc(s.time):''}</span>`:'';if(date)html=html.replace(date,'');
 html=html.replace('</h4>','</h4>'+plannerCardDetails(s));
 if(!s._preview){const t=state.trip,i=t.stops.findIndex(x=>x.id===s.id),from=t.stops[i-1];if(from){const leg=savedRouteLeg(t,from,s);if(leg||!s.kmFromPrevious)html=html.replace(/<span class="leg-distance">[^<]*<\/span>/,leg?`<span class="leg-distance">↳ ${num(s.kmFromPrevious||leg.distanceKm)} km desde ${esc(from.name)} · ${fmtDuration(leg.durationSec)||'0 min'} · ${s.kmFromPrevious?'manual':'carretera'}</span>`:`<span class="leg-distance">Trayecto pendiente desde ${esc(from.name)}</span>`)}}
 if(isTripAdmin()&&!s.isDeparture&&!s.proposalId&&state.trip.stops.some(x=>x.id===s.id)){
  html=html.replace('<article class="item stop-item"',`<article class="item stop-item" data-planner-id="${esc(s.id)}"`);
  html=html.replace('</h4>',`<button type="button" class="planner-grip" data-planner-grip="${esc(s.id)}" title="Arrastra para mover o pulsa para elegir posición" aria-label="Mover ${esc(s.name)}">⠿</button></h4>`);
 }else html=html.replace('<article class="item stop-item"',`<article class="item stop-item" data-planner-id="${esc(s.id)}"`);
 return html;
};
function plannerDates(t,entries=t.stops){
 const set=new Set(entries.map(plannerDay).filter(Boolean));if(plannerValidDay(t.startDate)&&plannerValidDay(t.endDate)&&t.startDate<=t.endDate){const date=new Date(t.startDate+'T12:00:00Z');for(let i=0;i<366&&date.toISOString().slice(0,10)<=t.endDate;i++,date.setUTCDate(date.getUTCDate()+1))set.add(date.toISOString().slice(0,10))}return [...set].sort();
}
const listBeforePlanner=stopList;
stopList=function(stops){
 if(!plannerActive()||state.tab!=='ruta')return listBeforePlanner(stops);
 const t=state.trip,admin=isTripAdmin(),pending=typeof pendingSuggestions==='function'?pendingSuggestions():[],proposals=pending.filter(proposalHasDay),ideas=pending.filter(s=>!proposalHasDay(s)),view=proposals.length&&typeof proposalView==='function'?proposalView():null;
 const entries=plannerOrdered([...stops.map(s=>view?.stops.find(x=>x.id===s.id)||s),...proposals.map(s=>({...displayedSuggestion(s),id:s.id,proposalId:s.id}))]);
 const dates=plannerDates(t,entries);if(entries.some(s=>!plannerDay(s)))dates.push('');
 const renderEntry=s=>{const suggestion=proposals.find(p=>p.id===s.proposalId);return suggestion?suggestionCard(suggestion):stopCard(s).replace('<article class="item stop-item"',isShared()?`<article class="item stop-item account-stop" style="--author-color:${routeAccountColor(s.createdBy)}"`:'<article class="item stop-item"')};
 const sections=dates.map((day,i)=>{const items=entries.filter(s=>plannerDay(s)===day);return `<section class="planner-day-group" data-planner-day="${esc(day||'none')}"><div class="planner-day-head" ${day?`data-planner-drop-day="${esc(day)}"`:''}><div><strong>${day?'Día '+(i+1):'Sin día'}</strong>${day?`<span>${dateFmt(day)}</span>`:''}</div>${day?`<label class="planner-day-start" title="Hora de salida desde la parada anterior">Salida ${admin?`<input type="time" data-planner-start="${esc(day)}" aria-label="Hora de salida del día ${esc(day)}" value="${plannerStart(t,day)}">`:`<strong>${plannerStart(t,day)}</strong>`}</label>`:''}</div><div class="list route-stops">${items.map(renderEntry).join('')}${!items.length?'<p class="small muted planner-empty">Sin actividades</p>':''}</div>${day&&admin?`<div class="planner-day-drop" data-planner-end="${esc(day)}" aria-hidden="true"></div>`:''}</section>`}).join('');
 const ideaList=ideas.length?`<section class="unscheduled-proposals" aria-label="Ideas sin día"><h3>Ideas sin día</h3><div class="list">${ideas.map(suggestionCard).join('')}</div></section>`:'';
 return sections+ideaList||listBeforePlanner(stops);
};
async function plannerCommit(change){
 if(!plannerActive()||!isTripAdmin()||account.busy)return;
 const t=state.trip,snapshot=structuredClone(t),scroll=$('#workspace-stops')?.scrollTop||0;
 return accountTask(null,async()=>{
  try{if(change(t)===false)return;sortStopsBySchedule(t);applyRouteTimings(t);await saveTrip();render();const pane=$('#workspace-stops');if(pane)pane.scrollTop=scroll}
  catch(error){if(state.trip===t)Object.assign(t,snapshot);render();throw error}
 });
}
function plannerMoveDialog(id){
 const t=state.trip,s=t.stops.find(x=>x.id===id);if(!s||s.isDeparture||!isTripAdmin())return;
 const origin=t.stops.find(x=>x.isDeparture),days=plannerDates(t).filter(d=>!origin||d>=plannerDay(origin));
 const a=modal('Mover actividad',`<p>${esc(s.name)}</p><div class="field"><label for="planner-move-day">Día</label><select id="planner-move-day">${days.map(d=>`<option value="${esc(d)}" ${d===plannerDay(s)?'selected':''}>${dateFmt(d)}</option>`).join('')}</select></div><div class="field"><label for="planner-move-before">Posición</label><select id="planner-move-before"></select></div>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'Mover',class:'primary'}],'Ruta');
 const refresh=()=>{const day=$('#planner-move-day').value,stops=t.stops.filter(x=>x.id!==id&&!x.isDeparture&&plannerDay(x)===day);$('#planner-move-before').innerHTML=stops.map(x=>`<option value="${esc(x.id)}">Antes de ${esc(x.name)}</option>`).join('')+'<option value="">Al final del día</option>';const next=t.stops[t.stops.indexOf(s)+1];if(next&&plannerDay(next)===day)$('#planner-move-before').value=next.id;else $('#planner-move-before').value=''};
 $('#planner-move-day').onchange=refresh;refresh();a.cancel.onclick=closeModal;
 a.save.onclick=()=>{if(state.trip?.id!==t.id)return closeModal();const day=$('#planner-move-day').value,before=$('#planner-move-before').value;closeModal();if(typeof routeWorkspaceState!=='undefined'&&routeWorkspaceState.day!=='all')routeWorkspaceState.day=day;return plannerCommit(trip=>plannerPutStop(trip,id,day,before||null))};
}
function plannerDropTarget(list,x,y,id){
 const hit=document.elementFromPoint(x,y);if(!hit||!list.contains(hit))return null;
 const group=hit.closest('[data-planner-day]');if(!group||group.hidden)return null;
 const day=group.dataset.plannerDay,origin=state.trip.stops.find(s=>s.isDeparture);if(!plannerValidDay(day)||origin&&day<plannerDay(origin))return null;
 const cards=[...group.querySelectorAll('[data-planner-id]')].filter(c=>!c.hidden&&c.dataset.plannerId!==id&&c.dataset.plannerId!==origin?.id);
 const before=cards.find(c=>{const r=c.getBoundingClientRect();return y<r.top+r.height/2});
 return {day,beforeId:before?.dataset.plannerId||null,element:before||group.querySelector('[data-planner-end]')||group,position:before?'before':'end'};
}
function bindDayPlanner(){
 const list=$('#routeStops');if(!list||list._plannerBound||!plannerActive()||!isTripAdmin())return;list._plannerBound=true;
 list.addEventListener('change',event=>{const input=event.target.closest('[data-planner-start]');if(!input)return;const day=input.dataset.plannerStart,time=input.value;if(!stopScheduleKey({date:day,time})){input.value=plannerStart(state.trip,day);return}plannerCommit(t=>{t.dayStartTimes={...t.dayStartTimes,[day]:time};const origin=t.stops.find(s=>s.isDeparture&&plannerDay(s)===day);if(origin){origin.departureAnchor=clockISO({date:day,time});origin.immediateDeparture=false}return true})});
 let drag=null,suppressClick=false;
 const clearMark=()=>{if(drag?.target){drag.target.element.classList.remove('planner-drop-before','planner-drop-end');drag.target=null}};
 const mark=(x,y)=>{clearMark();drag.target=plannerDropTarget(list,x,y,drag.id);if(drag.target)drag.target.element.classList.add(drag.target.position==='before'?'planner-drop-before':'planner-drop-end')};
 const stopDrag=(commit=false)=>{
  if(!drag)return;const d=drag,target=d.target;clearMark();drag=null;if(d.frame)cancelAnimationFrame(d.frame);d.card.classList.remove('planner-dragging');list.classList.remove('planner-drag-active');
  if(d.active){suppressClick=true;setTimeout(()=>suppressClick=false,350);if(commit&&target&&state.trip===d.trip)plannerCommit(t=>plannerPutStop(t,d.id,target.day,target.beforeId))}
 };
 function autoScroll(){
  if(!drag?.active)return;if(!list.isConnected||state.trip!==drag.trip){stopDrag();return}const pane=list.closest('#workspace-stops'),r=pane?.getBoundingClientRect(),scrollable=pane&&pane.scrollHeight>pane.clientHeight+1,top=scrollable?r.top:0,bottom=scrollable?r.bottom:window.innerHeight,dy=drag.y<top+65?-13:drag.y>bottom-65?13:0;
  if(dy){if(scrollable)pane.scrollTop+=dy;else window.scrollBy(0,dy);mark(drag.x,drag.y)}drag.frame=requestAnimationFrame(autoScroll);
 }
 list.addEventListener('pointerdown',event=>{
  const card=event.target.closest('[data-planner-id]'),grip=event.target.closest('[data-planner-grip]');
  if(!card||!card.querySelector('[data-planner-grip]')||event.button!==0||account.busy||(!grip&&(event.pointerType!=='mouse'||event.target.closest('button,a,input,select,textarea,summary,details'))))return;
  const capture=grip||card;drag={id:card.dataset.plannerId,card,trip:state.trip,pointer:event.pointerId,x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,active:false,target:null};
  capture.setPointerCapture?.(event.pointerId);
 });
 list.addEventListener('pointermove',event=>{
  if(!drag||drag.pointer!==event.pointerId)return;drag.x=event.clientX;drag.y=event.clientY;
  if(!drag.active&&Math.hypot(drag.x-drag.startX,drag.y-drag.startY)>7){drag.active=true;drag.card.classList.add('planner-dragging');list.classList.add('planner-drag-active');drag.frame=requestAnimationFrame(autoScroll)}
  if(drag.active){event.preventDefault();mark(drag.x,drag.y)}
 });
 list.addEventListener('pointerup',event=>{if(drag?.pointer===event.pointerId)stopDrag(true)});
 list.addEventListener('pointercancel',event=>{if(drag?.pointer===event.pointerId)stopDrag()});
 list.addEventListener('lostpointercapture',event=>{if(drag?.pointer===event.pointerId)stopDrag()});
 list.addEventListener('click',event=>{const grip=event.target.closest('[data-planner-grip]');if(grip){event.preventDefault();if(!suppressClick)plannerMoveDialog(grip.dataset.plannerGrip)}});
}
const bindBeforeDayPlanner=bindCommon;
bindCommon=function(){bindBeforeDayPlanner();bindDayPlanner()};
