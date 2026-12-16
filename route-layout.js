// Route workspace: preserve existing controls and map instances when changing layout.
const routeWorkspaceState={expanded:null,stopsOpen:true,infoOpen:false,day:'all',tripKey:null};
let routeWorkspaceRefresh=null;
let routeWorkspaceSearch=null,routeWorkspaceObserver=null;
function cancelWorkspaceSearch(){
  routeWorkspaceSearch?.abort();
  routeWorkspaceSearch=null;
}
function resizeWorkspaceMap(){
  const map=state.map;
  const refresh=()=>{
    if(map&&state.map===map&&map._container?.isConnected)map.invalidateSize?.({pan:false,debounceMoveend:true});
  };
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>requestAnimationFrame(refresh));
  else setTimeout(refresh,0);
}
function routeWorkspaceButton(label,action){
  const button=document.createElement('button');
  button.type='button';button.className='btn workspace-button';button.textContent=label;
  button.dataset.workspaceAction=action;
  return button;
}
function workspaceDay(value){
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value?value:'none';
}
function workspaceStopDay(s,t=state.trip){return typeof plannerActive==='function'&&plannerActive(t)?plannerDay(s):s.date}
function workspaceMatches(day,filter){return filter==='all'||workspaceDay(day)===filter}
function workspaceDates(trip,suggestions=[],preview=null){
  const dates=new Set([...trip.stops,...(preview?.stops||[]),...suggestions.map(s=>s.stop)].map(s=>workspaceDay(workspaceStopDay(s,trip))).filter(d=>d!=='none'));
  const start=workspaceDay(trip.startDate),end=workspaceDay(trip.endDate);
  if(start!=='none'&&end!=='none'&&start<=end){
    let d=new Date(start+'T12:00:00Z');
    for(let i=0;i<366&&d.toISOString().slice(0,10)<=end;i++,d.setUTCDate(d.getUTCDate()+1))dates.add(d.toISOString().slice(0,10));
  }
  return ['all',...Array.from(dates).sort(),'none'];
}
const workspaceCardBeforeFilter=stopCard;
stopCard=function(stop){
  return workspaceCardBeforeFilter(stop).replace(/<article class="item stop-item[^"]*"/,m=>m+' data-workspace-day="'+workspaceDay(workspaceStopDay(stop))+'"').replace('<div class="stop-connector">','<div class="stop-connector" data-workspace-connector="'+workspaceDay(workspaceStopDay(stop))+'">');
};
const workspaceSuggestionBeforeFilter=suggestionCard;
suggestionCard=function(s){
  const shown=displayedSuggestion(s);
  return workspaceSuggestionBeforeFilter(s).replace('<article class="item suggestion-item"','<article class="item suggestion-item" data-workspace-day="'+(proposalHasDay(s)?workspaceDay(workspaceStopDay(shown)):'none')+'"');
};
// Use the original save/proposal flows and their permission checks; map clicks only prepare a draft.
function workspacePointActions(shared,admin){
  return [...(shared?[{label:'Proponer parada',suggestion:true}]:[]),...(admin?[{label:'Añadir parada',suggestion:false}]:[])];
}
function workspacePointDraft(point,suggestion,day='all',place=null){
  const lat=Number(point?.lat),lng=Number(point?.lng);
  if(point?.lat==null||point?.lng==null||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return null;
  const date=workspaceDay(day);
  return {lat,lng,suggestion,date:date==='none'?'':date,name:place?.name||place?.display_name?.split(',')[0]||'',...(place?.type?{type:place.type}:{}),...(place?.emoji?{emoji:place.emoji}:{}),address:place?.display_name||lat.toFixed(5)+', '+lng.toFixed(5),...(place?.osm_id&&['node','way','relation'].includes(place.osm_type)?{osm_id:place.osm_id,osm_type:place.osm_type}:{})};
}
function workspacePointContent(map,point,place=null){
  const tripId=state.trip?.id;
  const draft=workspacePointDraft(point,false,'all',place);
  if(!draft)return null;
  const menu=document.createElement('div');menu.className='workspace-point-menu';
  const heading=document.createElement('strong');heading.textContent=draft.name||'Punto seleccionado';
  const coords=document.createElement('div');coords.className='small muted';coords.textContent=draft.address;
  menu.append(heading,coords);
  for(const action of workspacePointActions(isShared(),isTripAdmin())){
    const button=routeWorkspaceButton(action.label,action.suggestion?'point-propose':'point-add');
    if(!action.suggestion)button.classList.add('primary');
    button.onclick=()=>{
      if(state.tab!=='ruta'||state.trip?.id!==tripId||state.map!==map)return;
      if(action.suggestion?!isShared():!isTripAdmin())return;
      const next=workspacePointDraft(point,action.suggestion,routeWorkspaceState.day,place);
      if(!next)return;
      map.closePopup?.();openStopModal(next);
    };
    menu.append(button);
  }
  return menu;
}
function bindWorkspaceMapSelection(map){
  if(!map?.on||map._ttWorkspaceSelection)return;
  map._ttWorkspaceSelection=true;
  map.on('click',event=>{
    if(state.map!==map||state.tab!=='ruta'||!state.trip||document.querySelector('dialog[open]'))return;
    const point=event.latlng,content=workspacePointContent(map,point);
    if(!content||typeof L==='undefined'||!L.popup)return;
    const desktop=window.matchMedia?.('(min-width: 901px)').matches===true;
    const expanded=routeWorkspaceState.expanded;
    const left=expanded&&desktop&&routeWorkspaceState.infoOpen?(document.getElementById('workspace-info')?.offsetWidth||0)+28:18;
    const right=expanded&&desktop&&routeWorkspaceState.stopsOpen?(document.getElementById('workspace-stops')?.offsetWidth||0)+28:18;
    L.popup({maxWidth:240,autoPanPaddingTopLeft:[left,expanded?130:18],autoPanPaddingBottomRight:[right,24]}).setLatLng(point).setContent(content).openOn(map);
  });
}
const mapBeforeWorkspaceSelection=initMap;
initMap=async function(){
  const element=document.getElementById('map');await mapBeforeWorkspaceSelection();
  if(element?.isConnected&&document.getElementById('map')===element&&state.map?._container===element)bindWorkspaceMapSelection(state.map);
};
function setupRouteWorkspace(){
  const shell=document.querySelector('#app > .app-shell'),panel=document.getElementById('panel');
  const mapCard=panel?.querySelector('.map-card'),grid=mapCard?.parentElement;
  const stops=grid?.querySelector('#routeStops')?.closest('section');
  if(!shell||!grid||!stops)return;
  if(routeWorkspaceState.expanded===null)routeWorkspaceState.expanded=window.matchMedia?.('(min-width: 901px)').matches===true;
  const tripKey=(typeof tripGroup==='function'?tripGroup(state.trip.id):state.trip.id)+'|'+state.trip.id+'|'+(typeof routePlanId==='function'?routePlanId():'main');
  if(routeWorkspaceState.tripKey!==tripKey){routeWorkspaceState.tripKey=tripKey;routeWorkspaceState.day='all'}
  shell.classList.add('route-workspace-shell');panel.classList.add('route-workspace-panel');
  grid.classList.add('route-workspace-grid');stops.classList.add('route-workspace-stops');stops.id='workspace-stops';
  const originalInfo=[shell.querySelector(':scope > .topbar'),shell.querySelector(':scope > .car-toolbar'),shell.querySelector(':scope > .hero'),...Array.from(panel.children).filter(el=>el!==grid)].filter(Boolean);
  const anchors=new Map();
  const toolbar=document.createElement('div');toolbar.className='workspace-toolbar';
  const actions=document.createElement('div');actions.className='workspace-actions';
  const expand=routeWorkspaceButton('Ampliar mapa','expand'),toggleStops=routeWorkspaceButton('Ocultar ruta','stops'),toggleInfo=routeWorkspaceButton('Viaje y coche','info');
  expand.setAttribute('aria-pressed','false');toggleStops.setAttribute('aria-controls','workspace-stops');toggleInfo.setAttribute('aria-controls','workspace-info');
  actions.append(expand);toolbar.append(actions);
  toggleInfo.classList.add('workspace-edge','workspace-edge-left');toggleStops.classList.add('workspace-edge','workspace-edge-right');
  const form=document.createElement('form');form.className='workspace-search';form.setAttribute('role','search');
  form.innerHTML='<input type="search" aria-label="Buscar lugar en el mapa" placeholder="Buscar lugar en el mapa…" minlength="2" required><button type="submit" class="btn">Buscar</button><div class="workspace-search-results card" aria-live="polite" hidden></div>';
  toolbar.prepend(form);
  const input=form.querySelector('input'),results=form.querySelector('.workspace-search-results');
  let searchMarker=null,returnScroll=0;
  // Refit Leaflet when a drawer or viewport changes the actual map dimensions.
  if(typeof ResizeObserver==='function'){
    const observer=new ResizeObserver(()=>{
      if(!mapCard.isConnected){observer.disconnect();return}
      resizeWorkspaceMap();
    });
    observer.observe(mapCard);
    routeWorkspaceObserver=observer;
  }
  const stage=document.createElement('div');stage.className='workspace-stage';
  grid.before(toolbar,stage);stage.append(grid);
  // Move the existing navigation and controls into the map overlay, not a header row.
  const tabs=shell.querySelector(':scope > .tabs');
  const tabsAnchor=document.createComment('workspace navigation original position');
  if(tabs)tabs.before(tabsAnchor);
  const toolbarAnchor=document.createComment('workspace toolbar original position');
  toolbar.before(toolbarAnchor);
  const floating=document.createElement('div');
  floating.className='workspace-floating';floating.hidden=true;
  mapCard.append(floating);
  function placeFloatingControls(expanded){
    if(expanded){
      if(tabs&&tabs.parentElement!==floating)floating.append(tabs);
      if(toolbar.parentElement!==floating)floating.append(toolbar);
    }else{
      if(tabs&&tabs.parentElement===floating)tabsAnchor.after(tabs);
      if(toolbar.parentElement===floating)toolbarAnchor.after(toolbar);
    }
    floating.hidden=!expanded;
  }
  const drawer=document.createElement('aside');drawer.id='workspace-info';drawer.className='workspace-info card';drawer.setAttribute('aria-label','Viaje, coche y combustible');drawer.hidden=true;
  const drawerHead=document.createElement('div');drawerHead.className='workspace-drawer-head';
  const title=document.createElement('h2');title.textContent='Viaje y coche';
  const close=routeWorkspaceButton('Cerrar','close-info');close.setAttribute('aria-label','Cerrar panel de viaje');
  drawerHead.append(title,close);drawer.append(drawerHead);
  const drawerBody=document.createElement('div');drawerBody.className='workspace-drawer-body';drawer.append(drawerBody);
  const fuel=document.createElement('section');fuel.className='card card-pad workspace-fuel';
  const f=fuelEstimate(state.trip),car=state.trip.car||{};
  fuel.innerHTML='<h3>Combustible estimado</h3><div class="workspace-fuel-total"><strong>'+money(f.cost)+'</strong><span>'+num(f.liters)+' L · '+num(f.km)+' km</span></div><div class="small muted">'+num(f.consumption)+' L/100 km · '+money(Number(car.fuelPrice||0))+'/L</div>'+fuelDetailsHTML(f)+(typeof ttTollMetricHTML==='function'?ttTollMetricHTML(state.trip,'stat-box'):'');
  if(isTripAdmin()){
    const settings=routeWorkspaceButton('Editar consumo y precio','fuel-settings');
    settings.onclick=()=>drawerBody.querySelector('[data-act="settings"]')?.click();fuel.append(settings);
  }
  stage.append(drawer,toggleInfo,toggleStops);
  // One-line day switcher; all existing proposal and stop actions stay bound.
  const dayBar=document.createElement('div');dayBar.className='workspace-daybar';
  const prevDay=routeWorkspaceButton('‹','day-prev'),nextDay=routeWorkspaceButton('›','day-next');
  prevDay.setAttribute('aria-label','Día anterior');nextDay.setAttribute('aria-label','Día siguiente');
  const daySelect=document.createElement('select');daySelect.id='workspace-day';daySelect.setAttribute('aria-label','Filtrar ruta por día');
  dayBar.append(prevDay,daySelect,nextDay);
  const routeList=stops.querySelector('#routeStops');routeList.before(dayBar);
  const empty=document.createElement('p');empty.className='workspace-day-empty small muted';empty.textContent='No hay paradas ni propuestas para este día.';empty.hidden=true;routeList.after(empty);
  let choices=[],filteredMap=null,filteredLines=[],lastFit=null;
  function refreshDays(){
    const suggestions=typeof pendingSuggestions==='function'?pendingSuggestions():[];
    const preview=typeof proposalView==='function'?proposalView():null;
    const available=workspaceDates(state.trip,suggestions,preview);
    if(!available.includes(routeWorkspaceState.day))routeWorkspaceState.day='all';
    if(available.join('|')!==choices.join('|')){
      choices=available;daySelect.replaceChildren();
      for(const day of choices){
        const option=document.createElement('option');option.value=day;
        option.textContent=day==='all'?'Todos los días':day==='none'?'Sin día':(typeof dateFmt==='function'?dateFmt(day):day);
        daySelect.append(option);
      }
    }
    daySelect.value=routeWorkspaceState.day;
    const i=choices.indexOf(routeWorkspaceState.day);
    prevDay.disabled=i<=0;nextDay.disabled=i>=choices.length-1;
  }
  function filterList(){
    const day=routeWorkspaceState.day;
    const cards=Array.from(routeList.querySelectorAll('[data-workspace-day]'));
    for(const card of cards)card.hidden=!workspaceMatches(card.dataset.workspaceDay,day);
    for(const group of routeList.querySelectorAll('[data-planner-day]'))group.hidden=!workspaceMatches(group.dataset.plannerDay,day);
    for(const connector of routeList.querySelectorAll('[data-workspace-connector]')){
      const next=connector.nextElementSibling;
      connector.hidden=day!=='all'&&(connector.dataset.workspaceConnector!==day||!next||next.dataset.workspaceDay!==day);
    }
    for(const section of routeList.querySelectorAll('.unscheduled-proposals'))section.hidden=day!=='all'&&day!=='none';
    for(const placeholder of routeList.querySelectorAll('.empty'))placeholder.hidden=day!=='all';
    empty.hidden=day==='all'||cards.some(card=>!card.hidden)||Array.from(routeList.querySelectorAll('[data-planner-day]')).some(group=>!group.hidden);
  }
  function filterMap(fit=false){
    const map=state.map;
    if(!map||!map._container?.isConnected||!map.hasLayer||!map.removeLayer||!map.addLayer)return;
    const day=routeWorkspaceState.day,all=day==='all',points=[];
    if(filteredMap!==map){filteredMap=map;filteredLines=[];lastFit=null}
    for(const line of filteredLines)if(map.hasLayer(line))map.removeLayer(line);
    filteredLines=[];
    const visible=(layer,show)=>{
      if(!layer)return;
      if(show&&!map.hasLayer(layer))map.addLayer(layer);
      else if(!show&&map.hasLayer(layer))map.removeLayer(layer);
      if(show&&typeof layer.getLatLng==='function')points.push(layer.getLatLng());
    };
    const preview=typeof proposalView==='function'?proposalView():null;
    const shown=stop=>preview?.stops.find(s=>s.id===stop.id)||stop;
    for(const marker of state.markers||[]){
      const stop=state.trip.stops.find(s=>s.id===marker._ttStopId);
      visible(marker,all||!!stop&&workspaceMatches(workspaceStopDay(shown(stop)),day));
    }
    if(typeof suggestionMarkers!=='undefined'&&typeof pendingSuggestions==='function'){
      for(const proposal of pendingSuggestions()){
        const date=proposalHasDay(proposal)?workspaceStopDay(displayedSuggestion(proposal)):null;
        visible(suggestionMarkers.get(proposal.id),workspaceMatches(date,day));
      }
    }
    visible(state.polyline,all);
    for(const layer of map._ttProposalLayers||[]){
      const target=preview?.stops.find(s=>s.id===layer._ttToId);
      const show=all||!!target&&workspaceMatches(workspaceStopDay(target),day);
      visible(layer,show);
      if(show&&!all&&layer.getLatLngs)points.push(...layer.getLatLngs());
    }
    if(typeof tollMapMarkers!=='undefined')for(const marker of tollMapMarkers){const to=state.trip.stops.find(s=>s.id===marker._ttTollToId);visible(marker,all||!!to&&workspaceMatches(workspaceStopDay(shown(to)),day))}
    if(typeof frDrawOfficialMarkers==='function')frDrawOfficialMarkers(map,state.trip);
    // Keep confirmed incoming legs for the selected arrival day. Never invent or request geometry.
    if(!all&&day!=='none'&&typeof savedRouteLeg==='function'&&typeof L!=='undefined'){
      const t=state.trip;
      for(let i=1;i<t.stops.length;i++){
        const to=t.stops[i];if(!workspaceMatches(workspaceStopDay(shown(to)),day))continue;
        const leg=savedRouteLeg(t,t.stops[i-1],to);
        if(!leg?.geometry?.length)continue;
        const geometry=leg.geometry.map(([lng,lat])=>[lat,lng]);
        filteredLines.push(L.polyline(geometry,{weight:6,opacity:.82,lineJoin:'round',lineCap:'round'}).addTo(map));
        points.push(...geometry);
      }
    }
    if((typeof ttLegPanel==='undefined'||!ttLegPanel)&&(fit||lastFit!==day)&&points.length){
      const desktop=window.matchMedia?.('(min-width: 901px)').matches===true;
      const expanded=routeWorkspaceState.expanded;
      const left=expanded&&desktop&&routeWorkspaceState.infoOpen?drawer.offsetWidth+20:35;
      const right=expanded&&desktop&&routeWorkspaceState.stopsOpen?stops.offsetWidth+20:35;
      map.fitBounds(points,{paddingTopLeft:[left,expanded?130:35],paddingBottomRight:[right,45],maxZoom:points.length===1?12:13});
    }
    lastFit=day;
  }
  function refreshFilter(fit=false){refreshDays();filterList();filterMap(fit)}
  routeWorkspaceRefresh=refreshFilter;
  function setDay(day){routeWorkspaceState.day=day;refreshFilter(true)}
  daySelect.onchange=()=>setDay(daySelect.value);
  prevDay.onclick=()=>{const i=choices.indexOf(routeWorkspaceState.day);if(i>0)setDay(choices[i-1])};
  nextDay.onclick=()=>{const i=choices.indexOf(routeWorkspaceState.day);if(i<choices.length-1)setDay(choices[i+1])};
  refreshDays();filterList();
  function moveInfo(){
    for(const node of originalInfo){
      if(anchors.has(node))continue;
      const anchor=document.createComment('workspace original position');
      node.before(anchor);anchors.set(node,anchor);drawerBody.append(node);
      if(node.classList.contains('car-toolbar'))drawerBody.append(fuel);
    }
    if(!fuel.isConnected)drawerBody.append(fuel);
  }
  function restoreInfo(){
    for(const [node,anchor] of anchors)anchor.replaceWith(node);
    anchors.clear();
  }
  function hideResults(){
    cancelWorkspaceSearch();results.hidden=true;results.replaceChildren();
  }
  function applyLayout(){
    const {expanded,stopsOpen,infoOpen}=routeWorkspaceState;
    if(expanded)moveInfo();else restoreInfo();
    placeFloatingControls(expanded);
    shell.classList.toggle('map-expanded',expanded);
    shell.classList.toggle('workspace-info-visible',expanded&&infoOpen);
    shell.classList.toggle('workspace-route-visible',expanded&&stopsOpen);
    grid.classList.toggle('workspace-stops-closed',!stopsOpen);
    stage.classList.toggle('workspace-info-open',expanded&&infoOpen);
    stops.hidden=!stopsOpen;drawer.hidden=!expanded||!infoOpen;
    form.hidden=!expanded;toggleInfo.hidden=!expanded;
    expand.textContent=expanded?'Minimizar mapa':'Ampliar mapa';
    expand.setAttribute('aria-pressed',String(expanded));
    toggleStops.textContent=stopsOpen?'›':'‹';
    toggleInfo.textContent=expanded&&infoOpen?'‹':'›';
    const routeLabel=stopsOpen?'Ocultar ruta':'Mostrar ruta',infoLabel=infoOpen?'Ocultar viaje y coche':'Mostrar viaje y coche';
    toggleStops.setAttribute('aria-label',routeLabel);toggleStops.title=routeLabel;
    toggleInfo.setAttribute('aria-label',infoLabel);toggleInfo.title=infoLabel;
    toggleStops.setAttribute('aria-expanded',String(stopsOpen));
    toggleInfo.setAttribute('aria-expanded',String(expanded&&infoOpen));
    resizeWorkspaceMap();
  }
  expand.onclick=()=>{
    if(!routeWorkspaceState.expanded){
      returnScroll=window.scrollY||0;routeWorkspaceState.expanded=true;routeWorkspaceState.infoOpen=false;
    }else{
      routeWorkspaceState.expanded=false;routeWorkspaceState.infoOpen=false;hideResults();
      if(searchMarker&&state.map)state.map.removeLayer(searchMarker);searchMarker=null;
    }
    applyLayout();
    if(!routeWorkspaceState.expanded)window.scrollTo?.(0,returnScroll);
  };
  toggleStops.onclick=()=>{routeWorkspaceState.stopsOpen=!routeWorkspaceState.stopsOpen;applyLayout()};
  toggleInfo.onclick=()=>{
    routeWorkspaceState.infoOpen=!routeWorkspaceState.infoOpen;applyLayout();
    if(routeWorkspaceState.infoOpen)close.focus();
  };
  close.onclick=()=>{routeWorkspaceState.infoOpen=false;applyLayout();toggleInfo.focus()};
  shell.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!routeWorkspaceState.expanded||document.querySelector('dialog[open]'))return;
    if(!results.hidden){hideResults();input.focus()}
    else if(routeWorkspaceState.infoOpen)close.click();
    else expand.click();
    event.preventDefault();
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    const query=input.value.trim();if(query.length<2)return;
    cancelWorkspaceSearch();
    const controller=new AbortController();routeWorkspaceSearch=controller;
    results.hidden=false;results.textContent='Buscando lugares…';
    try{
      const data=await travelAPI('search',{query},controller.signal);
      if(controller.signal.aborted||routeWorkspaceSearch!==controller||!results.isConnected)return;
      const places=(Array.isArray(data)?data:[]).filter(p=>p.lat!=null&&p.lon!=null&&Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lon))&&Math.abs(Number(p.lat))<=90&&Math.abs(Number(p.lon))<=180);
      results.replaceChildren();
      if(!places.length){results.textContent='Sin resultados.';return}
      for(const place of places){
        const button=routeWorkspaceButton(place.display_name||place.name||'Lugar','search-result');
        button.onclick=()=>{
          if(!state.map||!state.map._container?.isConnected||typeof L==='undefined'){results.textContent='El mapa aún no está disponible.';return}
          const point=[Number(place.lat),Number(place.lon)];
          if(searchMarker)state.map.removeLayer(searchMarker);
          const content=workspacePointContent(state.map,{lat:point[0],lng:point[1]},place);
          searchMarker=L.marker(point).addTo(state.map).bindPopup(content||esc(place.display_name||place.name||'Lugar'));
          state.map.setView(point,Math.max(13,state.map.getZoom?.()||13));searchMarker.openPopup();
          hideResults();input.focus();
        };
        results.append(button);
      }
      const attribution=document.createElement('div');attribution.className='workspace-search-attribution';attribution.innerHTML=geocodingAttribution();results.append(attribution);
    }catch(error){
      if(!controller.signal.aborted&&routeWorkspaceSearch===controller&&results.isConnected)results.textContent=error.message||'No se pudo buscar el lugar.';
    }finally{if(routeWorkspaceSearch===controller)routeWorkspaceSearch=null}
  };
  input.addEventListener('input',hideResults);
  applyLayout();
}
const renderWithoutWorkspace=render;
render=function(){
  if(typeof ttCloseLegPanel==='function')ttCloseLegPanel(false);
  routeWorkspaceObserver?.disconnect();routeWorkspaceObserver=null;routeWorkspaceRefresh=null;
  cancelWorkspaceSearch();
  if(!state.trip||state.tab!=='ruta')Object.assign(routeWorkspaceState,{expanded:null,stopsOpen:true,infoOpen:false,day:'all',tripKey:null});
  const scrollBefore=document.getElementById('workspace-stops')?.scrollTop||0;
  const result=renderWithoutWorkspace();
  if(state.trip&&state.tab==='ruta'){setupRouteWorkspace();const pane=document.getElementById('workspace-stops');if(pane)pane.scrollTop=scrollBefore}
  return result;
};

