// Static OpenStreetMap vector tiles, shared by every enabled filter.
const poiCategories={
 tolls:{label:'Peajes',emoji:'🔴',type:'Peaje',color:'#c92136'},
 parking:{label:'Parkings',emoji:'🅿️',type:'Parking',color:'#1769d2'},
 peaks:{label:'Picos',emoji:'🏔️',type:'Mirador',color:'#73503a'},
 ski:{label:'Esquí y remontes',emoji:'🎿',type:'Actividad',color:'#087ca7'},
 towns:{label:'Pueblos',emoji:'🏘️',type:'Turismo',color:'#8555bb'},
 supermarkets:{label:'Supermercados',emoji:'🛒',type:'Supermercado',color:'#118342'},
 fuel:{label:'Gasolineras',emoji:'⛽',type:'Gasolinera',color:'#cb6409'},
 viewpoints:{label:'Miradores',emoji:'📸',type:'Mirador',color:'#ce3974'}
};
const POI_MIN_ZOOM=8;
const POI_TILEJSON='https://tiles.openfreemap.org/planet/latest';
const POI_PLUGIN='https://cdn.jsdelivr.net/npm/leaflet.vectorgrid@1.3.0/dist/Leaflet.VectorGrid.bundled.js';
const poiState={trip:null,selected:new Set(),map:null,layer:null,status:null,sequence:0,metadata:null,plugin:null,zoomHandler:null};
function validMapPoint(p){return p?.lat!=null&&p?.lng!=null&&Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lng))&&Math.abs(Number(p.lat))<=90&&Math.abs(Number(p.lng))<=180}
function externalNavigationUrls(point){
 if(!validMapPoint(point))return null;
 const pair=encodeURIComponent(Number(point.lat)+','+Number(point.lng));
 return {google:'https://www.google.com/maps/dir/?api=1&destination='+pair+'&travelmode=driving&dir_action=navigate',waze:'https://waze.com/ul?ll='+pair+'&navigate=yes'};
}
function externalNavLinks(point){
 const urls=externalNavigationUrls(point),row=document.createElement('div');row.className='external-nav-links';
 if(!urls)return row;
 for(const [name,url] of [['Google Maps',urls.google],['Waze',urls.waze]]){
  const link=document.createElement('a');link.className='btn';link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=name;row.append(link);
 }
 return row;
}
function immediateStopFields(point,now,first=false){
 if(!validMapPoint(point))throw new Error('Coordenadas no válidas');
 const clock=clockFields(now),stamp=clockISO(clock);
 return {...point,lat:Number(point.lat),lng:Number(point.lng),date:clock.date,time:first?clock.time:'',timeAnchor:first?'start':'departure',arrivalAnchor:null,departureAnchor:stamp,dayAnchor:null,legDeparture:first?null:stamp,arrivalPending:!first,immediateDeparture:true,insertAfter:null,isDeparture:first,done:false};
}
function openImmediateStop(point,existing=null){
 if(!validMapPoint(point)||!state.trip)return;
 const tripId=state.trip.id,admin=isTripAdmin(),shared=isShared(),actor=account.user?.id;
 const initial=point.name||point.display_name?.split(',')[0]||'Parada improvisada';
 const a=modal('Ir ahora', '<p class="notice">La salida se registrará con la hora de confirmación. '+(admin?'Añadir o actualizar la parada en el horario.':'Enviar una propuesta para que el administrador la autorice.')+'</p><div class="field"><label for="now-name">Nombre</label><input id="now-name" maxlength="160" value="'+esc(initial)+'" required></div>'+stopLinkFields(existing||point)+(admin?'':'<div class="field"><label for="now-reason">Motivo</label><textarea id="now-reason" required maxlength="4000"></textarea></div><div class="field"><label for="now-cost">Coste estimado (€)</label><input id="now-cost" type="number" min="0" max="9999999999.99" step="0.01" value="0" required></div>')+'<p class="small muted">La hora de llegada se calculará con los tramos disponibles desde la parada anterior; la navegación externa utiliza tu ubicación actual. No se registra tu ubicación GPS.</p>',[{id:'cancel',label:'Cancelar'},{id:'save',label:admin?'Guardar e ir ahora':'Proponer e ir ahora',class:'primary'}],'Ruta');
 a.cancel.onclick=closeModal;
 a.save.onclick=()=>accountTask(a.save,async()=>{
  if(state.trip?.id!==tripId||account.user?.id!==actor||isTripAdmin()!==admin)throw new Error('El viaje o los permisos han cambiado.');
  const name=$('#now-name').value.trim();if(!name)throw new Error('Introduce un nombre.');
  const t=state.trip,original=existing&&t.stops.find(s=>s.id===existing.id);
  if(existing&&admin&&!original)throw new Error('La parada ya no está disponible.');
  if(original?.isDeparture)throw new Error('El punto de salida original no se modifica con Ir ahora. Selecciona otro punto.');
  const now=new Date(),clock=clockFields(now);
  const draft=immediateStopFields({name,...collectStopLinks(),lat:point.lat,lng:point.lng,address:point.address||point.display_name||Number(point.lat).toFixed(5)+', '+Number(point.lng).toFixed(5),type:point.type||'Parada',emoji:validStopEmoji(point.emoji),osm_type:point.osm_type||null,osm_id:point.osm_id||null,notes:original?.notes||''},now,admin&&!t.stops.length);
  if(admin){
   const before=structuredClone(t);
   try{
    if(original)Object.assign(original,draft,{activityMinutes:original.activityMinutes,moments:original.moments});
    else t.stops.push({...draft,id:uid(),kmFromPrevious:0,routeKmFromPrevious:0,routeDurationFromPrevious:0});
    t.stopOrder='automatic';invalidateRoadRoute(t);await saveTrip();
   }catch(error){if(state.trip===t)Object.assign(t,before);throw error}
  }else{
   if(!shared||!account.user)throw new Error('Inicia sesión para proponer.');
   const reason=$('#now-reason').value.trim(),cost=Number($('#now-cost').value);
   if(!reason||!$('#now-cost').value||!Number.isFinite(cost)||cost<0||cost>9999999999.99)throw new Error('Completa el motivo y el coste.');
   if(typeof routePlanCreateSuggestion==='function'){await routePlanCreateSuggestion(t,{...draft,routePlanId:routePlanId(t)},reason,cost);if(typeof routePlanAllowAutomatic==='function')routePlanAllowAutomatic(t);}else await checked(account.client.from('tt_suggestions').insert({trip_id:tripId,reason,estimated_cost:cost,stop:{...draft,...(typeof routePlanId==='function'?{routePlanId:routePlanId()}: {})}}));
   if(typeof routePlanCreateSuggestion!=='function')await refreshShared();
  }
  closeModal();state.tab='ruta';routeWorkspaceState.day=clock.date;render();
  const nav=modal(admin?'Parada guardada':'Propuesta enviada','<p>'+esc(name)+'</p><p class="small muted">'+(admin?'Salida registrada a las '+esc(clock.time)+'.':'Pendiente de autorización. Puedes navegar sin esperar a la aprobación.')+'</p><div id="now-navigation"></div>',[{id:'close',label:'Cerrar'}],'Ir ahora');
  $('#now-navigation').append(externalNavLinks(point));nav.close.onclick=closeModal;
 });
}
function appendPointNavigation(menu,point,existing=null,allowNow=true){
 if(!menu||!validMapPoint(point))return menu;
 if(allowNow){
  const button=routeWorkspaceButton('Ir ahora','point-now');button.classList.add('primary');
  button.onclick=()=>{state.map?.closePopup?.();openImmediateStop(point,existing)};
  menu.append(button);
 }
 menu.append(externalNavLinks(point));return menu;
}
function stopNavigationPopup(stop,proposal=false){
 const menu=document.createElement('div');menu.className='workspace-point-menu';
 const title=document.createElement('strong');title.textContent=stop.name;
 const type=document.createElement('div');type.className='small muted';type.textContent=stop.type||'Parada';
 menu.append(title,type);
 // Proposal popups already include the links through suggestionDescription.
 if(!proposal){const links=stopLinksHTML(stop);if(links){const holder=document.createElement('div');holder.innerHTML=links;menu.append(holder)}}
 if(typeof packingActivity==='function'&&packingActivity(stop.id)){
  const n=packingForStop(stop.id).length,button=routeWorkspaceButton('Equipaje','point-packing');
  button.innerHTML=packingIcon()+(n?' <span>'+n+'</span>':'');button.title='Equipaje'+(n?' ('+n+')':'');button.setAttribute('aria-label',button.title);button.classList.add('point-packing-icon');
  button.onclick=()=>{state.map?.closePopup?.();proposal?openPackingEditor(stop.id):openStopPackingView(stop.id)};menu.append(button);
 }
 return appendPointNavigation(menu,stop,proposal?null:stop,!proposal&&!stop.isDeparture&&isTripAdmin());
}
const openNavigationBeforeExternal=openNavigation;
openNavigation=function(stop){
 if(!stop)return;
 openNavigationBeforeExternal(stop);
 const body=$('#navBody');if(body){body.prepend(externalNavLinks(stop));const links=stopLinksHTML(stop);if(links)body.insertAdjacentHTML('afterbegin',links)}
};
const pointContentBeforeNavigation=workspacePointContent;
workspacePointContent=function(map,point,place=null){
 const menu=pointContentBeforeNavigation(map,point,place);
 const draft=workspacePointDraft(point,false,'all',place);
 if(!draft)return menu;
 if(place){draft.type=place.type;draft.emoji=place.emoji}
 return appendPointNavigation(menu,draft);
};

