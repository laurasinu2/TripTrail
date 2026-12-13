// France: only real government station positions, equivalent to Gares-peage_RRNc_2025.shp.
// The CSV's 1266 Lambert-93 coordinate pairs match all 1266 SHP geometries to 1 cm.
const frOfficialState={map:null,groups:[],markers:new Map(),handler:null,tripId:null,override:null,load:null,revision:0,stationSource:null};
const FR_STATION_ATTRIBUTION='Ministère de la Transition écologique · Gares de péage RRNc 2025 · ODC-BY';
function frAliasKey(name){return frStationAlias(name).replace(/\bST\b/g,'SAINT').replace(/\bSTE\b/g,'SAINTE').replace(/\bBAR\b/g,'BARRIERE').replace(/\bECH\b/g,'ECHANGEUR')}
function frGroupStations(stations){
 const groups=[];
 for(const s of stations){
  if(!tollValidCoord(s.coord))continue;
  const name=frStationAlias(s.display||s.name),key=frAliasKey(name);
  // Keep different interchanges apart even when their labels happen to match.
  let group=groups.find(g=>(g.key===key&&g.members.some(m=>tollDistanceM(m.coord,s.coord)<=180))||g.members.some(m=>tollDistanceM(m.coord,s.coord)<=24));
  if(!group){group={id:'fr-'+groups.length,key,name,display:s.display||s.name,coord:s.coord,members:[],names:new Set()};groups.push(group)}
  group.members.push(s);group.names.add(name);
 }
 return groups;
}
function frMergePaid(leg,at){
 const merged=[];
 for(const s of (leg.tollSections||[]).filter(s=>Number.isInteger(s.start)&&Number.isInteger(s.end)&&s.end>s.start).sort((a,b)=>a.start-b.start)){
  const a=at(s.start),b=at(s.end);if(!Number.isFinite(a)||!Number.isFinite(b))continue;
  const last=merged.at(-1);if(last&&a<=last.end+.06)last.end=Math.max(last.end,b);else merged.push({start:a,end:b});
 }
 return merged;
}
function frNearPaid(km,paid){return paid.some(s=>km>=s.start-2&&km<=s.end+2)}
function frLegSpatialIndex(geometry){
 const size=.02,bins=new Map();
 for(let i=1;i<geometry.length;i++){
  const a=geometry[i-1],b=geometry[i];if(!tollValidCoord(a)||!tollValidCoord(b))continue;
  const x0=Math.floor((Math.min(a[0],b[0])-.0012)/size),x1=Math.floor((Math.max(a[0],b[0])+.0012)/size),y0=Math.floor((Math.min(a[1],b[1])-.001)/size),y1=Math.floor((Math.max(a[1],b[1])+.001)/size);
  // ORS geometry is normally dense; pathological long edges must not allocate an unbounded grid.
  if((x1-x0+1)*(y1-y0+1)>1000)continue;
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const key=x+':'+y;let a=bins.get(key);if(!a){a=[];bins.set(key,a)}a.push(i)}
 }
 return coord=>{
  if(!tollValidCoord(coord))return null;
  const candidates=bins.get(Math.floor(coord[0]/size)+':'+Math.floor(coord[1]/size))||[],xscale=111195*Math.cos(coord[1]*Math.PI/180),yscale=111195;
  let best=null;
  for(const i of candidates){
   const a=geometry[i-1],b=geometry[i],x=(a[0]-coord[0])*xscale,y=(a[1]-coord[1])*yscale,dx=(b[0]-a[0])*xscale,dy=(b[1]-a[1])*yscale;
   const f=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1))),distance=Math.hypot(x+dx*f,y+dy*f);
   if(distance<=70&&(!best||distance<best.distance))best={position:i-1+f,distance};
  }
  return best;
 };
}
function frLegCountry(leg,pos){
 if(!Number.isFinite(pos))return null;
 const matches=(leg.countryRanges||[]).filter(r=>pos>=r[0]&&pos<=r[1]);
 if(matches.some(r=>r[2]===70))return 70;
 return matches.length?matches[0][2]:null;
}
function frDateForLeg(t,leg,i){
 let ids;try{ids=JSON.parse(leg.legKey)}catch{}
 const from=t.stops?.find(s=>s.id===ids?.[0])||t.stops?.[i],to=t.stops?.find(s=>s.id===ids?.[1])||t.stops?.[i+1];
 return {date:to?.date||from?.date||t.startDate||'',toId:to?.id||ids?.[1]||null};
}
function frOfficialHits(t,legs,groups){
 if(routeProfile(t)!=='driving-car')return {hits:[],paid:[],length:0};
 let offset=0;const hits=[],paid=[];
 for(const [i,leg] of legs.entries()){
  if(!leg.geometry?.length)continue;
  const at=frRouteKm(leg.geometry),length=at(leg.geometry.length-1);
  if(!Number.isFinite(length))continue;
  const localPaid=frMergePaid(leg,at),date=frDateForLeg(t,leg,i);
  for(const p of localPaid)paid.push({start:p.start+offset,end:p.end+offset});
  if(leg.confirmedTollFree||leg.countryRanges?.length&&!leg.countryRanges.some(c=>c[2]===70)){offset+=length;continue}
  const nearest=frLegSpatialIndex(leg.geometry);
  for(const g of groups){
   let best=null;
   for(const s of g.members){
    const near=nearest(s.coord);if(!near)continue;
    const km=at(near.position),country=frLegCountry(leg,near.position);
    if(country!==null&&country!==70)continue;
    // Near a paid corridor, tolerate the offset of a plaza from the ORS transition.
    // In incomplete legacy caches only a very close station is highlighted, as provisional.
    if(localPaid.length?!frNearPaid(km,localPaid):leg.tollCoverage||near.distance>25)continue;
    if(!best||near.distance<best.distance)best={...near,coord:s.coord,station:s,km:offset+km,localKm:km,group:g,groupId:g.id,legKey:leg.legKey,toId:date.toId,date:date.date};
   }
   if(best)hits.push(best);
  }
  offset+=length;
 }
 hits.sort((a,b)=>a.km-b.km);
 // The same toll plaza can fall on both sides of a stop or on several lanes.
 const unique=[];
 for(const hit of hits){const prior=unique.find(h=>h.groupId===hit.groupId&&Math.abs(h.km-hit.km)<.3);if(prior){if(hit.distance<prior.distance)Object.assign(prior,hit)}else unique.push(hit)}
 unique.sort((a,b)=>a.km-b.km);
 return {hits:unique,paid,length:offset};
}
function frOfficialLookup(tables,a,b,vehicleClass,date,km,entryDate=date){
 const matched=[];
 for(const table of tables){
  const names=g=>{
   const keys=new Set([...g.names].map(frAliasKey));
   return [...table.names.keys()].filter(n=>keys.has(frAliasKey(n)));
  };
  const entry=names(a),exit=names(b);
  if(entry.length!==1||exit.length!==1)continue;
  if(!frRecognizedExit(table,exit[0],[...b.names].map(name=>({name})).concat([{name:exit[0]}])))continue;
  const source=table.source,valid=[date,entryDate].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&d>=source.validFrom&&d<=source.validUntil);
  const tariff=frCatalogLookup([table],entry[0],exit[0],vehicleClass,valid?date:source.validFrom,km);
  if(tariff)matched.push({...tariff,referenceOnly:!valid});
 }
 const pdf=typeof frPDFLookup==='function'?frPDFLookup(a,b,vehicleClass,date,km,entryDate):null;
 if(pdf&&matched.length===1&&Math.abs(pdf.price-matched[0].price)>.005)return null;
 return matched.length===1?matched[0]:matched.length===0?pdf:null;
}
function frPaidFraction(paid,a,b){
 if(b<=a)return 0;
 let n=0,last=a;
 for(const p of paid){const start=Math.max(a,last,p.start),end=Math.min(b,p.end);if(end>start){n+=end-start;last=end}}
 return n/(b-a);
}
function frOfficialRoute(t,legs,groups,tables,vehicleClass){
 const {hits,paid}=frOfficialHits(t,legs,groups),candidates=[];
 // A physical pair is a route estimate, not proof of the payment system.
 // Try consecutive station passages across the whole trip (even across intermediate stops).
 for(let i=1;i<hits.length;i++){
  const a=hits[i-1],b=hits[i],km=b.km-a.km;
  if(a.groupId===b.groupId||km<.15)continue;
  if(paid.length&&frPaidFraction(paid,a.km,b.km)<.5)continue;
  if(!paid.length&&(a.distance>25||b.distance>25))continue;
  const tariff=frOfficialLookup(tables,a.group,b.group,vehicleClass,b.date,km,a.date);
  if(!tariff)continue;
  candidates.push({...tariff,entryId:a.groupId,exitId:b.groupId,entryCoord:a.coord,exitCoord:b.coord,fromName:a.group.display,toName:b.group.display,entryLegKey:a.legKey,legKey:b.legKey,entryKm:a.km,exitKm:b.km,date:b.date,currency:'EUR',candidate:true});
 }
 // Do not add two overlapping possible charges that share the same passage.
 for(const p of candidates)p.ambiguous=candidates.some(q=>q!==p&&(Math.abs(p.entryKm-q.exitKm)<.01||Math.abs(p.exitKm-q.entryKm)<.01));
 const priced=candidates.filter(m=>!m.ambiguous&&!m.referenceOnly),refs=candidates.filter(m=>!m.ambiguous&&m.referenceOnly),sum=items=>items.reduce((n,m)=>n+Math.round(m.price*100),0)/100;
 const total=priced.length?sum(priced):null,referenceTotal=refs.length?sum(refs):null;
 const budget=typeof frBudgetForRoute==='function'&&routeProfile(t)==='driving-car'?frBudgetForRoute(legs,candidates,vehicleClass,hits):null;
 return {hits,candidates,total,referenceTotal,budget,vehicleClass,matches:[],loaded:tables.map(t=>t.source.id),errors:[...frCatalog.errors],stationCount:frCatalog.stations.length};
}
function frOfficialGroups(){
 if(frOfficialState.stationSource!==frCatalog.stations){frOfficialState.stationSource=frCatalog.stations;frOfficialState.groups=frGroupStations(frCatalog.stations)}
 return frOfficialState.groups;
}
function frCurrentOfficial(t=state.trip){
 const q=frCurrent(t);return q?.official?q:null;
}
function frCalculateOfficial(t,override=null,vehicleClass=frVehicleClass(t)){
 const valid=t.routeCache?.signature===routeSignature(t),cache=override||(valid?t.routeCache:null),legs=cache?(cache.legs||[cache]):[];
 const groups=frOfficialGroups(),tables=[...frCatalog.tables.values()];
 const q={...frOfficialRoute(t,legs,groups,tables,vehicleClass),official:true,cache,vehicleClass};
 if(!override&&valid)frRouteQuotes.set(frQuoteKey(t),q);
 return q;
}
function frIsFrenchTollPoint(point,legs){
 // Do not replace outside-France route markers. At a border prefer the specific mapped country.
 if(point.record?.country_code==='FR')return true;
 const leg=legs.find(l=>l.legKey===point.legKey);
 const pos=point.record?._start??point.position,country=leg?frLegCountry(leg,pos):null;
 if(country!==null)return country===70;
 if(!tollValidCoord(point.coord))return false;
 // Old routes may lack country ranges. Only suppress near a known French station.
 return frCatalog.stations.some(s=>tollDistanceM(s.coord,point.coord)<=1500);
}
function frHideVectorTolls(map){
 if(!map?.getBounds)return false;
 const b=map.getBounds();
 // VectorGrid style functions cannot see geographic point coordinates. Suppress the
 // background OSM toll layer in a France-overlapping view, retaining non-French route markers.
 return b.getEast()>=-5.3&&b.getWest()<=8.4&&b.getNorth()>=41.3&&b.getSouth()<=51.2;
}
function frTollRouteSummary(q){
 if(!q)return '<p class="small muted">Cargando estaciones y tarifas locales…</p>';
 const rows=q.candidates||[],total=q.total,b=q.budget;
 const budgetHTML=b?.available?'<div class="notice"><strong>Presupuesto orientativo Francia: '+esc(priceText(b.min,'EUR'))+' – '+esc(priceText(b.max,'EUR'))+'</strong><p class="small">'+esc(b.paidKm.toFixed(1))+' km de pago identificados · '+esc(b.remainingKm.toFixed(1))+' km sin tarifa asociada, estimados a '+esc(priceText(b.rate[0],'EUR'))+'–'+esc(priceText(b.rate[1],'EUR'))+'/km. '+(b.reference?'Incluye tarifas de referencia 2026. ':'')+(b.unknown?'Faltan datos de país en algún tramo. ':'')+'Orientación basada en APRR/AREA; no es una cotización ni un máximo garantizado. No incluye viñetas ni cargos fuera de Francia.</p></div>':b?.unknown?'<p class="small muted">Faltan rangos de país para estimar kilómetros franceses: recalcula Carreteras.</p>':'';
 return budgetHTML+'<p><strong>'+(total!==null?esc(priceText(total,'EUR'))+' · subtotal estimado':rows.length?'Tarifas de referencia o alternativas disponibles':'Sin parejas de tarifa identificadas en los catálogos')+'</strong></p>'+(q.referenceTotal!==null?'<p class="small muted">Referencia de febrero 2026 (fuera de vigencia): '+esc(priceText(q.referenceTotal,'EUR'))+'</p>':'')+'<p class="small muted">'+q.hits.length+' estaciones próximas al recorrido · '+q.stationCount+' puntos del fichero oficial. No es el total de Francia.</p>'+rows.map(m=>'<div class="fr-tariff-row">'+esc(m.fromName+' → '+m.toName)+' <strong>'+esc(priceText(m.price,'EUR'))+'</strong><small>'+esc(m.source.id+(m.page?' · PDF pág. '+m.page:'')+' · clase '+m.vehicleClass+(m.ambiguous?' · posible cobro alternativo, no sumado':m.referenceOnly?' · referencia febrero 2026, no vigente':' · estimación por recorrido'))+'</small></div>').join('')+(q.errors.length?'<p class="small muted">'+esc(q.errors.join(' · '))+'</p>':'');
}
// A station popup is scoped to the selected physical station, never the trip subtotal.
function frOfficialPopup(group,groups,q,t,active){
 const root=document.createElement('div');root.className='toll-popup toll-map-popup fr-official-popup';
 const add=(parent,tag,txt,cls)=>{const e=document.createElement(tag);e.textContent=txt;if(cls)e.className=cls;parent.append(e);return e};
 const choices=[group,...groups.filter(g=>g.id!==group.id)];
 const title=add(root,'strong',group.display||group.name);
 if(choices.length>1){
  const label=add(root,'label','Estaciones agrupadas en este punto','small muted');
  const select=document.createElement('select');select.setAttribute('aria-label','Seleccionar estación');
  for(const g of choices){const option=document.createElement('option');option.value=g.id;option.textContent=g.display||g.name;select.append(option)}
  select.value=group.id;label.append(select);
  select.addEventListener('change',()=>show(choices.find(g=>g.id===select.value)||group));
 }
 const body=document.createElement('div');root.append(body);
 function show(selected){
  title.textContent=selected.display||selected.name;body.replaceChildren();
  const onRoute=q?!!q.hits?.some(h=>h.groupId===selected.id):active&&selected.id===group.id;
  add(body,'div',onRoute?'Estación oficial próxima a tu recorrido':'Estación oficial de peaje','small muted');
  const own=(q?.candidates||[]).filter(p=>p.entryId===selected.id||p.exitId===selected.id);
  for(const m of own){
   const entry=m.entryId===selected.id,exit=m.exitId===selected.id;
   add(body,'p',priceText(m.price,'EUR'),'fr-route-price');
   add(body,'div',m.fromName+' → '+m.toName,'small');
   add(body,'small',m.source.id+(m.page?' · PDF pág. '+m.page:'')+' · clase '+m.vehicleClass+(entry&&!exit?' · Entrada (tarifa del recorrido)':exit&&!entry?' · Salida (tarifa del recorrido)':' · Tarifa del recorrido'),'muted');
   add(body,'small',(m.referenceOnly?'Referencia 2026, fuera de periodo. ':'')+(m.ambiguous?'Posible pareja alternativa; no sumada.':'Un único cobro por recorrido; no sumar entrada y salida.'),'muted');
  }
  const fixed=typeof frPDFStationReference==='function'?frPDFStationReference(selected,q?.vehicleClass||1):null;
  if(fixed&&!own.length){add(body,'p',priceText(fixed.price,'EUR'),'fr-route-price');add(body,'small',fixed.source.id+' · PDF pág. '+fixed.page+' · '+fixed.note+' (referencia; no sumada automáticamente).','muted')}
  if(!own.length&&!fixed&&onRoute){const estimates=(q?.budget?.estimates||[]).filter(e=>e.stationIds.includes(selected.id));for(const e of estimates){add(body,'p',priceText(e.min,'EUR')+' – '+priceText(e.max,'EUR'),'fr-route-price');add(body,'small','Estimación de '+e.km.toFixed(1)+' km de vía de pago sin tarifa de pareja. No es el precio de esta cabina; no sumar este importe de nuevo.','muted')}}
  if(!own.length&&!fixed&&!(onRoute&&q?.budget?.estimates?.some(e=>e.stationIds.includes(selected.id))))add(body,'p',!q?(t.routeCache?.signature===routeSignature(t)?'Cargando tarifas de esta estación…':'Calcula Carreteras para asociar tarifas.'):onRoute?'Sin tarifa asociada a esta estación en los catálogos disponibles.':'Esta estación no tiene una tarifa asociada a tu recorrido.','small muted');
  add(body,'small',FR_STATION_ATTRIBUTION,'muted');
 }
 show(group);
 return root;
}
function frVisibleHit(hit,t){
 const day=typeof routeWorkspaceState!=='undefined'?routeWorkspaceState.day:'all';
 if(!day||day==='all')return true;
 if(day==='none')return !hit.date;
 return hit.date===day;
}
function frStationLayerItems(map,groups,q,t,showBackground){
 const byId=new Map(),active=[];
 for(const hit of q?.hits||[]){if(!frVisibleHit(hit,t))continue;if(!byId.has(hit.groupId)){byId.set(hit.groupId,hit);active.push(hit)}}
 const bounds=map.getBounds().pad(.1),zoom=map.getZoom(),points=[];
 for(const g of groups){
  const hit=byId.get(g.id),coord=hit?.coord||g.coord;
  if(!bounds.contains([coord[1],coord[0]]))continue;
  if(!hit&&(!showBackground||zoom<8))continue;
  points.push({group:g,coord,active:!!hit});
 }
 points.sort((a,b)=>Number(b.active)-Number(a.active));
 // Declutter at screen scale: clusters consist only of real nearby markers, never invented coordinates.
 const clusters=[],cells=new Map(),cell=34;
 for(const p of points){
  const pixel=map.latLngToContainerPoint([p.coord[1],p.coord[0]]),x=Math.floor(pixel.x/cell),y=Math.floor(pixel.y/cell);let cluster=null;
  for(let dx=-1;dx<=1&&!cluster;dx++)for(let dy=-1;dy<=1&&!cluster;dy++)for(const g of cells.get((x+dx)+':'+(y+dy))||[]){
   const distance=Math.hypot(pixel.x-g.pixel.x,pixel.y-g.pixel.y),limit=p.active||g.active?29:19;
   if(distance<limit){cluster=g;break}
  }
  if(cluster){cluster.groups.push(p.group);cluster.active||=p.active;continue}
  const g={id:p.group.id,group:p.group,groups:[p.group],coord:p.coord,pixel,active:p.active};
  clusters.push(g);const key=x+':'+y;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(g);
 }
 return clusters;
}
function frDrawOfficialMarkers(map=frOfficialState.map,t=state.trip){
 if(!map||map!==frOfficialState.map||!map._container?.isConnected||state.trip?.id!==frOfficialState.tripId)return;
 const q=frOfficialState.override?frOfficialState.previewQuote:frCurrentOfficial(t);
 const showBackground=typeof poiState==='undefined'||poiState.selected.has('tolls');
 const items=frStationLayerItems(map,frOfficialGroups(),q,t,showBackground),keep=new Set();
 for(const item of items){
  keep.add(item.id);const size=item.active?29:15,signature=size+'|'+item.groups.length;
  let entry=frOfficialState.markers.get(item.id);
  if(!entry){
   const marker=L.marker([item.coord[1],item.coord[0]],{icon:L.divIcon({className:'toll-map-marker fr-official-marker',html:tollSymbolSVG(size),iconSize:[size,size],iconAnchor:[size/2,size/2]}),zIndexOffset:item.active?1700:200,title:item.group.display,keyboard:true,bubblingMouseEvents:false});
   entry={marker,signature,item,q};frOfficialState.markers.set(item.id,entry);
   marker.bindPopup(()=>frOfficialPopup(entry.item.group,entry.item.groups,entry.q,t,entry.item.active),{maxWidth:330});
   marker.addTo(map);
  }else{
   const changedQuote=entry.q!==q;
   entry.item=item;entry.q=q;
   if(changedQuote&&entry.marker.isPopupOpen())entry.marker.setPopupContent(frOfficialPopup(item.group,item.groups,q,t,item.active));
   entry.marker.setLatLng([item.coord[1],item.coord[0]]);
   if(entry.signature!==signature){entry.marker.setIcon(L.divIcon({className:'toll-map-marker fr-official-marker',html:tollSymbolSVG(size),iconSize:[size,size],iconAnchor:[size/2,size/2]}));entry.marker.setZIndexOffset(item.active?1700:200);entry.signature=signature}
  }
 }
 for(const [id,entry] of frOfficialState.markers)if(!keep.has(id)&&!entry.marker.isPopupOpen()){if(map.hasLayer(entry.marker))map.removeLayer(entry.marker);frOfficialState.markers.delete(id)}
}
function frDetachOfficialMap(){
 const map=frOfficialState.map;
 if(map){if(frOfficialState.handler)map.off('moveend zoomend',frOfficialState.handler);for(const {marker} of frOfficialState.markers.values())if(map.hasLayer(marker))map.removeLayer(marker);if(map.attributionControl)map.attributionControl.removeAttribution(FR_STATION_ATTRIBUTION)}
 frOfficialState.map=null;frOfficialState.markers.clear();frOfficialState.handler=null;frOfficialState.override=null;frOfficialState.previewQuote=null;frOfficialState.revision++;
}
function frUpdateLiveSummary(t){
 const q=frCurrentOfficial(t);
 for(const section of document.querySelectorAll('[data-fr-live-summary]'))section.innerHTML=q?frTollRouteSummary(q):'<p class="small muted">Estaciones oficiales cargadas: '+frCatalog.stations.length+'. Calcula Carreteras para asociar tarifas.</p>';
}
function frSyncOfficialMap(map,t,override=null){
 if(!map||!t)return;
 if(frOfficialState.map!==map||frOfficialState.tripId!==t.id){frDetachOfficialMap();frOfficialState.map=map;frOfficialState.tripId=t.id;frOfficialState.handler=()=>frDrawOfficialMarkers(map,state.trip);map.on('moveend zoomend',frOfficialState.handler);map.attributionControl?.addAttribution(FR_STATION_ATTRIBUTION)}
 frOfficialState.override=override;
 const rev=++frOfficialState.revision;
 const ready=()=>{if(frOfficialState.revision!==rev||state.map!==map||state.trip?.id!==t.id||!map._container?.isConnected)return;
  const q=frCalculateOfficial(state.trip,override,frVehicleClass(state.trip));frOfficialState.previewQuote=override?q:null;
  frDrawOfficialMarkers(map,state.trip);if(!override)frUpdateLiveSummary(state.trip);
  // A legacy route without country metadata can be filtered after the station file arrives.
  if(typeof frPruneGenericMarkers==='function')frPruneGenericMarkers(map,override||(t.routeCache?.signature===routeSignature(t)?t.routeCache:null));
 };
 if(frCatalog.loaded){ready();return}
 frLoadCatalog().then(ready).catch(e=>{if(frOfficialState.revision===rev)console.warn('French station catalogue:',e)});
}

if(typeof document!=='undefined')document.addEventListener('change',event=>{
 const select=event.target;
 if(!select?.matches?.('[data-fr-class]')||!state.trip)return;
 const t=state.trip,vehicleClass=Number(select.value);
 if(!Number.isInteger(vehicleClass)||vehicleClass<1||vehicleClass>5)return;
 frSelectedClasses.set(t.id,vehicleClass);
 if(frOfficialState.map===state.map)frSyncOfficialMap(state.map,t,frOfficialState.override);
 else if(frCatalog.loaded){frCalculateOfficial(t,null,vehicleClass);frUpdateLiveSummary(t)}
});
