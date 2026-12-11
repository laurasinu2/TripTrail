// Independent, read-only French toll catalogue. No Google API, no trip coordinates sent to data.gouv.fr.
const FR_TARIFF_SOURCES=[
 {id:'APRR',url:'https://www.data.gouv.fr/api/1/datasets/r/2543d981-1233-4139-b34c-7d6cfd5007b0',validFrom:'2026-02-01',validUntil:'2027-01-31',license:'Licence Ouverte 2.0',publisher:'Pierlou Ramade (transcripción de APRR)'},
 {id:'AREA',url:'https://www.data.gouv.fr/api/1/datasets/r/fd2a8c36-c9a3-4015-b259-389ae1db804d',validFrom:'2026-02-01',validUntil:'2027-01-31',license:'Licence Ouverte 2.0',publisher:'Pierlou Ramade (transcripción de AREA)'}
];
const FR_STATION_SOURCE='https://www.data.gouv.fr/api/1/datasets/r/1fe9691f-dfd6-4ffb-89f2-5fbf42d47530';
const FR_CACHE='triptrail-france-catalog-2026-v2';
const FR_EXPECTED={"https://www.data.gouv.fr/api/1/datasets/r/2543d981-1233-4139-b34c-7d6cfd5007b0":{"sha256":"29557dd814525a36313c5794b8cdc2a60ac3b894f3929912553a81d74054a4fe","bytes":1239310},"https://www.data.gouv.fr/api/1/datasets/r/fd2a8c36-c9a3-4015-b259-389ae1db804d":{"sha256":"d7f9b0b834ca32ffde0129b003e1a8082d5b5d6c93d2f0722a9b0a7868699f3b","bytes":64603},"https://www.data.gouv.fr/api/1/datasets/r/1fe9691f-dfd6-4ffb-89f2-5fbf42d47530":{"sha256":"e70ebf3d57c550eb8e0b9583aba697273b6089d72bdfd2515a595248e18937ec","bytes":120560}};
const FR_LOCAL_FILES={'APRR':'aprr-2026-02.csv','AREA':'area-2026-02.csv','stations':'stations-2025.csv'};
const frCatalog={tables:new Map(),stations:[],loaded:false,pending:null,errors:[]};
const frRouteQuotes=new Map();
function frName(s){return String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/^(?:GARE DE PEAGE (?:DE |DU |DES )?|PEAGE (?:DE |DU |DES )?)/,'').replace(/[^A-Z0-9]+/g,' ').trim()}
function frNumber(s){const v=String(s??'').trim().replace(/\s/g,'').replace(',','.');return /^\d+(?:\.\d+)?$/.test(v)?Number(v):null}
function frCSV(text){
 if(typeof text!=='string'||text.length>5000000)throw new Error('CSV demasiado grande o no válido.');
 text=text.replace(/^\uFEFF/,'');
 const line=text.split(/\r?\n/,1)[0],sep=line.includes(';')?';':line.includes('\t')?'\t':',';
 const rows=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){
  const x=text[i];if(x==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++}else quoted=!quoted}
  else if(!quoted&&x===sep){row.push(cell);cell=''}
  else if(!quoted&&(x==='\n'||x==='\r')){if(x==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell=''}
  else cell+=x;
 }
 if(quoted)throw new Error('CSV incompleto.');
 row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
 const header=rows.shift()?.map(x=>x.trim().toLowerCase())||[];
 if(!header.length||new Set(header).size!==header.length)throw new Error('Cabecera CSV no válida.');
 return {header,rows:rows.filter(r=>r.length===header.length).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]])))};
}
function frParseTariffs(text,source){
 const {header,rows}=frCSV(text);
 const area=header.includes('libelle_gare_entree')&&header.includes('libelle_gare_sortie');
 const fromField=area?'libelle_gare_entree':'gare_entree',toField=area?'libelle_gare_sortie':'gare_sortie';
 if(![fromField,toField,'distance_tarifaire_km',...Array.from({length:5},(_,i)=>'tarif_classe_'+(i+1))].every(h=>header.includes(h)))throw new Error('Cabeceras CSV no reconocidas.');
 if((source.id==='AREA')!==area)throw new Error('El CSV pertenece a otra concesionaria.');
 const pairs=new Map(),names=new Map(),entryNames=new Map(),exitNames=new Map();
 for(const row of rows){
  const from=frName(row[fromField]),to=frName(row[toField]),km=frNumber(row.distance_tarifaire_km),prices=Array.from({length:5},(_,i)=>frNumber(row['tarif_classe_'+(i+1)]));
  if(!from||!to||from===to||km===null||km<=0||km>1500||prices.every(v=>v===null)||prices.some(v=>v!==null&&v>1000))continue;
  const key=from+'|'+to,previous=pairs.get(key),entry={from,to,km,prices,source,entryCode:row.id_gare_entree||null,exitCode:row.id_gare_sortie||null};
  if(pairs.has(key)&&(!previous||previous.km!==km||JSON.stringify(previous.prices)!==JSON.stringify(prices)||previous.entryCode!==entry.entryCode||previous.exitCode!==entry.exitCode))pairs.set(key,null);
  else if(!pairs.has(key))pairs.set(key,entry);
  names.set(from,row[fromField].trim());names.set(to,row[toField].trim());entryNames.set(from,row[fromField].trim());exitNames.set(to,row[toField].trim());
 }
 if(!pairs.size)throw new Error('El archivo no contiene tarifas utilizables.');
 return {source,pairs,names,entryNames,exitNames,rowCount:rows.length};
}
// EPSG:2154 inverse Lambert-93. Coordinates in metres, lon/lat output.
function frLambert93(x,y){
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1300000||y<6000000||y>7300000)return null;
 const n=0.725607765053267,c=11754255.426096,xs=700000,ys=12655612.049876,e=0.0818191910428158;
 const r=Math.hypot(x-xs,y-ys),gamma=Math.atan2(x-xs,ys-y),lon=(3*Math.PI/180+gamma/n)*180/Math.PI;
 const l=-Math.log(r/c)/n;let lat=2*Math.atan(Math.exp(l))-Math.PI/2;
 for(let i=0;i<12;i++)lat=2*Math.atan(Math.exp(l)*Math.pow((1+e*Math.sin(lat))/(1-e*Math.sin(lat)),e/2))-Math.PI/2;
 return [lon,lat*180/Math.PI];
}
function frStationAlias(s){return frName(s).replace(/ (?:ENTREE|SORTIE)$/,'')}
function frParseStations(text){
 const {header,rows}=frCSV(text);
 if(!['nomgare','x','y'].every(h=>header.includes(h)))throw new Error('No se reconoce el fichero de estaciones Lambert-93.');
 const result=[];
 for(const row of rows){const name=frStationAlias(row.nomgare),coord=frLambert93(frNumber(row.x),frNumber(row.y));if(name&&coord)result.push({name,display:row.nomgare,coord,road:row.route||'',side:row.cote||'',type:row.typegare_lib||''})}
 if(!result.length)throw new Error('No se encontraron estaciones con coordenadas válidas.');return result;
}
async function frCheckBytes(bytes,url){
 const expected=FR_EXPECTED[url];if(!expected)return;
 if(bytes.byteLength!==expected.bytes)throw new Error('El archivo no coincide con la edición revisada.');
 if(!globalThis.crypto?.subtle)throw new Error('La comprobación del catálogo requiere HTTPS.');
 const digest=await crypto.subtle.digest('SHA-256',bytes),hex=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
 if(hex!==expected.sha256)throw new Error('El contenido no coincide con la edición revisada.');
}
async function frGetText(url,validator,localFile=null){
 // Read immutable snapshot in browser CacheStorage; do not cache corrupt or failed downloads.
 const cache=typeof caches!=='undefined'?await caches.open(FR_CACHE).catch(()=>null):null;
 if(cache){const old=await cache.match(url);if(old)try{return validator(await old.text())}catch{await cache.delete(url)}}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 try{
  const targets=localFile?['./data/fr-tariffs/'+localFile,url]:[url];let failure;
  for(const target of targets)try{
   const response=await fetch(target,{credentials:target===url?'omit':'same-origin',signal:controller.signal});
   if(!response.ok)throw new Error('HTTP '+response.status);
   const bytes=await response.arrayBuffer();if(bytes.byteLength>6000000)throw new Error('Archivo demasiado grande.');
   await frCheckBytes(bytes,url);
   let text=new TextDecoder('utf-8').decode(bytes);if(text.includes('\uFFFD'))text=new TextDecoder('windows-1252').decode(bytes);
   const value=validator(text);
   if(cache)await cache.put(url,new Response(text,{headers:{'Content-Type':'text/plain; charset=utf-8'}})).catch(()=>{});
   return value;
  }catch(e){failure=e}
  throw failure||new Error('Catálogo no disponible.');
 }finally{clearTimeout(timer)}
}
async function frLoadCatalog(){
 if(frCatalog.loaded)return frCatalog;
 if(frCatalog.pending)return frCatalog.pending;
 frCatalog.pending=(async()=>{
  frCatalog.errors=[];
  const jobs=FR_TARIFF_SOURCES.filter(s=>!frCatalog.tables.has(s.id)).map(async s=>{try{frCatalog.tables.set(s.id,await frGetText(s.url,text=>frParseTariffs(text,s),FR_LOCAL_FILES[s.id]))}catch(e){frCatalog.errors.push(s.id+': '+(e.message||'Descarga no disponible'))}});
  if(!frCatalog.stations.length)jobs.push((async()=>{try{frCatalog.stations=await frGetText(FR_STATION_SOURCE,frParseStations,FR_LOCAL_FILES.stations)}catch(e){frCatalog.errors.push('Estaciones: '+(e.message||'Descarga no disponible'))}})());
  await Promise.all(jobs);frCatalog.loaded=frCatalog.tables.size===FR_TARIFF_SOURCES.length&&frCatalog.stations.length>0;
  return frCatalog;
 })();
 try{return await frCatalog.pending}finally{frCatalog.pending=null}
}
function frCatalogLookup(tables,from,to,vehicleClass,date,km=null){
 if(!Number.isInteger(vehicleClass)||vehicleClass<1||vehicleClass>5)return null;
 from=frName(from);to=frName(to);
 const matches=[];
 for(const table of tables){
  const s=table.source;if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||date<s.validFrom||date>s.validUntil)continue;
  const tariff=table.pairs.get(from+'|'+to);
  if(!tariff||tariff.prices[vehicleClass-1]===null)continue;
  // Tariff distance is not always driven distance. Reject suspicious matches rather than inventing a price.
  if(km!==null&&(!Number.isFinite(km)||Math.abs(km-tariff.km)>Math.max(3,tariff.km*.20)))continue;
  matches.push({...tariff,price:tariff.prices[vehicleClass-1],vehicleClass});
 }
 return matches.length===1?matches[0]:null;
}
function frRouteKm(geometry){
 const cumulative=[0];
 for(let i=1;i<geometry.length;i++)cumulative.push(cumulative[i-1]+tollDistanceM(geometry[i-1],geometry[i])/1000);
 return position=>{const i=Math.floor(position);return i>=0&&i<cumulative.length?cumulative[i]+(position-i)*((cumulative[i+1]??cumulative[i])-cumulative[i]):NaN};
}
function frStationName(record,stations,tables){
 const name=frStationAlias(record.toll_name),known=n=>tables.some(t=>t.names.has(n));
 // Existing Overpass matcher already requires the booth node to lie on the actual route and a matched parent way.
 if(known(name))return name;
 const coord=[record.longitude,record.latitude];
 if(!tollValidCoord(coord))return null;
 const nearby=[...new Set(stations.filter(s=>known(s.name)&&tollDistanceM(s.coord,coord)<=45).map(s=>s.name))];
 return nearby.length===1?nearby[0]:null;
}
function frRouteEstimates(t,records,tables,stations,vehicleClass){
 const results=[];
 if(routeProfile(t)!=='driving-car')return results;
 const legs=t.routeCache?.legs||[];
 for(let i=0;i<legs.length;i++){
  const leg=legs[i],date=t.stops[i+1]?.date||t.stops[i]?.date||t.startDate||'';
  if(!leg.geometry?.length||!leg.countryRanges?.some(c=>c[2]===70))continue;
  // Only matched physical booths, in travel order; keep ambiguous/unknown sections unpriced.
  const booths=records.filter(r=>r.legKey===leg.legKey&&r.toll_type==='booth'&&r.osm_type==='node'&&Number.isFinite(r._start)&&leg.countryRanges.some(c=>c[2]===70&&r._start>=c[0]&&r._start<=c[1])).sort((a,b)=>a._start-b._start);
  const at=frRouteKm(leg.geometry),used=new Set();
  for(const section of leg.tollSections||[]){
   if(!leg.countryRanges.some(c=>c[2]===70&&section.start>=c[0]&&section.end<=c[1]))continue;
   const start=at(section.start),end=at(section.end);
   const nearby=booths.filter(b=>at(b._start)>=start-.7&&at(b._start)<=end+.7);
   // Exactly one entry and one exit in this contiguous paid section; open-system and multi-gate ambiguity is not priced.
   if(nearby.length!==2)continue;
   const [entry,exit]=nearby;if(used.has(entry.osm_id)||used.has(exit.osm_id))continue;
   if(Math.abs(at(entry._start)-start)>.7||Math.abs(at(exit._start)-end)>.7)continue;
   if(entry.raw_charge||exit.raw_charge)continue;
   const a=frStationName(entry,stations,tables),b=frStationName(exit,stations,tables);
   if(!a||!b||a===b)continue;
   const tariff=frCatalogLookup(tables,a,b,vehicleClass,date,at(exit._start)-at(entry._start));
   if(!tariff)continue;
   used.add(entry.osm_id);used.add(exit.osm_id);
   results.push({...tariff,legKey:leg.legKey,entryId:entry.osm_id,exitId:exit.osm_id,sectionStart:section.start,sectionEnd:section.end,entryCoord:[entry.longitude,entry.latitude],exitCoord:[exit.longitude,exit.latitude],date,currency:'EUR'});
  }
 }
 return results;
}
// Candidate stations from the public station catalogue when Overpass cannot match a booth.
// Restrict to a 2 km boundary window and <=35 m from the actual route; retain ambiguity.
function frNearestPosition(geometry,coord,at,lo,hi){
 if(!tollValidCoord(coord))return null;
 const xscale=111195*Math.cos(coord[1]*Math.PI/180),yscale=111195;
 let best=null;
 for(let i=1;i<geometry.length;i++){
  if(at(i)<lo||at(i-1)>hi)continue;
  const a=geometry[i-1],b=geometry[i];if(!tollValidCoord(a)||!tollValidCoord(b))continue;
  const x=(a[0]-coord[0])*xscale,y=(a[1]-coord[1])*yscale,dx=(b[0]-a[0])*xscale,dy=(b[1]-a[1])*yscale;
  const f=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1))),position=i-1+f,distance=Math.hypot(x+f*dx,y+f*dy);
  if(at(position)<lo||at(position)>hi||distance>35)continue;
  if(!best||distance<best.distance)best={position,distance};
 }
 return best;
}
function frBoundaryCandidates(leg,stations,tables,at,section,side){
 const position=side==='entry'?section.start:section.end,boundary=at(position),coord=leg.geometry[position],names=new Map();
 if(!tollValidCoord(coord)||!Number.isFinite(boundary))return [];
 // Bounding distance avoids scanning every route segment for distant stations.
 for(const station of stations){
  if(!tables.some(table=>table.names.has(station.name))||tollDistanceM(coord,station.coord)>2200)continue;
  const near=frNearestPosition(leg.geometry,station.coord,at,boundary-2,boundary+2);
  if(!near)continue;
  const old=names.get(station.name);
  if(!old||near.distance<old.distance)names.set(station.name,{name:station.name,coord:station.coord,...near});
 }
 return [...names.values()];
}
function frStationCandidates(t,records,tables,stations,vehicleClass,confirmed=[]){
 const result=[];
 if(routeProfile(t)!=='driving-car'||!stations.length||!tables.length)return result;
 for(const [i,leg] of (t.routeCache?.legs||[]).entries()){
  if(!leg.geometry?.length)continue;
  const date=t.stops[i+1]?.date||t.stops[i]?.date||t.startDate||'',at=frRouteKm(leg.geometry);
  for(const section of leg.tollSections||[]){
   if(leg.countryRanges?.length&&!leg.countryRanges.some(c=>c[2]===70&&section.start>=c[0]&&section.end<=c[1]))continue;
   if(confirmed.some(m=>m.legKey===leg.legKey&&m.sectionStart===section.start&&m.sectionEnd===section.end))continue;
   if(records.some(r=>r.legKey===leg.legKey&&r.raw_charge&&Number.isFinite(r._start)&&at(r._start)>=at(section.start)-.7&&at(r._start)<=at(section.end)+.7))continue;
   const entries=frBoundaryCandidates(leg,stations,tables,at,section,'entry'),exits=frBoundaryCandidates(leg,stations,tables,at,section,'exit'),possible=[];
   // Require unique entrance AND exit names, not merely a cheapest plausible price.
   if(entries.length!==1||exits.length!==1)continue;
   const a=entries[0],b=exits[0];if(a.position>=b.position||a.name===b.name)continue;
   const tariff=frCatalogLookup(tables,a.name,b.name,vehicleClass,date,at(b.position)-at(a.position));
   if(tariff)possible.push({...tariff,legKey:leg.legKey,sectionStart:section.start,sectionEnd:section.end,entryCoord:a.coord,exitCoord:b.coord,date,currency:'EUR',candidate:true});
   if(possible.length===1)result.push(possible[0]);
  }
 }
 return result;
}