function poiCategoryFor(layer,p={}){
 const cls=p.class,sub=p.subclass;
 if(layer==='mountain_peak')return 'peaks';
 if(layer==='place')return ['town','village','hamlet'].includes(cls)?'towns':null;
 if(layer!=='poi')return null;
 if(['toll_booth','toll_gantry'].includes(sub)||['toll_booth','toll_gantry'].includes(cls))return 'tolls';
 if(sub==='parking'||cls==='parking')return 'parking';
 if(sub==='supermarket'||cls==='supermarket')return 'supermarkets';
 if(sub==='fuel'||cls==='fuel'&&sub!=='charging_station')return 'fuel';
 if(sub==='viewpoint'||cls==='viewpoint')return 'viewpoints';
 if(cls==='aerialway'||sub==='winter_sports'||cls==='winter_sports'||sub==='ski_resort'||sub==='skiing')return 'ski';
 return null;
}
function poiFeatureVisible(category,p,zoom,selected){
 if(!category||!selected.has(category)||zoom<POI_MIN_ZOOM)return false;
 // At wider views the source already generalizes features; additionally limit low-ranked towns/peaks.
 if(category==='towns'&&zoom<10&&p.class==='hamlet')return false;
 if(category==='peaks'&&zoom<11&&Number(p.rank)>8)return false;
 return true;
}
// Leaflet overzooms native vector tiles with a CSS scale; compensate icon dimensions.
function poiIconScale(tileZoom,displayZoom){return Math.pow(2,Math.max(0,Math.round(displayZoom)-tileZoom))}
function poiStyle(layer,p,zoom,selected,displayZoom=zoom){
 const category=poiCategoryFor(layer,p);
 if(!poiFeatureVisible(category,p,zoom,selected))return [];
 const scale=poiIconScale(zoom,displayZoom);
 if(category==='tolls'&&typeof L!=='undefined'&&typeof tollSymbolSVG==='function')return {icon:L.icon({iconUrl:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(typeof tollIconSVG==='function'?tollIconSVG(p.class==='toll_gantry'||p.subclass==='toll_gantry'?'gantry':'booth',18):tollSymbolSVG(18)),iconSize:[18/scale,18/scale],iconAnchor:[9/scale,9/scale]}),bubblingMouseEvents:false,poiCategory:'tolls'};
 const color=poiCategories[category].color;
 return {radius:(zoom>=14?7:5)/scale,weight:1.6/scale,color:'#fff',fill:true,fillColor:color,fillOpacity:0.94,opacity:1,bubblingMouseEvents:false,poiCategory:category};
}
function poiTileConfig(metadata){
 const tiles=metadata?.tiles;
 if(!Array.isArray(tiles)||typeof tiles[0]!=='string'||!/^https:\/\/[^/]+\/.*\{z\}.*\{x\}.*\{y\}/.test(tiles[0]))throw new Error('El proveedor no devolvió una URL de teselas válida.');
 const known=['aeroway','boundary','building','housenumber','landcover','landuse','mountain_peak','park','place','poi','transportation','transportation_name','water','water_name','waterway'];
 const layers=[...new Set([...known,...(metadata.vector_layers||[]).map(l=>l.id).filter(id=>typeof id==='string')])];
 const maxNativeZoom=Number.isInteger(metadata.maxzoom)?Math.max(8,Math.min(16,metadata.maxzoom)):14;
 return {url:tiles[0],layers,maxNativeZoom,tms:metadata.scheme==='tms'};
}
function poiStatus(message){if(poiState.status?.isConnected)poiState.status.textContent=message}
function describePoiZoom(map){
 if(!poiState.selected.size)return 'Capas desactivadas.';
 if(!map||map.getZoom()<POI_MIN_ZOOM)return 'Acerca el mapa hasta zoom 8.';
 if(map.getZoom()<13)return 'Capas activas. Los pueblos y picos aparecen antes; acerca el mapa para ver comercios y parkings.';
 return 'Capas activas · datos de la zona visible.';
}
function loadPoiPlugin(){
 if(window.L?.vectorGrid?.protobuf)return Promise.resolve();
 if(poiState.plugin)return poiState.plugin;
 poiState.plugin=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src=POI_PLUGIN;script.async=true;script.crossOrigin='anonymous';
  const timer=setTimeout(()=>{script.remove();reject(new Error('No se pudo cargar el lector de mapas vectoriales.'))},20000);
  script.onload=()=>{clearTimeout(timer);window.L?.vectorGrid?.protobuf?resolve():reject(new Error('El lector vectorial no está disponible.'))};
  script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('No se pudo cargar el lector de mapas vectoriales.'))};
  document.head.append(script);
 }).catch(error=>{poiState.plugin=null;throw error});
 return poiState.plugin;
}
function loadPoiMetadata(){
 if(poiState.metadata)return poiState.metadata;
 poiState.metadata=(async()=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   const response=await fetch(POI_TILEJSON,{credentials:'omit',signal:controller.signal});
   if(!response.ok)throw new Error('OpenFreeMap no disponible ('+response.status+').');
   return poiTileConfig(await response.json());
  }finally{clearTimeout(timer)}
 })().catch(error=>{poiState.metadata=null;throw error});
 return poiState.metadata;
}
function detachPoiLayer(){
 poiState.sequence++;
 const map=poiState.map,layer=poiState.layer;
 if(map&&poiState.zoomHandler)map.off('zoomend moveend',poiState.zoomHandler);
 if(map&&layer)try{if(map.hasLayer(layer))map.removeLayer(layer)}catch{}
 poiState.map=null;poiState.layer=null;poiState.zoomHandler=null;
}
function vectorPoiPopup(map,event){
 if(state.map!==map||!event?.latlng||!event.layer)return;
 const props=event.layer.properties||{},category=event.layer.options?.poiCategory||['poi','place','mountain_peak'].map(layer=>poiCategoryFor(layer,props)).find(k=>k&&poiState.selected.has(k));
 // Every visible symbol is styled with its category. Unknown properties must not invent a destination type.
 if(!category||!poiState.selected.has(category)||!validMapPoint(event.latlng))return;
 if(category==='tolls'){
  const coord=[event.latlng.lng,event.latlng.lat],active=typeof tollMapMarkers!=='undefined'?tollMapMarkers.find(m=>tollDistanceM(m._ttTollPoint?.coord,coord)<=70):null;
  if(event.originalEvent){L.DomEvent.stopPropagation(event.originalEvent);event.originalEvent._stopped=true}
  if(active&&map.hasLayer(active)){active.openPopup();return}
  const name=String(props.name||props['name:es']||props.name_en||props.ref||'Peaje').slice(0,160);
  L.popup({maxWidth:250}).setLatLng(event.latlng).setContent(tollMarkerPopup({name,onRoute:false})).openOn(map);return;
 }
 const cat=poiCategories[category],name=String(props.name||props['name:es']||props.name_en||cat.label).slice(0,160);
 const point={lat:event.latlng.lat,lng:event.latlng.lng,name,display_name:name,type:cat.type,emoji:cat.emoji};
 if(event.originalEvent){L.DomEvent.stopPropagation(event.originalEvent);event.originalEvent._stopped=true}
 const menu=workspacePointContent(map,point,point);
 if(menu)L.popup({maxWidth:250}).setLatLng(event.latlng).setContent(menu).openOn(map);
}
async function syncPoiLayer(){
 const map=state.map,trip=state.trip?.id;
 if(typeof frDrawOfficialMarkers==='function'&&map===frOfficialState.map)frDrawOfficialMarkers(map,state.trip);
 if(!poiState.selected.size){detachPoiLayer();poiStatus('Capas desactivadas.');return}
 if(!map||!map._container?.isConnected){poiStatus('Capas seleccionadas. Cargando mapa…');return}
 if(poiState.map===map&&poiState.layer){poiState.layer.redraw();poiStatus(describePoiZoom(map));return}
 detachPoiLayer();
 const sequence=poiState.sequence;
 poiStatus('Cargando capas del mapa…');
 try{
  const [,config]=await Promise.all([loadPoiPlugin(),loadPoiMetadata()]);
  if(sequence!==poiState.sequence||state.map!==map||state.trip?.id!==trip||!poiState.selected.size||!map._container?.isConnected)return;
  const styles=Object.fromEntries(config.layers.map(id=>[id,[]]));
  for(const id of ['poi','place','mountain_peak'])styles[id]=(p,zoom)=>poiCategoryFor(id,p)==='tolls'&&typeof frHideVectorTolls==='function'&&frHideVectorTolls(map)?[]:poiStyle(id,p,zoom,poiState.selected,map.getZoom());
  // One grid and one tile dataset for all selected categories, not a separate query for each filter.
  const layer=L.vectorGrid.protobuf(config.url,{
   vectorTileLayerStyles:styles,rendererFactory:L.svg.tile,interactive:true,bubblingMouseEvents:false,
   minZoom:POI_MIN_ZOOM,maxNativeZoom:config.maxNativeZoom,maxZoom:19,tms:config.tms,
   updateWhenIdle:true,updateWhenZooming:false,keepBuffer:1,zIndex:5,
   attribution:'<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  });
  let hadError=false;
  layer.on('click',event=>vectorPoiPopup(map,event));
  layer.on('loading',()=>{hadError=false;poiStatus('Cargando datos de la zona visible…')});
  layer.on('tileerror',()=>{hadError=true;poiStatus('No se pudo cargar alguna tesela. Comprueba la conexión o el bloqueador del navegador.')});
  layer.on('load',()=>{if(!hadError)poiStatus(describePoiZoom(map))});
  poiState.map=map;poiState.layer=layer;
  let lastOverzoom=Math.max(0,Math.round(map.getZoom())-config.maxNativeZoom),lastFrench=typeof frHideVectorTolls==='function'&&frHideVectorTolls(map);
  poiState.zoomHandler=()=>{const overzoom=Math.max(0,Math.round(map.getZoom())-config.maxNativeZoom),french=typeof frHideVectorTolls==='function'&&frHideVectorTolls(map);if(overzoom!==lastOverzoom||french!==lastFrench){lastOverzoom=overzoom;lastFrench=french;layer.redraw()}poiStatus(describePoiZoom(map))};
  map.on('zoomend moveend',poiState.zoomHandler);
  layer.addTo(map);
  poiStatus(describePoiZoom(map));
 }catch(error){if(sequence===poiState.sequence)poiStatus(error?.message||'No se pudieron cargar las capas.')}
}
function setupPoiFilters(){
 const tools=document.querySelector('.map-tools');if(!tools||tools.querySelector('.poi-filter'))return;
 const trip=state.trip?.id;if(poiState.trip!==trip){detachPoiLayer();poiState.trip=trip;poiState.selected.clear();poiState.selected.add('tolls')}
 const details=document.createElement('details');details.className='poi-filter';
 const summary=document.createElement('summary');summary.className='poi-layer-button';summary.title='Capas del mapa';summary.setAttribute('aria-label','Capas del mapa');
 summary.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 10 5-10 5L2 8l10-5Z"/><path d="m2 12 10 5 10-5M2 16l10 5 10-5"/></svg><span class="poi-layer-count" hidden></span>';
 const count=summary.querySelector('.poi-layer-count');
 function updateCount(){const n=poiState.selected.size;count.textContent=String(n);count.hidden=!n;summary.setAttribute('aria-label','Capas del mapa'+(n?': '+n+' seleccionadas':''));}
 const body=document.createElement('div');body.className='poi-filter-body card';
 const grid=document.createElement('div');grid.className='poi-filter-grid';
 for(const [key,cat] of Object.entries(poiCategories)){
  const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=poiState.selected.has(key);
  label.append(input,document.createTextNode(cat.emoji+' '+cat.label));grid.append(label);
  input.onchange=()=>{if(input.checked)poiState.selected.add(key);else poiState.selected.delete(key);updateCount();syncPoiLayer()};
 }
 const clear=routeWorkspaceButton('Ocultar todo','poi-clear');
 clear.onclick=()=>{poiState.selected.clear();for(const input of grid.querySelectorAll('input'))input.checked=false;updateCount();syncPoiLayer()};
 const status=document.createElement('p');status.className='small muted';status.setAttribute('aria-live','polite');poiState.status=status;
 const hint=document.createElement('p');hint.className='small muted';hint.textContent='Francia: estaciones oficiales 2025, sin duplicados OSM. Las de tu ruta se destacan; acerca el mapa para ver el resto.';
 const attribution=document.createElement('a');attribution.href='https://www.openstreetmap.org/copyright';attribution.target='_blank';attribution.rel='noopener noreferrer';attribution.textContent='OpenFreeMap · © OpenMapTiles · OpenStreetMap';
 const buttons=document.createElement('div');buttons.className='row wrap';buttons.append(clear);
 updateCount();status.textContent=describePoiZoom(state.map);
 body.append(grid,hint,buttons,status,attribution);details.append(summary,body);tools.prepend(details);
 details.addEventListener('toggle',()=>{if(details.open)for(const other of tools.querySelectorAll('details'))if(other!==details)other.open=false});
}
const renderBeforePoi=render;
render=function(){detachPoiLayer();if(typeof frDetachOfficialMap==='function')frDetachOfficialMap();const result=renderBeforePoi();if(state.trip&&state.tab==='ruta')setupPoiFilters();if(state.trip&&typeof ttEnsureSummary==='function')ttEnsureSummary(state.trip).catch(e=>console.warn('Toll summary',e));return result};
const initBeforePoi=initMap;
initMap=async function(){const element=$('#map');await initBeforePoi();if(element?.isConnected&&state.map?._container===element&&poiState.selected.size)await syncPoiLayer()};


