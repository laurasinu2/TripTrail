// Route workspace: preserve existing controls and map instances when changing layout.
const routeWorkspaceState={expanded:false,stopsOpen:true,infoOpen:false};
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
function setupRouteWorkspace(){
  const shell=document.querySelector('#app > .app-shell'),panel=document.getElementById('panel');
  const mapCard=panel?.querySelector('.map-card'),grid=mapCard?.parentElement;
  const stops=grid?.querySelector('#routeStops')?.closest('section');
  if(!shell||!grid||!stops)return;
  shell.classList.add('route-workspace-shell');panel.classList.add('route-workspace-panel');
  grid.classList.add('route-workspace-grid');stops.classList.add('route-workspace-stops');stops.id='workspace-stops';
  const originalInfo=[shell.querySelector(':scope > .topbar'),shell.querySelector(':scope > .car-toolbar'),shell.querySelector(':scope > .hero'),...Array.from(panel.children).filter(el=>el!==grid)].filter(Boolean);
  const anchors=new Map();
  const toolbar=document.createElement('div');toolbar.className='workspace-toolbar';
  const actions=document.createElement('div');actions.className='workspace-actions';
  const expand=routeWorkspaceButton('Ampliar mapa','expand'),toggleStops=routeWorkspaceButton('Ocultar ruta','stops'),toggleInfo=routeWorkspaceButton('Viaje y coche','info');
  expand.setAttribute('aria-pressed','false');toggleStops.setAttribute('aria-controls','workspace-stops');toggleInfo.setAttribute('aria-controls','workspace-info');
  actions.append(toggleInfo,toggleStops,expand);toolbar.append(actions);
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
  fuel.innerHTML='<h3>Combustible estimado</h3><div class="workspace-fuel-total"><strong>'+money(f.cost)+'</strong><span>'+num(f.liters)+' L · '+num(f.km)+' km</span></div><div class="small muted">'+num(Number(car.consumption||0))+' L/100 km · '+money(Number(car.fuelPrice||0))+'/L</div>';
  if(isTripAdmin()){
    const settings=routeWorkspaceButton('Editar consumo y precio','fuel-settings');
    settings.onclick=()=>drawerBody.querySelector('[data-act="settings"]')?.click();fuel.append(settings);
  }
  stage.append(drawer);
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
    grid.classList.toggle('workspace-stops-closed',!stopsOpen);
    stage.classList.toggle('workspace-info-open',expanded&&infoOpen);
    stops.hidden=!stopsOpen;drawer.hidden=!expanded||!infoOpen;
    form.hidden=!expanded;toggleInfo.hidden=!expanded;
    expand.textContent=expanded?'Minimizar mapa':'Ampliar mapa';
    expand.setAttribute('aria-pressed',String(expanded));
    toggleStops.textContent=stopsOpen?'Ocultar ruta':'Mostrar ruta';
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
          searchMarker=L.marker(point).addTo(state.map).bindPopup(esc(place.display_name||place.name||'Lugar'));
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
  routeWorkspaceObserver?.disconnect();routeWorkspaceObserver=null;
  cancelWorkspaceSearch();
  if(!state.trip||state.tab!=='ruta')Object.assign(routeWorkspaceState,{expanded:false,stopsOpen:true,infoOpen:false});
  const result=renderWithoutWorkspace();
  if(state.trip&&state.tab==='ruta')setupRouteWorkspace();
  return result;
};
