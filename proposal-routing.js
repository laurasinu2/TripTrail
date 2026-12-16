// Pending routes are a private preview; approvals remain the only way to change the itinerary.
const proposalPlans=new Map(),proposalRequests=new Map(),proposalManualRequests=new Set();
function proposalPlanKey(t=state.trip){return JSON.stringify({actor:account.user?.id,trip:t.id,route:routeSignature(t),dayStartTimes:t.dayStartTimes,stops:t.stops.map(s=>[s.id,s.date,s.time,s.arrivalAnchor,s.departureAnchor,s.dayAnchor,s.timeAnchor,s.isDeparture,s.insertAfter,s.activityMinutes,s.moments]),proposals:scheduledSuggestions().map(s=>[s.id,s.stop])})}
function proposalPlanSlot(t=state.trip){return account.user?.id+'|'+t.id+'|'+(typeof routePlanId==='function'?routePlanId(t):'main')}
function proposalView(t=state.trip){const plan=proposalPlans.get(proposalPlanSlot(t));return plan?.key===proposalPlanKey(t)?plan.trip:null}
function proposalStops(t=state.trip){
 const pending=scheduledSuggestions().map(s=>({...structuredClone(s.stop),id:s.id,proposalId:s.id,createdBy:s.created_by}));
 const entries=[...structuredClone(t.stops),...pending];return typeof plannerActive==='function'&&plannerActive(t)?plannerOrdered(entries):automaticStopOrder(entries);
}
async function calculateProposalPreview(t=state.trip){
 if(!scheduledSuggestions().length)return null;
 const key=proposalPlanKey(t),slot=proposalPlanSlot(t),existing=proposalView(t);if(existing){proposalManualRequests.delete(key);return existing}if(proposalRequests.has(key))return proposalRequests.get(key);
 const task=(async()=>{
  const virtual={...structuredClone(t),stops:proposalStops(t),stopOrder:t.stopOrder||'automatic',timelineVersion:t.timelineVersion||2},previous=proposalPlans.get(slot)?.trip;
  if(previous){virtual.routeLegCache=[...(previous.routeCache?.legs||[]),...(t.routeCache?.legs||[]),...(t.routeLegCache||[])];if(previous.routeCache?.signature===routeSignature(virtual))virtual.routeCache=structuredClone(previous.routeCache)}
  const manual=proposalManualRequests.delete(key),paused=typeof routePlanIsPaused==='function'&&routePlanIsPaused(t);const cache=await fetchRoadRoute(virtual,{localOnly:paused&&!manual,allowNetwork:manual});if(!cache)return null;applyRouteTimings(virtual);
  let affected=false;
  for(let i=0;i<virtual.stops.length;i++){const stop=virtual.stops[i];affected||=!!stop.proposalId;stop._preview=affected;if(i){stop._previewPrevious=virtual.stops[i-1].name;stop._previewLeg=savedRouteLeg(virtual,virtual.stops[i-1],stop)}}
  if(state.trip?.id===t.id&&proposalPlanKey(state.trip)===key)proposalPlans.set(slot,{key,trip:virtual});
  return virtual;
 })();proposalRequests.set(key,task);try{return await task}finally{proposalRequests.delete(key)}
}
const mapWithoutProposalRoads=initMap;
initMap=async function(){
 const element=$('#map');await mapWithoutProposalRoads();if(!element?.isConnected||$('#map')!==element||!state.map||!scheduledSuggestions().length)return;
 const tripId=state.trip.id,map=state.map;
 try{
  const preview=await calculateProposalPreview();if(!element.isConnected||$('#map')!==element||state.map!==map||state.trip?.id!==tripId)return;
  if(!preview){const status=$('#proposal-route-status');if(status)status.textContent='Hay trayectos propuestos pendientes de calcular.';return;}
  for(let i=1;i<preview.stops.length;i++){
   const from=preview.stops[i-1],to=preview.stops[i];if(!from.proposalId&&!to.proposalId)continue;
   const leg=savedRouteLeg(preview,from,to);if(!leg?.geometry?.length)continue;
   const author=to.proposalId?to.createdBy:from.createdBy;
   const layer=L.polyline(leg.geometry.map(([lng,lat])=>[lat,lng]),{color:routeAccountColor(author),weight:4,opacity:.85,dashArray:'6 8',interactive:false}).addTo(map);layer._ttToId=to.id;(map._ttProposalLayers||=[]).push(layer);
  }
  const list=$('#routeStops');if(list){list.innerHTML=stopList(state.trip.stops);bindCommon()}
  const status=$('#proposal-route-status');if(status)status.textContent='Propuestas ORS: '+num(preview.routeCache?.distanceKm||0)+' km, '+fmtDuration(preview.routeCache?.durationSec||0)+'. Horarios provisionales según la duración de cada actividad.';
 }catch(error){const status=$('#proposal-route-status');if(status&&element.isConnected)status.textContent=typeof routePlanErrorText==='function'?routePlanErrorText(error,'calcular las propuestas'):'No se pudo calcular la propuesta: '+error.message}
};
const panelWithoutProposalStatus=routePanel;
routePanel=function(){const html=panelWithoutProposalStatus();return scheduledSuggestions().length?html.replace('<div id="routeStops">','<div class="row wrap"><p id="proposal-route-status" class="small muted">'+(typeof routePlanIsPaused==='function'&&routePlanIsPaused()?'Comprobando trayectos guardados…':'Calculando trayectos propuestos y horarios…')+'</p><button type="button" class="mini-btn" data-act="recalc-proposals">Calcular propuestas</button></div><div id="routeStops">'):html};
const actionBeforeProposalRecalc=handleAction;
handleAction=async function(d){if(d.act==='recalc-proposals'){if(!state.trip||!scheduledSuggestions().length)return;const key=proposalPlanKey();proposalManualRequests.add(key);render();return}return actionBeforeProposalRecalc(d)};
const cardWithoutPreviewLeg=stopCard;
stopCard=function(stop){let html=cardWithoutPreviewLeg(stop);if(stop._preview&&stop._previewLeg)html=html.replace(/<span class="leg-distance">[^<]*<\/span>/,`<span class="leg-distance">${num(stop._previewLeg.distanceKm)} km desde ${esc(stop._previewPrevious)} ? ${fmtDuration(stop._previewLeg.durationSec)} ? propuesta ORS</span>`);return html};
const resetWithoutProposalPlans=resetAccount;
resetAccount=async function(user){proposalPlans.clear();proposalManualRequests.clear();return resetWithoutProposalPlans(user)};
// Run after all Leaflet marker/preview wrappers have finished, including asynchronous proposals.
const mapBeforeWorkspaceFilter=initMap;
initMap=async function(){
 const element=$('#map');await mapBeforeWorkspaceFilter();
 if(element?.isConnected&&$('#map')===element&&typeof routeWorkspaceRefresh==='function')routeWorkspaceRefresh();
 if(typeof ttSyncLegPreview==='function')ttSyncLegPreview();
};
startTravel().catch(error=>alert(error.message));

