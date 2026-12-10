// Optional OSM places: explicit, bounded viewport requests, never automatic background downloads.
const poiCategories={
 parking:{label:'Parkings',emoji:'🅿️',type:'Parking',filters:['["amenity"="parking"]']},
 peaks:{label:'Picos',emoji:'🏔️',type:'Mirador',filters:['["natural"="peak"]']},
 ski:{label:'Esquí',emoji:'🎿',type:'Actividad',filters:['["piste:type"~"^(downhill|nordic)$"]','["landuse"="winter_sports"]["name"]']},
 towns:{label:'Pueblos',emoji:'🏘️',type:'Turismo',filters:['["place"~"^(town|village|hamlet)$"]["name"]']},
 supermarkets:{label:'Supermercados',emoji:'🛒',type:'Supermercado',filters:['["shop"="supermarket"]']},
 fuel:{label:'Gasolineras',emoji:'⛽',type:'Gasolinera',filters:['["amenity"="fuel"]']},
 viewpoints:{label:'Miradores',emoji:'📸',type:'Mirador',filters:['["tourism"="viewpoint"]']}
};
const poiState={trip:null,selected:new Set(),places:[],loaded:false,map:null,layer:null,controller:null,lastRequest:0,blockedUntil:0,cache:new Map(),status:null};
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
 const a=modal('Ir ahora', '<p class="notice">La salida se registrará con la hora de confirmación. '+(admin?'Añadir o actualizar la parada en el horario.':'Enviar una propuesta para que el administrador la autorice.')+'</p><div class="field"><label for="now-name">Nombre</label><input id="now-name" maxlength="160" value="'+esc(initial)+'" required></div>'+(admin?'':'<div class="field"><label for="now-reason">Motivo</label><textarea id="now-reason" required maxlength="4000"></textarea></div><div class="field"><label for="now-cost">Coste estimado (€)</label><input id="now-cost" type="number" min="0" max="9999999999.99" step="0.01" value="0" required></div>')+'<p class="small muted">La hora de llegada se calculará con los tramos disponibles desde la parada anterior; la navegación externa utiliza tu ubicación actual. No se registra tu ubicación GPS.</p>',[{id:'cancel',label:'Cancelar'},{id:'save',label:admin?'Guardar e ir ahora':'Proponer e ir ahora',class:'primary'}],'Ruta');
 a.cancel.onclick=closeModal;
 a.save.onclick=()=>accountTask(a.save,async()=>{
  if(state.trip?.id!==tripId||account.user?.id!==actor||isTripAdmin()!==admin)throw new Error('El viaje o los permisos han cambiado.');
  const name=$('#now-name').value.trim();if(!name)throw new Error('Introduce un nombre.');
  const t=state.trip,original=existing&&t.stops.find(s=>s.id===existing.id);
  if(existing&&admin&&!original)throw new Error('La parada ya no está disponible.');
  if(original?.isDeparture)throw new Error('El punto de salida original no se modifica con Ir ahora. Selecciona otro punto.');
  const now=new Date(),clock=clockFields(now);
  const draft=immediateStopFields({name,lat:point.lat,lng:point.lng,address:point.address||point.display_name||Number(point.lat).toFixed(5)+', '+Number(point.lng).toFixed(5),type:point.type||'Parada',emoji:validStopEmoji(point.emoji),osm_type:point.osm_type||null,osm_id:point.osm_id||null,notes:original?.notes||''},now,admin&&!t.stops.length);
  if(admin){
   const before=structuredClone(t);
   try{
    if(original)Object.assign(original,draft);
    else t.stops.push({...draft,id:uid(),kmFromPrevious:0,routeKmFromPrevious:0,routeDurationFromPrevious:0});
    t.stopOrder='automatic';invalidateRoadRoute(t);await saveTrip();
   }catch(error){if(state.trip===t)Object.assign(t,before);throw error}
  }else{
   if(!shared||!account.user)throw new Error('Inicia sesión para proponer.');
   const reason=$('#now-reason').value.trim(),cost=Number($('#now-cost').value);
   if(!reason||!$('#now-cost').value||!Number.isFinite(cost)||cost<0||cost>9999999999.99)throw new Error('Completa el motivo y el coste.');
   await checked(account.client.from('tt_suggestions').insert({trip_id:tripId,reason,estimated_cost:cost,stop:draft}));
   await refreshShared();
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
 return appendPointNavigation(menu,stop,proposal?null:stop,!proposal&&!stop.isDeparture&&isTripAdmin());
}
const openNavigationBeforeExternal=openNavigation;
openNavigation=function(stop){
 if(!stop)return;
 openNavigationBeforeExternal(stop);
 const body=$('#navBody');if(body)body.prepend(externalNavLinks(stop));
};
const pointContentBeforeNavigation=workspacePointContent;
workspacePointContent=function(map,point,place=null){
 const menu=pointContentBeforeNavigation(map,point,place);
 const draft=workspacePointDraft(point,false,'all',place);
 if(!draft)return menu;
 if(place){draft.type=place.type;draft.emoji=place.emoji}
 return appendPointNavigation(menu,draft);
};
function poiBounds(map){
 if(!map||map.getZoom()<12)return null;
 const b=map.getBounds(),s=b.getSouth(),w=b.getWest(),n=b.getNorth(),e=b.getEast();
 if(![s,w,n,e].every(Number.isFinite)||s>=n||w>=e||s< -90||n>90||w< -180||e>180||n-s>.28||e-w>.50||(n-s)*(e-w)>.09)return null;
 const down=v=>Math.floor(v*100)/100,up=v=>Math.ceil(v*100)/100;
 return [Math.max(-90,down(s)),Math.max(-180,down(w)),Math.min(90,up(n)),Math.min(180,up(e))];
}
function poiQuery(bounds,selected){
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite))throw new Error('Zona no válida');
 const [s,w,n,e]=bounds;if(s>=n||w>=e||s< -90||n>90||w< -180||e>180||n-s>.301||e-w>.521||(n-s)*(e-w)>.11)throw new Error('Zona demasiado grande');
 const bbox=bounds.join(',');
 const keys=[...new Set(selected)].filter(k=>Object.hasOwn(poiCategories,k)).sort();
 if(!keys.length)throw new Error('Selecciona una categoría');
 return '[out:json][timeout:15][maxsize:16777216];'+keys.map(k=>'('+poiCategories[k].filters.map(f=>'nwr'+f+'('+bbox+');').join('')+');out center 20;').join('');
}
function poiKinds(tags={}){
 return [tags.amenity==='parking'?'parking':null,tags.natural==='peak'?'peaks':null,['downhill','nordic'].includes(tags['piste:type'])||tags.landuse==='winter_sports'?'ski':null,['town','village','hamlet'].includes(tags.place)?'towns':null,tags.shop==='supermarket'?'supermarkets':null,tags.amenity==='fuel'?'fuel':null,tags.tourism==='viewpoint'?'viewpoints':null].filter(Boolean);
}
function parsePoiResponse(data,selected){
 const seen=new Set(),counts={},out=[];
 for(const item of Array.isArray(data?.elements)?data.elements:[]){
  const id=item.type+'/'+item.id;
  if(seen.has(id)||!['node','way','relation'].includes(item.type)||!Number.isSafeInteger(item.id))continue;
  const kinds=poiKinds(item.tags).filter(k=>selected.includes(k)&&(counts[k]||0)<20);
  const point={lat:item.lat??item.center?.lat,lng:item.lon??item.center?.lon};
  if(!kinds.length||!validMapPoint(point))continue;
  const k=kinds[0],cat=poiCategories[k];seen.add(id);counts[k]=(counts[k]||0)+1;
  out.push({...point,lat:Number(point.lat),lng:Number(point.lng),name:String(item.tags?.name||item.tags?.brand||cat.label).slice(0,160),display_name:String(item.tags?.name||item.tags?.brand||cat.label).slice(0,160),type:cat.type,emoji:cat.emoji,category:k,osm_id:String(item.id),osm_type:item.type,approximate:item.type!=='node'});
 }
 return out;
}
function poiStatus(message){if(poiState.status?.isConnected)poiState.status.textContent=message}
function drawPoiLayer(){
 const map=state.map;if(!map||typeof L==='undefined'||!map._container?.isConnected)return;
 if(poiState.map!==map){poiState.map=map;poiState.layer=L.layerGroup().addTo(map)}
 poiState.layer.clearLayers();
 for(const p of poiState.places){
  if(!poiState.selected.has(p.category))continue;
  const icon=L.divIcon({className:'poi-marker-wrapper',html:'<span class="poi-marker">'+esc(p.emoji)+'</span>',iconSize:[28,28],iconAnchor:[14,14]});
  const marker=L.marker([p.lat,p.lng],{icon,title:p.name,zIndexOffset:-500,bubblingMouseEvents:false}).addTo(poiState.layer);
  marker.bindPopup(()=>{
   const menu=workspacePointContent(map,p,p);
   if(p.approximate&&menu){const note=document.createElement('small');note.textContent='Punto central aproximado; comprueba el acceso por carretera.';menu.append(note)}
   return menu;
  },{maxWidth:250});
 }
}
async function loadVisiblePois(button){
 const map=state.map,trip=state.trip?.id;
 if(!map)return poiStatus('El mapa todavía no está disponible.');
 const bounds=poiBounds(map);
 if(!bounds)return poiStatus('Acerca el mapa (zoom 12 o superior) para consultar una zona pequeña.');
 const selected=[...poiState.selected].sort();if(!selected.length)return poiStatus('Selecciona al menos una categoría.');
 const key=JSON.stringify([bounds,selected]),cached=poiState.cache.get(key),now=Date.now();
 if(cached&&now-cached.time<600000){poiState.places=cached.places;poiState.loaded=true;drawPoiLayer();return poiStatus(cached.places.length+' lugares · zona guardada')}
 if(now<poiState.blockedUntil)return poiStatus('Servicio temporalmente limitado. Vuelve a intentarlo más tarde.');
 if(now-poiState.lastRequest<20000||poiState.controller)return poiStatus('Espera unos segundos antes de consultar otra zona.');
 const controller=new AbortController();poiState.controller=controller;poiState.lastRequest=now;button.disabled=true;poiStatus('Cargando puntos de interés…');
 const timeout=setTimeout(()=>controller.abort(),25000);
 try{
  const response=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',body:new URLSearchParams({data:poiQuery(bounds,selected)}),signal:controller.signal});
  if(!response.ok){
   if([403,429,503,504].includes(response.status)){
    const retry=Number(response.headers.get('Retry-After'));poiState.blockedUntil=response.status===403?Infinity:Date.now()+Math.max(120000,Number.isFinite(retry)?retry*1000:0);
   }
   throw new Error('OpenStreetMap no disponible ('+response.status+').');
  }
  const data=await response.json();if(data.remark&&/runtime error|timed out/i.test(data.remark))throw new Error('La consulta superó el límite; acerca el mapa.');
  if(controller.signal.aborted||state.trip?.id!==trip||poiState.controller!==controller)return;
  const places=parsePoiResponse(data,selected);
  poiState.cache.set(key,{time:Date.now(),places});while(poiState.cache.size>12)poiState.cache.delete(poiState.cache.keys().next().value);
  poiState.places=places;poiState.loaded=true;drawPoiLayer();poiStatus(places.length+' lugares · hasta 20 por categoría');
 }catch(error){if(poiState.controller===controller)poiStatus(controller.signal.aborted?'Consulta cancelada o demasiado lenta.':error.message)}
 finally{clearTimeout(timeout);if(poiState.controller===controller)poiState.controller=null;button.disabled=false}
}
function setupPoiFilters(){
 const actions=document.querySelector('.workspace-actions');if(!actions||actions.querySelector('.poi-filter'))return;
 const trip=state.trip?.id;if(poiState.trip!==trip){poiState.controller?.abort();poiState.controller=null;poiState.trip=trip;poiState.selected.clear();poiState.places=[];poiState.loaded=false;poiState.layer=null;poiState.map=null}
 const details=document.createElement('details');details.className='poi-filter';
 const summary=document.createElement('summary');summary.className='btn workspace-button';summary.textContent='Capas · 0';
 const body=document.createElement('div');body.className='poi-filter-body card';
 const grid=document.createElement('div');grid.className='poi-filter-grid';
 for(const [key,cat] of Object.entries(poiCategories)){
  const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=poiState.selected.has(key);
  label.append(input,document.createTextNode(cat.emoji+' '+cat.label));grid.append(label);
  input.onchange=()=>{if(input.checked)poiState.selected.add(key);else poiState.selected.delete(key);summary.textContent='Capas · '+poiState.selected.size;drawPoiLayer();poiStatus('Pulsa Cargar zona para actualizar los lugares.')};
 }
 const load=routeWorkspaceButton('Cargar zona','poi-load'),clear=routeWorkspaceButton('Ocultar todo','poi-clear');
 load.onclick=()=>loadVisiblePois(load);clear.onclick=()=>{poiState.controller?.abort();poiState.selected.clear();poiState.places=[];poiState.loaded=false;for(const input of grid.querySelectorAll('input'))input.checked=false;summary.textContent='Capas · 0';drawPoiLayer();poiStatus('Capas desactivadas.')};
 const status=document.createElement('p');status.className='small muted';status.setAttribute('aria-live','polite');poiState.status=status;
 const hint=document.createElement('p');hint.className='small muted';hint.textContent='Acerca el mapa y carga la zona manualmente. No se consultan datos al moverlo.';
 const attribution=document.createElement('a');attribution.href='https://www.openstreetmap.org/copyright';attribution.target='_blank';attribution.rel='noopener noreferrer';attribution.textContent='© OpenStreetMap contributors · Overpass';
 const buttons=document.createElement('div');buttons.className='row wrap';buttons.append(load,clear);
 summary.textContent='Capas · '+poiState.selected.size;status.textContent=poiState.loaded?'Última zona cargada.':'Capas desactivadas.';
 body.append(grid,hint,buttons,status,attribution);details.append(summary,body);actions.prepend(details);
}
const renderBeforePoi=render;
render=function(){const result=renderBeforePoi();if(state.trip&&state.tab==='ruta')setupPoiFilters();return result};
const initBeforePoi=initMap;
initMap=async function(){const element=$('#map');await initBeforePoi();if(element?.isConnected&&state.map?._container===element&&poiState.loaded)drawPoiLayer()};