function frHasRoute(t){return !!t&&routeProfile(t)==='driving-car'&&(t.routeCache?.legs||[]).some(l=>l.tollSections?.length&&(!l.countryRanges?.length||l.countryRanges.some(c=>c[2]===70)))}
const frSelectedClasses=new Map();
function frVehicleClass(t=state.trip){return Number(document.getElementById('fr-toll-class')?.value||frSelectedClasses.get(t?.id)||frCurrent(t)?.vehicleClass||1)}
function frQuoteKey(t){return quoteKey(t)+'|'+JSON.stringify(t.stops.map(s=>s.date||''))}
function frCurrent(t=state.trip){return t&&t.routeCache?.signature===routeSignature(t)?frRouteQuotes.get(frQuoteKey(t))||null:null}
async function frRefreshEstimate(t,records,vehicleClass){
 if(!frHasRoute(t)||t.routeCache?.signature!==routeSignature(t))return;
 const key=frQuoteKey(t),actor=account.user?.id;frSelectedClasses.set(t.id,vehicleClass);
 await frLoadCatalog();
 if(state.trip?.id!==t.id||account.user?.id!==actor||frQuoteKey(state.trip)!==key||state.trip.routeCache?.signature!==routeSignature(state.trip))return;
 const tables=[...frCatalog.tables.values()],matches=frRouteEstimates(t,records,tables,frCatalog.stations,vehicleClass),candidates=frStationCandidates(t,records,tables,frCatalog.stations,vehicleClass,matches);
 frRouteQuotes.set(key,{matches,candidates,vehicleClass,loaded:[...frCatalog.tables.keys()],errors:[...frCatalog.errors],stationCount:frCatalog.stations.length});
}
function frTollRecordDetails(record,t=state.trip){
 const q=frCurrent(t);if(!record||!q)return null;
 const match=q.matches.find(m=>m.legKey===record.legKey&&(m.entryId===record.osm_id||m.exitId===record.osm_id));
 if(!match)return null;
 return {...match,isExit:match.exitId===record.osm_id};
}
function frTollSummaryHTML(t){
 const eligible=frHasRoute(t),q=frCurrent(t),sum=q?.matches.reduce((n,m)=>n+Math.round(m.price*100),0)/100;
 return '<section class="fr-tariff-summary"><strong>Tarifas de Francia · APRR / AREA</strong><p class="small muted">APRR/AREA, no cobertura nacional. No sumar al total OSM: pueden solaparse.</p><label class="field">Clase francesa del vehículo<select id="fr-toll-class">'+[[1,'1 · Turismo'],[2,'2 · Intermedio'],[3,'3 · Pesado 2 ejes'],[4,'4 · Pesado 3+ ejes'],[5,'5 · Moto']].map(([v,n])=>'<option value="'+v+'" '+((frSelectedClasses.get(t.id)||q?.vehicleClass||1)===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label>'+(q?'<p><strong>'+(q.matches.length?priceText(sum,'EUR')+' · '+q.matches.length+' trayectos identificados':'Sin parejas identificadas')+'</strong></p><p class="small muted">Subtotal parcial, no es el coste total del viaje. '+esc(q.loaded.join(' / ')||'Sin catálogos descargados')+'.</p>'+q.matches.map(m=>'<div class="fr-tariff-row">'+esc(m.from+' → '+m.to)+' <strong>'+esc(priceText(m.price,'EUR'))+'</strong><small>'+esc(m.source.id+' · tarifa desde '+m.source.validFrom)+'</small></div>').join('')+(q.candidates?.length?'<p class="small muted">Posibles parejas según la geometría (sin confirmar cabinas; no incluidas en el subtotal):</p>'+q.candidates.map(m=>'<div class="fr-tariff-row">'+esc(m.from+' → '+m.to)+' <strong>'+esc(priceText(m.price,'EUR'))+'</strong><small>Estimación provisional · '+esc(m.source.id)+'</small></div>').join(''):'')+'<p class="small muted">'+(q.stationCount||0)+' estaciones cargadas.</p>'+(q.errors.length?'<p class="small muted">'+esc(q.errors.join(' · '))+'</p>':''):'')+(eligible?'<button type="button" class="btn" data-act="fr-tariff-calculate">Calcular tarifas francesas</button>':'<p class="small muted">No hay tramo francés de pago identificado. Si faltan países en los datos ORS, actualiza travel-api y recalcula Carreteras.</p>')+'<button type="button" class="btn" data-act="fr-tariff-lookup">Catálogo y búsqueda manual</button></section>';
}
function frRecognizedExit(table,name,stations){
 if(table.source.id==='AREA')return true;
 return table.entryNames.has(name)||stations.some(s=>s.name===name);
}
function frManualExits(table,from,stations){
 if(!table)return [];
 return [...table.exitNames].filter(([name])=>!!table.pairs.get(from+'|'+name)&&frRecognizedExit(table,name,stations)).sort((a,b)=>a[1].localeCompare(b[1],'fr'));
}
async function openFrenchTariffCatalog(){
 const tripId=state.trip?.id,actor=account.user?.id;
 const a=modal('Tarifas francesas','<p class="small muted">APRR/AREA, matrices 01/02/2026, transcritas por Pierlou Ramade (Licence Ouverte 2.0). Estaciones: Ministerio francés de Transición Ecológica, ODC-BY, 2025. APRR contiene etiquetas de salida concatenadas: solo se ofrecen nombres reconocibles sin corregir importes. No se incluyen VINCI ni Sanef.</p><div class="field"><label>Catálogo</label><select id="fr-catalog">'+FR_TARIFF_SOURCES.map(s=>'<option value="'+s.id+'">'+s.id+'</option>').join('')+'</select></div><div id="fr-catalog-status" class="small muted"></div><div class="form-grid"><label class="field">Entrada<select id="fr-from"></select></label><label class="field">Salida<select id="fr-to"></select></label><label class="field">Clase<select id="fr-lookup-class">'+[1,2,3,4,5].map(i=>'<option value="'+i+'">'+i+'</option>').join('')+'</select></label><label class="field">Fecha<input type="date" id="fr-date" value="'+esc(state.trip.startDate||state.trip.stops[0]?.date||'')+'"></label></div><div id="fr-lookup-result" class="notice" role="status">Selecciona entrada y salida.</div><details><summary>Importar CSV si falla la descarga</summary><p class="small muted">Descarga el archivo correcto de febrero de 2026 y selecciónalo aquí. No se sube a ningún servidor.</p>'+FR_TARIFF_SOURCES.map(s=>'<p><a target="_blank" rel="noopener noreferrer" href="'+s.url+'">Descargar CSV '+s.id+'</a></p>').join('')+'<input type="file" id="fr-import" accept=".csv,text/csv"><p><a target="_blank" rel="noopener noreferrer" href="'+FR_STATION_SOURCE+'">Descargar estaciones oficiales</a></p><input type="file" id="fr-import-stations" accept=".csv,text/csv"></details><p><a href="https://www.data.gouv.fr/datasets/tarifs-autoroutes-aprr" target="_blank" rel="noopener noreferrer">Fuente y licencia de tarifas</a> · <a href="https://www.data.gouv.fr/datasets/gares-de-peage-du-reseau-routier-national-concede" target="_blank" rel="noopener noreferrer">Fuente de estaciones</a></p>',[{id:'close',label:'Cerrar'},{id:'calculate',label:'Buscar precio',class:'primary'}]);
 const options=items=>'<option value="">Selecciona estación</option>'+items.map(([id,name])=>'<option value="'+esc(id)+'">'+esc(name)+'</option>').join('');
 const updateExits=()=>{
  const table=frCatalog.tables.get($('#fr-catalog').value),from=$('#fr-from').value;
  $('#fr-to').innerHTML=options(frManualExits(table,from,frCatalog.stations));$('#fr-lookup-result').textContent='Selecciona una salida disponible.';
  a.calculate.disabled=true;
 };
 const update=()=>{
  const table=frCatalog.tables.get($('#fr-catalog').value);
  $('#fr-from').innerHTML=options([...(table?.entryNames||[])].sort((a,b)=>a[1].localeCompare(b[1],'fr')));
  $('#fr-catalog-status').textContent=table?table.rowCount+' registros originales. '+frCatalog.stations.length+' puntos de estación oficiales.':'Catálogo no disponible. Importa el CSV correcto.';
  updateExits();
 };
 $('#fr-catalog').onchange=update;$('#fr-from').onchange=updateExits;$('#fr-to').onchange=()=>{a.calculate.disabled=!$('#fr-from').value||!$('#fr-to').value;$('#fr-lookup-result').textContent='Pulsa Buscar precio.'};
 $('#fr-lookup-class').value=String(frCurrent()?.vehicleClass||1);
 a.calculate.onclick=()=>{const table=frCatalog.tables.get($('#fr-catalog').value),v=frCatalogLookup(table?[table]:[],$('#fr-from').value,$('#fr-to').value,Number($('#fr-lookup-class').value),$('#fr-date').value);$('#fr-lookup-result').textContent=v?priceText(v.price,'EUR')+' · '+v.km+' km tarifarios · '+v.source.id+' (referencia, no validación de ruta).':'No hay una tarifa única para esa pareja, clase y fecha.'};
 const importFile=async(input,source,parse,save)=>{
  const file=input.files?.[0];if(!file)return;
  try{if(file.size>6000000)throw new Error('Archivo demasiado grande.');const bytes=await file.arrayBuffer();await frCheckBytes(bytes,source);let text=new TextDecoder().decode(bytes);if(text.includes('\uFFFD'))text=new TextDecoder('windows-1252').decode(bytes);const value=parse(text);save(value);if(typeof caches!=='undefined')try{const cache=await caches.open(FR_CACHE);await cache.put(source,new Response(text))}catch{}update()}catch(e){alert(e.message)}finally{input.value=''}
 };
 $('#fr-import').onchange=e=>{const source=FR_TARIFF_SOURCES.find(s=>s.id===$('#fr-catalog').value);if(source)importFile(e.currentTarget,source.url,text=>frParseTariffs(text,source),table=>frCatalog.tables.set(source.id,table))};
 $('#fr-import-stations').onchange=e=>importFile(e.currentTarget,FR_STATION_SOURCE,frParseStations,stations=>frCatalog.stations=stations);
 a.close.onclick=closeModal;update();
 $('#fr-catalog-status').textContent='Cargando catálogos…';
 await frLoadCatalog();if(state.trip?.id!==tripId||account.user?.id!==actor||!document.getElementById('fr-catalog')||!a.close.isConnected)return;update();if(frCatalog.errors.length)$('#fr-catalog-status').textContent+=' '+frCatalog.errors.join(' · ')+' · Si la descarga falla, importa los tres CSV originales.';
}
