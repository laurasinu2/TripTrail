// A directed A -> B choice is independent of stop UUIDs and the other stops in a car.
function ttPairKey(from,to,profile='driving-car'){
 if(!from||!to||[from.lat,from.lng,to.lat,to.lng].some(v=>v==null||v===''||!Number.isFinite(Number(v))))return null;
 return JSON.stringify([profile,...[from.lat,from.lng,to.lat,to.lng].map(v=>Math.round(Number(v)*1e6)/1e6)]);
}
function ttAdjacentPair(t,key){
 for(let i=1;i<(t?.stops||[]).length;i++)if(ttPairKey(t.stops[i-1],t.stops[i],routeProfile(t))===key)return {from:t.stops[i-1],to:t.stops[i],i};
 return null;
}
function ttCommonCars(t,key){
 if(!t||!key)return [];
 const group=typeof groupCars==='function'?groupCars(t.id):[],root=typeof tripGroup==='function'?tripGroup(t.id):t.id;
 const ids=[...new Set([t.id,...group.map(c=>c.trip_id)])].sort((a,b)=>Number(b===root)-Number(a===root)||String(a).localeCompare(String(b)));
 return ids.map(id=>id===t.id?t:state.trips.find(s=>s.id===id)).filter(s=>s&&(typeof routePlanCompatible!=='function'||routePlanCompatible(t,s))&&ttAdjacentPair(s,key));
}
function ttValidLeg(l){return !!l&&Array.isArray(l.geometry)&&l.geometry.length>=2&&l.geometry.every(tollValidCoord)&&Number.isFinite(l.distanceKm)&&l.distanceKm>=0&&Number.isFinite(l.durationSec)&&l.durationSec>=0}
function ttChoice(t,from,to){
 const key=ttPairKey(from,to,routeProfile(t));if(!key)return null;
 const choices=ttCommonCars(t,key).map(c=>c.routeChoices?.[key]).filter(c=>c&&typeof c.id==='string'&&ttValidLeg(c.route)&&typeof c.allowed==='boolean');
 choices.sort((a,b)=>(Number(b.selectedAt)||0)-(Number(a.selectedAt)||0)||b.id.localeCompare(a.id));
 return choices[0]||null;
}
function ttEffectivePolicy(t,from,to){
 const choice=ttChoice(t,from,to);if(choice)return {allowed:choice.allowed,motorways:choice.motorways===true,choice};
 const key=ttPairKey(from,to,routeProfile(t)),cars=ttCommonCars(t,key),canonical=cars[0]||t,pair=ttAdjacentPair(canonical,key)||{from,to};
 // The first car's default policy is used on shared legs. Explicit choices override it.
 return {allowed:baseTollAllowed(canonical,pair.from,pair.to),motorways:canonical.tollOptions?.avoidMotorways===true,choice:null};
}
function ttRequestKey(t,from,to){
 const p=ttEffectivePolicy(t,from,to),values=[from.lat,from.lng,to.lat,to.lng,routeProfile(t),p.allowed,p.motorways];
 if(p.choice)values.push(p.choice.id);
 return JSON.stringify(values);
}
function ttSameGeometry(a,b){
 return !!a&&!!b&&a.length===b.length&&a.every((p,i)=>p[0]===b[i]?.[0]&&p[1]===b[i]?.[1]);
}
function ttRequestMatches(l,t,from,to){
 try{
  const a=JSON.parse(l.requestKey),b=JSON.parse(ttRequestKey(t,from,to));
  return a.length===b.length&&a.slice(0,4).every((v,i)=>Math.round(Number(v)*1e6)===Math.round(Number(b[i])*1e6))&&a.slice(4).every((v,i)=>v===b[i+4]);
 }catch{return false}
}
function ttCopyLeg(l,t,from,to,foreign=false){
 const result={...structuredClone(l),legKey:tollLegKey(from,to),requestKey:ttRequestKey(t,from,to)};
 if(foreign||result.tripId&&result.tripId!==t.id){delete result.token;delete result.tripId}
 return result;
}
function ttSharedReusable(t,from,to){
 const policy=ttEffectivePolicy(t,from,to),key=ttPairKey(from,to,routeProfile(t)),cars=ttCommonCars(t,key);
 if(policy.choice){
  // Use only an own token attached to precisely the chosen geometry; the geometry itself is pinned.
  const own=[...(t.routeCache?.legs||[]),...(t.routeLegCache||[])].find(l=>ttRequestMatches(l,t,from,to)&&ttSameGeometry(l.geometry,policy.choice.route.geometry));
  return ttCopyLeg(own||policy.choice.route,t,from,to,!own);
 }
 if(cars.length<2)return null;
 for(const car of cars){
  const leg=[...(car.routeCache?.legs||[]),...(car.routeLegCache||[])].find(l=>ttValidLeg(l)&&ttRequestMatches(l,t,from,to));
  if(leg)return ttCopyLeg(leg,t,from,to,car.id!==t.id);
 }
 return null;
}
function ttHasCommonLeg(t,from,to){return ttCommonCars(t,ttPairKey(from,to,routeProfile(t))).length>1}
function ttCacheAligned(t){
 const legs=t.routeCache?.legs||[];
 for(let i=1;i<t.stops.length;i++){
  const from=t.stops[i-1],to=t.stops[i],shared=ttSharedReusable(t,from,to);
  if(shared&&!ttSameGeometry(legs[i-1]?.geometry,shared.geometry))return false;
 }
 return true;
}
function ttBuildStoredCache(t){
 const legs=[];
 for(let i=1;i<t.stops.length;i++){
  const from=t.stops[i-1],to=t.stops[i],l=ttSharedReusable(t,from,to)||[...(t.routeCache?.legs||[]),...(t.routeLegCache||[])].find(l=>ttValidLeg(l)&&ttRequestMatches(l,t,from,to));
  if(!l)return null;
  legs.push(ttCopyLeg(l,t,from,to));
 }
 if(!legs.length)return null;
 return {provider:'ors',signature:routeSignature(t),geometry:legs.flatMap(l=>l.geometry.map(([lng,lat])=>[lat,lng])),legs,distanceKm:legs.reduce((s,l)=>s+l.distanceKm,0),durationSec:legs.reduce((s,l)=>s+l.durationSec,0),hasTolls:legs.some(l=>l.hasTolls),confirmedTollFree:legs.every(l=>l.confirmedTollFree),updatedAt:Date.now()};
}
function ttInstallChoice(t,key,choice,ownLeg=null){
 const pair=ttAdjacentPair(t,key);if(!pair)return false;
 t.routeChoices={...(t.routeChoices||{}),[key]:structuredClone(choice)};
 const previous=[...(t.routeCache?.legs||[]),...(t.routeLegCache||[])];
 const selected=ttCopyLeg(ownLeg||choice.route,t,pair.from,pair.to,!ownLeg);
 t.routeLegCache=[selected,...previous.filter(l=>l.legKey!==selected.legKey)];
 t.routeCache=null;
 const cache=ttBuildStoredCache(t);
 if(cache){t.routeCache=cache;t.routeLegCache=cache.legs;cache.legs.forEach((l,i)=>{t.stops[i+1].routeKmFromPrevious=l.distanceKm;t.stops[i+1].routeDurationFromPrevious=l.durationSec})}
 else{pair.to.routeKmFromPrevious=selected.distanceKm;pair.to.routeDurationFromPrevious=selected.durationSec}
 if(typeof applyRouteTimings==='function')applyRouteTimings(t);
 return true;
}
const TT_LEG_LABELS={fast:'Más rápida · peajes permitidos',cheap:'Más barata · peajes permitidos',free:'Más rápida · evitar peajes'};
function ttLegPreviewTrip(t,from,to,route){
 // Standalone cost estimate; the same vignette is not charged twice in the full trip budget.
 const temp={...t,stops:[structuredClone(from),structuredClone(to)],routeChoices:{},routeCache:null,routeLegCache:[]};
 const leg={...route,legKey:tollLegKey(from,to)};
 temp.routeCache={signature:routeSignature(temp),legs:[leg],hasTolls:leg.hasTolls,confirmedTollFree:leg.confirmedTollFree};
 return {temp,leg};
}
// Attribute a vignette only when this incoming leg adds a required validity period.
function ttIncrementalVignettes(t,from,to,leg){
 const index=t.stops.findIndex(s=>s.id===to.id),previous=[];
 let incomplete=false;
 for(let i=1;i<index;i++){
  const a=t.stops[i-1],b=t.stops[i],saved=ttSharedReusable(t,a,b)||[...(t.routeCache?.legs||[]),...(t.routeLegCache||[])].find(l=>ttValidLeg(l)&&ttRequestMatches(l,t,a,b));
  if(saved)previous.push({...saved,legKey:tollLegKey(a,b)});
  else incomplete=true;
 }
 const current={...leg,legKey:tollLegKey(from,to)};
 const before=new Map(vignettePlan(t,previous).map(p=>[p.rule.code,p]));
 const after=new Map(vignettePlan(t,[...previous,current]).map(p=>[p.rule.code,p]));
 return vignettePlan(t,[current]).map(p=>{
  const old=before.get(p.rule.code),next=after.get(p.rule.code);
  let cost=p.owned?0:next?.price!=null&&(!old||old.price!=null)?Math.max(0,next.price-(old?.price||0)):null;
  if(incomplete&&!p.owned&&cost!==0)cost=null;
  return {name:p.name,min:cost,max:cost,currency:p.currency||'EUR',note:p.owned?'Ya adquirida':cost===0?'Ya contabilizada en un tramo anterior':cost==null?'Vigencia o tramos anteriores sin confirmar':'Nueva viñeta necesaria en este tramo',url:p.rule.url};
 });
}
function ttBudgetRows(rows,pending=false,confirmedFree=false){
 const totals=new Map();
 for(const row of rows){
  if(row.min==null||row.max==null){pending=true;continue}
  const sum=totals.get(row.currency)||{currency:row.currency,min:0,max:0};
  sum.min+=row.min;sum.max+=row.max;totals.set(row.currency,sum);
 }
 if(!totals.size&&confirmedFree&&!pending)totals.set('EUR',{currency:'EUR',min:0,max:0});
 return {rows,totals:[...totals.values()],pending:pending||!totals.size};
}
function ttEstimateAlternative(t,from,to,route,vehicleClass){
 const {temp,leg}=ttLegPreviewTrip(t,from,to,route);
 const q=ttTollAugment(frOfficialRoute(temp,[leg],frOfficialGroups(),[...frCatalog.tables.values()],vehicleClass),temp,[leg]);
 const budget=ttTollBreakdown(temp,q);
 const rows=budget.rows.filter(r=>!r.name.startsWith('Viñeta de '));
 const unknownOutsideVignette=budget.pending&&!budget.rows.some(r=>r.name.startsWith('Viñeta de ')&&r.min==null);
 rows.push(...ttIncrementalVignettes(t,from,to,leg));
 return ttBudgetRows(rows,unknownOutsideVignette,route.confirmedTollFree===true||budget.totals.length>0);
}
function ttAlternativeFuel(t,route){
 const car=t.car||{};
 const valid=v=>v!=null&&v!==''&&Number.isFinite(Number(v))&&Number(v)>0;
 if(!valid(car.consumption)||!valid(car.fuelPrice))return null;
 return estimateFuelFromLegs(t,[{km:route.distanceKm,durationSec:route.durationSec,source:'road'}]);
}
function ttIncrementText(budget){
 if(!budget?.totals?.length)return 'Pendiente';
 return budget.totals.map(v=>'+'+ttRangeText(v.min,v.max,v.currency)).join(' · ')+(budget.pending?' *':'');
}
function ttRoadBudget(budget,fuel){
 if(!fuel)return {totals:[],pending:true};
 return ttBudgetRows([...(budget?.rows||[]),{name:'Combustible',min:fuel.cost,max:fuel.cost,currency:'EUR'}],!budget||budget.pending);
}
function ttComparableCost(a,b){
 if(!a||!b||a.pending||b.pending||!a.totals.length||!b.totals.length)return null;
 const aa=[...a.totals].sort((x,y)=>x.currency.localeCompare(y.currency)),bb=[...b.totals].sort((x,y)=>x.currency.localeCompare(y.currency));
 if(aa.length!==bb.length||aa.some((x,i)=>x.currency!==bb[i].currency))return null;
 // Compare per currency, with no arbitrary exchange rate; do not rank conflicting currency amounts.
 const signs=aa.map((x,i)=>Math.sign((x.min+x.max)-(bb[i].min+bb[i].max)));
 if(signs.some(x=>x<0)&&signs.some(x=>x>0))return null;
 return signs.find(x=>x!==0)||0;
}
function ttRankAlternatives(paid,free){
 const valid=paid.filter(p=>ttValidLeg(p.route)).sort((a,b)=>a.route.durationSec-b.route.durationSec);
 const withTolls=valid.filter(p=>p.route.hasTolls===true),pool=withTolls.length?withTolls:valid,fast=pool[0]||null;
 let cheap=fast,comparable=!!fast&&!fast.budget?.pending;
 for(const p of pool){const cmp=ttComparableCost(p.budget,cheap?.budget);if(cmp===null){comparable=false;continue}if(cmp<0)cheap=p}
 const other=pool.some(p=>fast&&!ttSameGeometry(p.route.geometry,fast.route.geometry));
 return [{kind:'fast',candidate:fast},{kind:'cheap',candidate:cheap,comparable,distinct:other&&!!cheap&&!!fast&&!ttSameGeometry(cheap.route.geometry,fast.route.geometry)},{kind:'free',candidate:free||null}];
}
const ttAlternativeRequests=new Map();
async function ttFetchAlternatives(t,from,to){
 const key=ttPairKey(from,to,routeProfile(t))+'|'+t.id+'|'+account.user?.id,existing=ttAlternativeRequests.get(key);
 if(existing)return existing;
 const task=(async()=>{
  const base={tripId:t.id,coordinates:[[Number(from.lng),Number(from.lat)],[Number(to.lng),Number(to.lat)]],profile:'driving-car'};
  const run=async(avoidTolls,avoidMotorways,alternatives=false)=>{const data=await travelAPI('route',{...base,avoidTolls,avoidMotorways,alternatives});return (data.routes||[]).map(route=>({route,allowed:!avoidTolls,motorways:avoidMotorways,alternatives}))};
  const errors=[];
  const request=async(...args)=>{try{return await run(...args)}catch(e){errors.push(e.message||'Ruta no disponible');return []}};
  const direct=tollDistanceM(base.coordinates[0],base.coordinates[1])/1000;
  let [paid,free]=await Promise.all([request(false,false,false),request(true,false,false)]);
  if(direct<=100&&(!paid.length||paid[0].route.distanceKm<=100))paid.push(...await request(false,false,true));
  // Long routes cannot use the hosted alternatives algorithm. Compare a different policy as a candidate.
  if(paid.length<2||!paid.some((p,i)=>i&&!ttSameGeometry(p.route.geometry,paid[0].route.geometry)))paid.push(...await request(false,true,false));
  const distinct=[];for(const p of paid)if(!distinct.some(x=>ttSameGeometry(x.route.geometry,p.route.geometry)))distinct.push(p);
  return {paid:distinct,free:free.sort((a,b)=>a.route.durationSec-b.route.durationSec)[0]||null,errors};
 })();ttAlternativeRequests.set(key,task);try{return await task}finally{ttAlternativeRequests.delete(key)}
}
async function ttSaveLegChoice(t,from,to,option){
 if(!isTripAdmin(t)||routeProfile(t)!=='driving-car')throw new Error('Solo el admin puede escoger la ruta de los coches.');
 const key=ttPairKey(from,to,routeProfile(t)),candidate=option.candidate;if(!candidate||!ttValidLeg(candidate.route))throw new Error('Ruta no disponible.');
 const targets=ttCommonCars(t,key),route=structuredClone(candidate.route);delete route.token;delete route.tripId;delete route.requestKey;delete route.legKey;
 const choice={id:uid(),selectedAt:Date.now(),kind:option.kind,allowed:candidate.allowed,motorways:candidate.motorways,alternatives:candidate.alternatives,route};
 const actor=account.user?.id,tripId=t.id,failed=[];
 // Use the ordinary revision-checked trip write. Other cars' expenses and membership are untouched.
 ttInstallChoice(t,key,choice,candidate.route);
 if(typeof routeQuotes!=='undefined')routeQuotes.clear();if(typeof frRouteQuotes!=='undefined')frRouteQuotes.clear();
 try{await saveTrip()}catch(error){throw error}
 for(const original of targets.filter(x=>x.id!==tripId)){
  if(account.user?.id!==actor||state.trip?.id!==tripId){failed.push(carName(original.id));continue}
  try{
   const remote=account.trips.get(original.id);
   if(!remote||remote.admin_id!==actor)throw new Error('Sin permisos');
   const copy={...structuredClone(remote.data),id:remote.id,expenses:structuredClone(remote.expenses),attachmentIds:[]};
   if(typeof routePlanCompatible==='function'&&!routePlanCompatible(t,copy))throw new Error('El otro coche ha cambiado de opción');
   if(!ttInstallChoice(copy,key,choice))throw new Error('Las paradas han cambiado');
   await checked(account.client.rpc('tt_save_trip',{t:copy.id,expected_revision:remote.revision,trip_data:cloudData(copy),expenses:[],removed_ids:[]}));
  }catch(e){failed.push(carName(original.id)+': '+e.message)}
 }
 if(targets.length>1&&account.user?.id===actor)await refreshShared();
 if(state.trip?.id===tripId){closeModal();render()}
 if(failed.length)alert('Ruta guardada en el coche actual. No se pudo actualizar: '+failed.join('; ')+'. Actualiza el viaje y vuelve a elegir si es necesario.');
}
function ttMainRoads(route){
 const names=[...new Set((route.segments||[]).flatMap(s=>(s.steps||[]).map(x=>String(x.name||'').trim())).filter(s=>/\b(?:A|AP|E|N|D|SS|SR|RN)\s*[- ]?\d+\b/i.test(s)))];
 return names.slice(0,5).join(' · ');
}
const TT_PREVIEW_STYLES={fast:{color:'#ffe044',dashArray:null},cheap:{color:'#ffa83e',dashArray:'13 6'},free:{color:'#f4efae',dashArray:'5 8'}};
function ttAlternativeHTML(options,t,from,to,errors){
 const count=ttCommonCars(t,ttPairKey(from,to,routeProfile(t))).length;
 return '<p class="small muted">'+(count>1?'Mismo recorrido para '+count+' coches. ':'')+'Importes añadidos desde la parada anterior, por este coche. * Estimación parcial.</p>'+options.map((opt,i)=>{
  const p=opt.candidate,r=p?.route,label=opt.kind==='cheap'&&!opt.comparable?'Opción económica · coste sin confirmar':TT_LEG_LABELS[opt.kind];
  if(!p)return '<div class="tt-leg-option"><strong>'+esc(label)+'</strong><p class="small muted">No disponible para este trayecto.</p></div>';
  const notes=[opt.kind==='cheap'&&!opt.distinct?'No se ha encontrado otra ruta más barata.':opt.kind==='cheap'&&!opt.comparable?'Comparación parcial.':opt.kind==='cheap'?'Menor coste entre las alternativas comparables.':'',opt.kind==='free'&&!r.confirmedTollFree?'ORS no confirma que esté libre de peajes.':'',p.budget?.pending?'Faltan tarifas.':''].filter(Boolean).join(' ');
  const fuel=p.fuel,road=ttRoadBudget(p.budget,fuel),same=options.slice(0,i).find(o=>o.candidate&&ttSameGeometry(o.candidate.route.geometry,r.geometry));
  const vignette=(p.budget?.rows||[]).filter(v=>v.name.startsWith('Viñeta de ')).map(v=>'<p class="small muted">'+esc(v.name+': '+v.note)+'</p>').join('');
  return '<article class="tt-leg-option" data-tt-preview="'+i+'" style="--tt-route-color:'+TT_PREVIEW_STYLES[opt.kind].color+'"><button type="button" class="tt-leg-focus" data-tt-focus="'+i+'" aria-pressed="false"><span class="tt-route-swatch '+opt.kind+'"></span><strong>'+esc(label)+'</strong><span class="small muted">Ver en mapa</span></button><div class="row wrap"><span class="pill">'+esc(fmtDuration(r.durationSec))+'</span><span class="pill">'+esc(num(r.distanceKm))+' km</span></div><div class="tt-leg-costs"><span>Peajes</span><strong>'+esc(ttIncrementText(p.budget))+'</strong><span>Combustible'+(fuel?' · '+esc(num(fuel.liters))+' L':'')+'</span><strong>'+esc(fuel?'+'+money(fuel.cost):'Pendiente')+'</strong><span class="tt-leg-total">Total del tramo</span><strong class="tt-leg-total">'+esc(ttIncrementText(road))+'</strong></div>'+(same?'<p class="small muted">Mismo recorrido que '+esc(TT_LEG_LABELS[same.kind])+'.</p>':'')+(ttMainRoads(r)?'<p class="small muted">'+esc(ttMainRoads(r))+'</p>':'')+vignette+(notes?'<p class="small muted">'+esc(notes)+'</p>':'')+(isTripAdmin(t)?'<button type="button" class="btn primary" data-tt-leg-select="'+i+'">Elegir esta ruta</button>':'')+'</article>';
 }).join('')+(errors.length?'<p class="small muted">Alguna consulta no está disponible. Se muestran las rutas obtenidas.</p>':'');
}
let ttLegPanel=null;
function ttClearLegLayers(s){
 if(!s)return;
 if(s.map&&s.group&&s.map.hasLayer(s.group))s.map.removeLayer(s.group);
 if(s.dim&&s.map?.hasLayer(s.dim.line))s.dim.line.setStyle({opacity:s.dim.opacity});
 s.group=null;s.lines=[];s.dim=null;
}
function ttCloseLegPanel(restore=true){
 const s=ttLegPanel;if(!s)return;
 ttLegPanel=null;s.version++;ttClearLegLayers(s);
 document.removeEventListener('keydown',s.escape,true);
 window.removeEventListener('resize',s.resize);
 s.panel.remove();s.stage.classList.remove('tt-comparing');
 s.shell.classList.remove('tt-comparing-shell');
 if(typeof routeWorkspaceState!=='undefined'){
  if(restore&&s.stage.isConnected){
   const click=action=>s.shell.querySelector('[data-workspace-action="'+action+'"]')?.click();
   if(routeWorkspaceState.expanded!==s.layout.expanded)click('expand');
   if(routeWorkspaceState.stopsOpen!==s.layout.stopsOpen)click('stops');
   if(routeWorkspaceState.expanded&&routeWorkspaceState.infoOpen!==s.layout.infoOpen)click('info');
  }
  Object.assign(routeWorkspaceState,s.layout);
 }
 if(restore&&s.map===state.map&&s.view){
  resizeWorkspaceMap();
  requestAnimationFrame(()=>{if(!ttLegPanel&&state.map===s.map){s.map.invalidateSize({pan:false});s.map.setView(s.view.center,s.view.zoom,{animate:false})}});
 }
 if(restore&&s.trigger?.isConnected)s.trigger.focus({preventScroll:true});
}
function ttFitPreview(s,only=null){
 if(!s?.map||!s.lines.length)return;
 const points=s.lines.filter(l=>only==null||l.indices.includes(only)).flatMap(l=>l.points);
 if(!points.length)return;
 const mobile=window.matchMedia('(max-width:900px)').matches,rect=s.panel.getBoundingClientRect(),mapRect=s.map.getContainer().getBoundingClientRect();
 const right=mobile?28:Math.min(rect.width+32,mapRect.width*.62),bottom=mobile?Math.min(rect.height+24,mapRect.height*.65):35;
 s.map.invalidateSize({pan:false});
 s.map.fitBounds(points,{paddingTopLeft:[32,mobile?110:105],paddingBottomRight:[right,bottom],maxZoom:13,animate:false});
}
function ttFocusLegPreview(s,index,fit=false,scroll=false,temporary=false){
 if(ttLegPanel!==s)return;
 if(!temporary)s.selected=index;
 for(const l of s.lines){
  const active=index!=null&&l.indices.includes(index);
  l.line.setStyle({color:active?'#ffe044':l.style.color,weight:active?7:4,opacity:(index==null||active)? .96 : .44});
  l.outline.setStyle({weight:active?11:7,opacity:(index==null||active)? .85 : .30});
  if(active){l.outline.bringToFront();l.line.bringToFront()}
 }
 for(const card of s.body.querySelectorAll('[data-tt-preview]')){
  const active=Number(card.dataset.ttPreview)===index;
  card.classList.toggle('is-preview',active);
  card.querySelector('[data-tt-focus]')?.setAttribute('aria-pressed',String(active));
  if(active&&scroll)card.scrollIntoView({block:'nearest'});
 }
 if(fit)ttFitPreview(s,index);
}
function ttSyncLegPreview(){
 const s=ttLegPanel,map=state.map;
 if(!s||!s.stage.isConnected||!map||!s.options||typeof L==='undefined')return;
 if(s.map===map&&s.group&&map.hasLayer(s.group))return;
 ttClearLegLayers(s);s.map=map;
 s.view=s.view||{center:map.getCenter(),zoom:map.getZoom()};
 if(state.polyline&&map.hasLayer(state.polyline)){
  s.dim={line:state.polyline,opacity:state.polyline.options.opacity};state.polyline.setStyle({opacity:.22});
 }
 if(!map.getPane('tt-leg-preview')){const pane=map.createPane('tt-leg-preview');pane.style.zIndex='460'}
 s.group=L.layerGroup().addTo(map);
 s.options.forEach((opt,i)=>{
  const r=opt.candidate?.route;if(!ttValidLeg(r))return;
  const existing=s.lines.find(l=>ttSameGeometry(l.geometry,r.geometry));
  if(existing){existing.indices.push(i);return}
  const points=r.geometry.map(([lng,lat])=>[lat,lng]),style=TT_PREVIEW_STYLES[opt.kind];
  const outline=L.polyline(points,{pane:'tt-leg-preview',color:'#101719',weight:7,opacity:.85,interactive:false,lineCap:'round'}).addTo(s.group);
  const line=L.polyline(points,{pane:'tt-leg-preview',...style,weight:4,opacity:.96,lineCap:'round',bubblingMouseEvents:false}).addTo(s.group);
  const entry={geometry:r.geometry,points,indices:[i],line,outline,style};s.lines.push(entry);
  line.on('click',()=>ttFocusLegPreview(s,entry.indices.includes(s.selected)?s.selected:entry.indices[0],true,true));
  line.on('mouseover',()=>ttFocusLegPreview(s,entry.indices[0],false,false,true));
  line.on('mouseout',()=>ttFocusLegPreview(s,s.selected,false,false,true));
 });
 for(const [label,stop] of [['A',s.from],['B',s.to]]){
  L.marker([Number(stop.lat),Number(stop.lng)],{icon:L.divIcon({className:'tt-preview-endpoint',html:label,iconSize:[30,30],iconAnchor:[15,15]}),zIndexOffset:2000,interactive:false}).addTo(s.group);
 }
 ttFocusLegPreview(s,s.selected);ttFitPreview(s);
}
async function ttOpenLegChoices(toId=null){
 const t=state.trip;if(!t||t.stops.length<2)return;
 if(routeProfile(t)!=='driving-car')return alert('Las alternativas de peajes están disponibles para rutas en coche.');
 ttCloseLegPanel();
 if(state.tab!=='ruta'){state.tab='ruta';render()}
 const stage=$('.workspace-stage'),shell=$('.route-workspace-shell');
 if(!stage||!shell)return alert('Abre la pestaña Ruta para comparar los recorridos.');
 const actor=account.user?.id,tripId=t.id,trigger=document.activeElement,layout={expanded:routeWorkspaceState.expanded,stopsOpen:routeWorkspaceState.stopsOpen,infoOpen:routeWorkspaceState.infoOpen,day:routeWorkspaceState.day};
 const view=state.map?{center:state.map.getCenter(),zoom:state.map.getZoom()}:null;
 const click=action=>shell.querySelector('[data-workspace-action="'+action+'"]')?.click();
 if(!routeWorkspaceState.expanded)click('expand');
 if(routeWorkspaceState.stopsOpen)click('stops');
 if(routeWorkspaceState.infoOpen)click('info');
 const panel=document.createElement('aside');panel.className='card tt-leg-panel';panel.setAttribute('aria-label','Elegir ruta entre paradas');
 panel.innerHTML='<header class="tt-leg-panel-head"><div><div class="eyebrow">TripTrail</div><h2>Elegir ruta entre paradas</h2></div><button type="button" class="icon-btn" data-tt-close aria-label="Cerrar comparador">×</button></header><label class="field tt-leg-pair-label">Trayecto<select id="tt-leg-pair">'+t.stops.slice(1).map((to,i)=>'<option value="'+esc(to.id)+'">'+esc(t.stops[i].name+' → '+to.name)+'</option>').join('')+'</select></label><div class="tt-leg-panel-tools"><button type="button" class="btn" data-tt-all>Ver todas las rutas</button><button type="button" class="btn tt-leg-collapse" data-tt-collapse aria-expanded="true">Reducir panel</button></div><div id="tt-leg-options" class="tt-leg-panel-body" aria-live="polite">Calculando alternativas…</div>';
 stage.append(panel);stage.classList.add('tt-comparing');shell.classList.add('tt-comparing-shell');
 const select=panel.querySelector('#tt-leg-pair'),body=panel.querySelector('#tt-leg-options');
 if(toId&&Array.from(select.options).some(o=>o.value===toId))select.value=toId;
 const s={panel,stage,shell,body,layout,view,trigger,version:0,map:null,group:null,lines:[],selected:null,options:null,cache:new Map(),escape:null,resize:null};
 ttLegPanel=s;
 s.escape=e=>{if(e.key==='Escape'&&ttLegPanel===s&&!document.querySelector('dialog[open]')){e.preventDefault();e.stopPropagation();ttCloseLegPanel()}};
 s.resize=()=>{if(ttLegPanel===s)ttFitPreview(s,s.selected)};
 document.addEventListener('keydown',s.escape,true);window.addEventListener('resize',s.resize);
 panel.querySelector('[data-tt-close]').onclick=()=>ttCloseLegPanel();
 panel.querySelector('[data-tt-all]').onclick=()=>ttFocusLegPreview(s,null,true);
 const collapse=panel.querySelector('[data-tt-collapse]');
 collapse.onclick=()=>{const reduced=panel.classList.toggle('is-collapsed');collapse.textContent=reduced?'Ampliar panel':'Reducir panel';collapse.setAttribute('aria-expanded',String(!reduced));ttFitPreview(s,s.selected)};
 const active=v=>ttLegPanel===s&&v===s.version&&panel.isConnected&&state.trip?.id===tripId&&account.user?.id===actor&&state.tab==='ruta';
 const load=async()=>{
  const v=++s.version,live=state.trip,index=live.stops.findIndex(stop=>stop.id===select.value),from=live.stops[index-1],to=live.stops[index];
  if(!from||!to)return;
  const key=ttPairKey(from,to,routeProfile(live));ttClearLegLayers(s);s.options=null;s.selected=null;s.from=from;s.to=to;body.textContent='Calculando alternativas y peajes…';
  try{
   let request=s.cache.get(key);
   if(!request){request=ttFetchAlternatives(live,from,to);s.cache.set(key,request)}
   const [data]=await Promise.all([request,frLoadCatalog()]);
   if(!active(v))return;
   if(data.errors?.length)s.cache.delete(key);
   const cls=frVehicleClass(live);
   for(const p of [...data.paid,...(data.free?[data.free]:[])]){try{p.budget=ttEstimateAlternative(live,from,to,p.route,cls)}catch(e){p.budget={rows:[],totals:[],pending:true};console.warn('Alternative tariff',e)}p.fuel=ttAlternativeFuel(live,p.route)}
   const options=ttRankAlternatives(data.paid,data.free);s.options=options;body.innerHTML=ttAlternativeHTML(options,live,from,to,data.errors||[]);
   for(const card of body.querySelectorAll('[data-tt-preview]')){
    const i=Number(card.dataset.ttPreview);
    card.onpointerenter=e=>{if(e.pointerType==='mouse')ttFocusLegPreview(s,i,false,false,true)};
    card.onpointerleave=()=>ttFocusLegPreview(s,s.selected,false,false,true);
    card.onclick=e=>{if(!e.target.closest('[data-tt-leg-select]'))ttFocusLegPreview(s,i,true)};
   }
   for(const button of body.querySelectorAll('[data-tt-leg-select]'))button.onclick=()=>accountTask(button,async()=>{
    if(!active(v)||!ttAdjacentPair(state.trip,key))throw new Error('El trayecto ha cambiado. Abre de nuevo las alternativas.');
    const pair=ttAdjacentPair(state.trip,key);await ttSaveLegChoice(state.trip,pair.from,pair.to,options[Number(button.dataset.ttLegSelect)]);
   });
   ttSyncLegPreview();
  }catch(e){if(active(v)){s.cache.delete(key);body.textContent=e.message||'No se pudieron calcular alternativas.'}}
 };
 select.onchange=load;panel.querySelector('[data-tt-close]').focus({preventScroll:true});await load();
}
async function ttTokenForLeg(t,leg,i){
 if(leg.token)return leg.token;
 const from=t.stops[i],to=t.stops[i+1],policy=ttEffectivePolicy(t,from,to);
 const data=await travelAPI('route',{tripId:t.id,coordinates:[[Number(from.lng),Number(from.lat)],[Number(to.lng),Number(to.lat)]],profile:routeProfile(t),avoidTolls:!policy.allowed,avoidMotorways:policy.motorways,alternatives:policy.choice?.alternatives===true});
 const found=(data.routes||[]).flatMap(r=>r.legs||[r]).find(r=>ttSameGeometry(r.geometry,leg.geometry));
 if(!found?.token)throw new Error('No se puede consultar el precio OSM de este recorrido guardado sin modificar su geometría. Las estimaciones locales siguen disponibles.');
 return found.token;
}
