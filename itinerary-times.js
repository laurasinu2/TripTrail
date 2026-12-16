// All schedule propagation uses stored ORS durations, never another routing request.
const STOP_GAP_SECONDS=7200;
function localClock(date,time){const value=new Date(date+'T'+time);return stopScheduleKey({date,time})&&Number.isFinite(value.getTime())?value:null}
function clockFields(value){const pad=n=>String(n).padStart(2,'0');return {date:`${value.getFullYear()}-${pad(value.getMonth()+1)}-${pad(value.getDate())}`,time:`${pad(value.getHours())}:${pad(value.getMinutes())}`}}
function shiftedClock(date,time,seconds){const value=localClock(date,time);return value?clockFields(new Date(value.getTime()+seconds*1000)):null}
function clockISO(fields){return fields?.date&&fields?.time?fields.date+'T'+fields.time:null}
function anchorClock(value){if(typeof value!=='string')return null;const [date,time]=value.split('T');return localClock(date,time)}
function savedRouteLeg(t,from,to){
 if(!from||!to)return null;
 return [...(t.routeCache?.provider==='ors'?t.routeCache.legs||[]:[]),...(t.routeLegCache||[])].find(l=>{
  if(l.legKey!==tollLegKey(from,to))return false;
  try{const p=JSON.parse(l.requestKey);return (typeof ttRequestMatches==='function'?ttRequestMatches(l,t,from,to):[from.lat,from.lng,to.lat,to.lng].every((v,i)=>Number(v)===Number(p[i]))&&p[4]===routeProfile(t)&&p[5]===tollAllowed(t,from,to)&&p[6]===(t.tollOptions?.avoidMotorways===true))&&Number.isFinite(l.durationSec)&&l.durationSec>=0}catch{return false}
 })||null;
}
const compareWithoutTimingAnchors=compareStopSchedule;
compareStopSchedule=function(a,b){
 const anchored=s=>{const value=s?.arrivalAnchor||s?.departureAnchor;if(!value)return s?.dayAnchor?{...s,date:s.dayAnchor,time:s.timeAnchor==='auto'?'':s.time}:s;const [date,time]=value.split('T');return {...s,date,time}};
 return compareWithoutTimingAnchors(anchored(a),anchored(b));
};
function automaticStopOrder(stops){
 const departure=stops.findLast(s=>s.isDeparture&&s.proposalId)||stops.findLast(s=>s.isDeparture),ordered=[...stops].sort((a,b)=>Number(b===departure)-Number(a===departure)||compareStopSchedule(a,b)),ids=new Set(stops.map(s=>s.id)),children=new Map(),seen=new Set(),result=[];
 for(const s of ordered)if(s!==departure&&s.insertAfter&&s.insertAfter!==s.id&&ids.has(s.insertAfter)){if(!children.has(s.insertAfter))children.set(s.insertAfter,[]);children.get(s.insertAfter).push(s)}
 const visit=s=>{if(seen.has(s.id))return;seen.add(s.id);result.push(s);for(const child of children.get(s.id)||[])visit(child)};
 for(const s of ordered)if(s===departure||!s.insertAfter||!ids.has(s.insertAfter)||s.insertAfter===s.id)visit(s);
 for(const s of ordered)visit(s);return result;
}
function applyRouteTimings(t){
 if(!t?.stops?.length)return;
 for(let i=1;i<t.stops.length;i++){
  const s=t.stops[i];if(!Object.hasOwn(s,'dayAnchor'))s.dayAnchor=s.timeAnchor==='auto'?s.date||null:null;
  if(!Object.hasOwn(s,'arrivalAnchor')&&!Object.hasOwn(s,'departureAnchor')){
   s.arrivalAnchor=s.timeAnchor!=='departure'&&s.time?clockISO(s):null;
   s.departureAnchor=s.timeAnchor==='departure'?s.legDeparture||null:null;
  }
 }
 const first=t.stops[0];if(!Object.hasOwn(first,'departureAnchor'))first.departureAnchor=clockISO(first);
 let ready=anchorClock(first.departureAnchor);
 for(let i=1;i<t.stops.length;i++){
  const s=t.stops[i],leg=savedRouteLeg(t,t.stops[i-1],s);if(!leg){s.arrivalPending=!!(ready||s.arrivalAnchor||s.departureAnchor);delete s.nextDeparture;delete t.stops[i-1].nextDeparture;ready=null;continue}
  const duration=Math.ceil(leg.durationSec/60)*60,arrivalAnchor=anchorClock(s.timeAnchor==='start'?s.departureAnchor:s.arrivalAnchor),departureAnchor=s.timeAnchor==='start'?null:anchorClock(s.departureAnchor);
  let departure=departureAnchor||(!ready&&arrivalAnchor?new Date(arrivalAnchor.getTime()-duration*1000):ready);
  if(ready&&(!departure||departure<ready)&&!(s.immediateDeparture===true&&departureAnchor))departure=ready;
  if(!arrivalAnchor&&!departureAnchor&&departure&&s.dayAnchor){const minimum=localClock(s.dayAnchor,clockFields(departure).time);if(minimum&&minimum>departure)departure=minimum}
  if(arrivalAnchor){const desired=new Date(arrivalAnchor.getTime()-duration*1000);if(!departure||desired>departure)departure=desired}
  if(!departure){if(s.timeAnchor==='auto'){s.time='';s.legDeparture=null;s.arrivalPending=false}delete s.nextDeparture;ready=null;continue}
  t.stops[i-1].nextDeparture=clockISO(clockFields(departure));if(i===1&&!s.immediateDeparture)Object.assign(first,clockFields(departure));
  const arrival=new Date(departure.getTime()+duration*1000);s.legDeparture=clockISO(clockFields(departure));Object.assign(s,clockFields(arrival));s.arrivalPending=false;s.routeDurationFromPrevious=leg.durationSec;s.routeKmFromPrevious=leg.distanceKm;
  ready=new Date(arrival.getTime()+STOP_GAP_SECONDS*1000);if(i<t.stops.length-1)s.nextDeparture=clockISO(clockFields(ready));else delete s.nextDeparture;
 }
}
function collectStopTiming(){
 if($('#modal').dataset.suggestion==='true'&&!$('#s-date')?.value)return {dayAnchor:null,timeAnchor:'auto',arrivalAnchor:null,departureAnchor:null,legDeparture:null,arrivalPending:false};
 let anchor=$('#s-time-anchor')?.value||'arrival';if(anchor==='auto'&&$('#s-time')?.value&&$('#s-time').dataset.calculated!=='true')anchor='arrival';const date=$('#s-leg-departure-date'),time=$('#s-leg-departure-time'),arrival=clockISO({date:$('#s-date')?.value,time:$('#s-time')?.value}),departure=date&&time?clockISO({date:date.value,time:time.value}):null;
 if(anchor==='start')return {timeAnchor:'start',arrivalAnchor:null,departureAnchor:arrival,legDeparture:null,arrivalPending:false};
 return {dayAnchor:anchor==='auto'?$('#s-date')?.value||null:null,timeAnchor:anchor==='departure'&&departure?'departure':anchor==='arrival'&&arrival?'arrival':'auto',arrivalAnchor:anchor==='arrival'?arrival:null,departureAnchor:anchor==='departure'?departure:null,legDeparture:departure,arrivalPending:$('#s-arrival-pending')?.value==='true'};
}
const saveWithoutTimeline=saveTrip;
saveTrip=async function(){if(state.trip){sortStopsBySchedule(state.trip);applyRouteTimings(state.trip)}return saveWithoutTimeline()};
const stopWithoutLegTimes=openStopModal;
openStopModal=function(stop=null){
 stopWithoutLegTimes(stop);if(!$('#s-time'))return;$('#modal').dataset.insertAfter=stop?.insertAfter||'';
 if(typeof plannerActive==='function'&&plannerActive()){setupDayPlannerForm(stop);return}
 const proposalForm=$('#modal').dataset.suggestion==='true';
 const contextStops=stop?.proposalId&&typeof proposalStops==='function'?proposalStops():state.trip.stops;
 const index=stop?.insertAfter?contextStops.findIndex(s=>s.id===stop.insertAfter)+1:contextStops.findIndex(s=>s.id===(stop?.proposalId||stop?.id)),previous=index>0?contextStops[index-1]:index<0?contextStops.at(-1):null;
 const field=$('#s-time').closest('.field'),initialAnchor=stop?.timeAnchor||(!stop?.id?'auto':'arrival');
 $('#s-time').dataset.calculated=String(stop?.timeAnchor==='auto');
 field.insertAdjacentHTML('beforeend',`<input id="s-time-anchor" type="hidden" value="${initialAnchor}"><input id="s-arrival-pending" type="hidden" value="${stop?.arrivalPending===true}">`);
 $('#s-time').oninput=()=>$('#s-time-anchor').value='arrival';$('#s-date').oninput=()=>{if($('#s-time').value)$('#s-time-anchor').value='arrival'};
 const save=$('[data-modal-action="save"]'),saveWithoutTiming=save?.onclick;
 if(save)save.onclick=async()=>{
  const trip=state.trip,previousOrder=trip.stopOrder;
  try{
   trip.stopOrder='automatic';
   const fields=collectStopTiming();if(fields.departureAnchor&&!anchorClock(fields.departureAnchor))return alert('Selecciona fecha y hora de salida v\u00e1lidas.');
   if(!proposalForm&&fields.timeAnchor==='departure'&&!$('#s-date').value)$('#s-date').value=$('#s-leg-departure-date').value;
   return await saveWithoutTiming?.();
  }finally{if($('#modal').open&&state.trip===trip){if(previousOrder===undefined)delete trip.stopOrder;else trip.stopOrder=previousOrder}}
 };
 if(!previous||stop?.isDeparture){field.querySelector('label').textContent='Hora de salida (opcional)';$('#s-time-anchor').value='start';for(const id of ['s-date','s-time'])$('#'+id).oninput=()=>$('#s-time-anchor').value='start';return}
 let leg=savedRouteLeg(stop?.proposalId&&typeof proposalView==='function'?proposalView()||state.trip:state.trip,previous,stop?.proposalId?{...stop,id:stop.proposalId}:stop),duration=leg?.durationSec,known=Number.isFinite(duration),controller,legCoordinates=stop?[Number(stop.lat),Number(stop.lng)]:null;
 const previousIndex=contextStops.findIndex(s=>s.id===previous.id),ready=shiftedClock(previous.date,previous.time,previousIndex===0?0:STOP_GAP_SECONDS);
 let from=stop?.departureAnchor?.split('T')||stop?.legDeparture?.split('T');
 if(!from&&known&&stop?.time){const calculated=shiftedClock(stop.date,stop.time,-duration);if(calculated)from=[calculated.date,calculated.time]}
 from=from||[ready?.date||previous.date||$('#s-date').value,ready?.time||''];
 field.querySelector('label').textContent='Hora de llegada (opcional)';field.insertAdjacentHTML('beforeend',`<p id="s-leg-timing-note" class="small muted">${known?'Duraci\u00f3n ORS: '+fmtDuration(duration):'Calcula el trayecto para conocer la llegada.'}</p><button type="button" class="mini-btn" id="s-calculate-arrival">Calcular trayecto y horarios</button>`);
 $('#s-date').closest('.form-grid').insertAdjacentHTML('afterend',`<div class="form-grid"><div class="field"><label for="s-leg-departure-date">Salida desde ${esc(previous.name)}</label><input id="s-leg-departure-date" type="date" value="${esc(from[0]||'')}"></div><div class="field"><label for="s-leg-departure-time">Hora de salida</label><input id="s-leg-departure-time" type="time" value="${esc(from[1]||'')}"></div></div><p class="small muted">Tras cada llegada se reservan 2 h antes del siguiente trayecto.</p>`);
 function synchronize(anchor){
  $('#s-time-anchor').value=anchor;const coordinatesUnchanged=legCoordinates&&Number($('#s-lat').value)===legCoordinates[0]&&Number($('#s-lng').value)===legCoordinates[1];
  if(!known||!coordinatesUnchanged){$('#s-arrival-pending').value=String(anchor==='departure');return}
  if(anchor==='arrival'){const departure=shiftedClock($('#s-date').value,$('#s-time').value,-duration);if(departure){$('#s-leg-departure-date').value=departure.date;$('#s-leg-departure-time').value=departure.time;$('#s-arrival-pending').value='false'}}
  else{const arrival=shiftedClock($('#s-leg-departure-date').value,$('#s-leg-departure-time').value,duration);if(arrival){$('#s-date').value=arrival.date;$('#s-time').value=arrival.time;$('#s-arrival-pending').value='false'}}
 }
 for(const id of ['s-date','s-time'])$('#'+id).oninput=()=>synchronize('arrival');
 for(const id of ['s-leg-departure-date','s-leg-departure-time'])$('#'+id).oninput=()=>synchronize('departure');
 const calculateButton=$('#s-calculate-arrival'),departureFields=$('#s-leg-departure-date').closest('.form-grid'),timingNote=$('#s-leg-timing-note');
 function syncProposalRouteControls(){
  if(!proposalForm)return;
  const hasDay=!!$('#s-date').value;
  calculateButton.hidden=!hasDay;departureFields.hidden=!hasDay;timingNote.hidden=!hasDay;
  if(departureFields.nextElementSibling)departureFields.nextElementSibling.hidden=!hasDay;
  if(!hasDay){controller?.abort();$('#s-time-anchor').value='auto';$('#s-arrival-pending').value='false'}
 }
 $('#s-date').addEventListener('input',syncProposalRouteControls);syncProposalRouteControls();
 calculateButton.onclick=async()=>{
  if(proposalForm&&!$('#s-date').value)return;
  const button=$('#s-calculate-arrival'),input=$('#s-lat'),tripId=state.trip.id,actor=account.user?.id,lat=Number(input.value),lng=Number($('#s-lng').value);
  if(!input.value||!$('#s-lng').value||!Number.isFinite(lat)||!Number.isFinite(lng))return alert('Elige primero el punto en el mapa o mediante la b\u00fasqueda.');
  controller?.abort();const activeController=new AbortController();controller=activeController;button.disabled=true;
  try{
   const result=await travelAPI('route',{tripId,coordinates:[[Number(previous.lng),Number(previous.lat)],[lng,lat]],profile:routeProfile(),avoidTolls:!tollAllowed(state.trip,previous,stop||{})},activeController.signal);
   if(activeController.signal.aborted||!input.isConnected||state.trip?.id!==tripId||account.user?.id!==actor||proposalForm&&!$('#s-date').value)return;
   duration=result.routes[0].durationSec;legCoordinates=[lat,lng];known=Number.isFinite(duration);const anchor=$('#s-time-anchor').value;
   $('#s-leg-timing-note').textContent='Duraci\u00f3n ORS: '+fmtDuration(duration);
   if(anchor==='arrival'&&$('#s-time').value){const departure=shiftedClock($('#s-date').value,$('#s-time').value,-duration);if(departure){$('#s-leg-departure-date').value=departure.date;$('#s-leg-departure-time').value=departure.time}}
   else{const arrival=shiftedClock($('#s-leg-departure-date').value,$('#s-leg-departure-time').value,duration);if(arrival){$('#s-date').value=arrival.date;$('#s-time').value=arrival.time;$('#s-time').dataset.calculated=String(anchor==='auto');$('#s-arrival-pending').value='false'}}
  }catch(error){if(!activeController.signal.aborted&&input.isConnected)alert(error.message)}finally{if(controller===activeController)button.disabled=false}
 };
 $('#modal').addEventListener('close',()=>controller?.abort(),{once:true});
};
const cardWithoutConnectors=stopCard;
stopCard=function(stop){
 let html=cardWithoutConnectors(stop);
 if(stop.nextDeparture&&!(typeof plannerActive==='function'&&plannerActive()&&state.tab==='ruta'))html=html.replace('</h4>',`</h4><span class="small muted">Salida siguiente: ${esc(stop.nextDeparture.replace('T',' '))}${(typeof plannerActive==='function'&&plannerActive())||stop.id===state.trip.stops[0]?.id||state.trip.stops[state.trip.stops.findIndex(s=>s.id===stop.id)+1]?.immediateDeparture?'':' (+2 h m\u00edn.)'}</span>`);
 if(stop.immediateDeparture&&stop.departureAnchor)html=html.replace('</h4>','</h4><span class="pill immediate-stop">Ir ahora · '+esc(stop.departureAnchor.replace('T',' '))+'</span>');
 if(stop._preview)html=html.replace('</h4>','</h4><span class="small muted">Horario provisional con propuestas</span>');
 const i=state.trip.stops.findIndex(s=>s.id===stop.id),next=state.trip.stops[i+1];
 if(i>0&&routeProfile(state.trip)==='driving-car'&&typeof ttChoice==='function'){const choice=ttChoice(state.trip,state.trip.stops[i-1],stop);html=html.replace('</div><div class="item-actions">','<button type="button" class="mini-btn tt-leg-picker" data-act="route-alternatives" data-id="'+esc(stop.id)+'" title="Elegir trayecto desde la parada anterior">'+esc(choice?TT_LEG_LABELS[choice.kind]||'Ruta elegida':'Elegir ruta A → B')+' ›</button></div><div class="item-actions">')}
 if(next)html+=`<div class="stop-connector"><button type="button" class="mini-btn" data-act="insert-stop" data-id="${esc(stop.id)}" aria-label="${isTripAdmin()?'Insertar parada':'Proponer parada'} entre ${esc(stop.name)} y ${esc(next.name)}">+</button></div>`;
 return html;
};
const actionWithoutInsertion=handleAction;
handleAction=async function(d){
 if(d.act==='insert-stop')return openStopModal({insertAfter:d.id,suggestion:isShared()&&!isTripAdmin()});
 if(['up-stop','down-stop'].includes(d.act)&&isTripAdmin()){state.trip.stopOrder='manual';const stop=state.trip.stops.find(s=>s.id===d.id);if(stop)delete stop.insertAfter}
 return actionWithoutInsertion(d);
};

const renderWithoutTimeline=render;
render=function(){if(state.trip){if(typeof initializeDayPlanner==='function')initializeDayPlanner(state.trip);else if(state.trip.timelineVersion!==2){state.trip.timelineVersion=2;state.trip.stopOrder='automatic'}sortStopsBySchedule(state.trip);applyRouteTimings(state.trip)}return renderWithoutTimeline()};

