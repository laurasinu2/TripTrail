const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const money = n => new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(Number(n||0));
const num = n => new Intl.NumberFormat('es-ES',{maximumFractionDigits:1}).format(Number(n||0));
const esc = s => String(s ?? '').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const dateFmt = d => d ? new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short',year:'numeric'}).format(new Date(d+'T12:00:00')) : 'Sin fecha';
const categories = ['Alojamiento','Gasolina','Supermercado','Restaurante','Actividad','Peaje','Parking','Ferry','Transporte','Compras','Otro'];
const stopTypes = ['Alojamiento','Restaurante','Supermercado','Actividad','Gasolinera','Parking','Mirador','Turismo','Ferry','Parada','Otro'];

const DB_NAME='triptrail-db', DB_VER=1;
let db, storageMode='idb';
const fallbackKey=name=>`triptrail-${name}-fallback`;
function fallbackAll(name){try{return JSON.parse(localStorage.getItem(fallbackKey(name))||'[]')}catch{return []}}
function fallbackSave(name,rows){localStorage.setItem(fallbackKey(name),JSON.stringify(rows))}
function openDB(){
  return new Promise((resolve)=>{
    if(!('indexedDB' in window)){storageMode='local';resolve(null);return}
    try{
      const r=indexedDB.open(DB_NAME,DB_VER);
      r.onupgradeneeded=()=>{
        const d=r.result;
        if(!d.objectStoreNames.contains('trips')) d.createObjectStore('trips',{keyPath:'id'});
        if(!d.objectStoreNames.contains('attachments')) d.createObjectStore('attachments',{keyPath:'id'});
      };
      r.onsuccess=()=>{db=r.result;storageMode='idb';resolve(db)};
      r.onerror=()=>{storageMode='local';resolve(null)};
      r.onblocked=()=>{storageMode='local';resolve(null)};
    }catch(e){storageMode='local';resolve(null)}
  });
}
function txStore(name,mode='readonly'){return db.transaction(name,mode).objectStore(name)}
function idbAll(name){if(storageMode==='local')return Promise.resolve(fallbackAll(name));return new Promise((res,rej)=>{const r=txStore(name).getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function idbGet(name,id){if(storageMode==='local')return Promise.resolve(fallbackAll(name).find(x=>x.id===id));return new Promise((res,rej)=>{const r=txStore(name).get(id);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function invalidateRoadRoute(t){if(t?.routeCache?.provider==='ors')t.routeLegCache=t.routeCache.legs||[];if(t)t.routeCache=null}
function sanitizeTripRoute(t){if(t?.routeCache&&(t.routeCache.provider==='here'||t.routeCache.tolls||t.routeCache.passes))invalidateRoadRoute(t);return t}
function idbPut(name,val){if(name==='trips')sanitizeTripRoute(val);if(storageMode==='local'){if(name==='attachments')return Promise.reject(new Error('Los adjuntos necesitan abrir TripTrail mediante http/https.'));const rows=fallbackAll(name),i=rows.findIndex(x=>x.id===val.id);if(i>=0)rows[i]=val;else rows.push(val);fallbackSave(name,rows);return Promise.resolve(val)}return new Promise((res,rej)=>{const r=txStore(name,'readwrite').put(val);r.onsuccess=()=>res(val);r.onerror=()=>rej(r.error)})}
function idbDel(name,id){if(storageMode==='local'){const rows=fallbackAll(name).filter(x=>x.id!==id);fallbackSave(name,rows);return Promise.resolve()}return new Promise((res,rej)=>{const r=txStore(name,'readwrite').delete(id);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}

const state={trips:[],trip:null,tab:'inicio',map:null,markers:[],polyline:null,pickerMap:null,pendingMapPick:null};
const prefs={
  get theme(){return localStorage.getItem('tt-theme')||'dark'},
  set theme(v){localStorage.setItem('tt-theme',v)},
  get currentTrip(){return localStorage.getItem('tt-current-trip')||''},
  set currentTrip(v){localStorage.setItem('tt-current-trip',v||'')},
  get nav(){return localStorage.getItem('tt-nav')||''},
  set nav(v){localStorage.setItem('tt-nav',v)}
};

document.documentElement.dataset.theme=prefs.theme;

function blankTrip(name='Nuevo viaje'){
  return {id:uid(),name,startDate:'',endDate:'',notes:'',currency:'EUR',budget:0,createdAt:Date.now(),updatedAt:Date.now(),
    car:{name:'Mi coche',fuel:'Gasolina',consumption:6.5,fuelPrice:1.65,tank:50},
    people:[{id:uid(),name:'Yo',share:100}], packingItems:[], packingContainers:[], stops:[], expenses:[], settlements:[], budgetByCategory:{}, attachmentIds:[]};
}
async function saveTrip(){if(!state.trip)return;sortStopsBySchedule(state.trip);state.trip.updatedAt=Date.now();await idbPut('trips',state.trip);const i=state.trips.findIndex(t=>t.id===state.trip.id);if(i>=0)state.trips[i]=structuredClone(state.trip);else state.trips.push(structuredClone(state.trip));}

function stopScheduleKey(stop){
  const date=stop?.date||'',time=stop?.time||'';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number(date.slice(0,4))<1||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return '';
  const timestamp=Date.parse(date+'T00:00:00Z');
  return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===date?date+'T'+time:'';
}
function compareStopSchedule(a,b){
  const firstDate=stopScheduleKey({date:a?.date,time:'00:00'}),secondDate=stopScheduleKey({date:b?.date,time:'00:00'});
  const dayOrder=firstDate&&secondDate?firstDate.localeCompare(secondDate):firstDate?-1:secondDate?1:0;
  if(dayOrder||!firstDate||!secondDate)return dayOrder;
  const first=stopScheduleKey(a),second=stopScheduleKey(b);
  return first&&second?first.localeCompare(second):first?-1:second?1:0;
}
function requireStopSchedule(date,time){
  if(!stopScheduleKey({date,time:'00:00'}))throw new Error('Selecciona una fecha v\u00e1lida para la parada.');
  if(time&&!stopScheduleKey({date,time}))throw new Error('Selecciona una hora v\u00e1lida o deja el campo vac\u00edo.');
}
function sortStopsBySchedule(trip){
  if(!trip?.stops?.length)return;
  const departure=trip.stops.findLast(stop=>stop.isDeparture===true&&stop.proposalId)||trip.stops.findLast(stop=>stop.isDeparture===true);
  if(departure){
    trip.stops.forEach(stop=>{if(stop!==departure&&stop.isDeparture)stop.isDeparture=false});
    departure.kmFromPrevious=0;departure.routeKmFromPrevious=0;departure.routeDurationFromPrevious=0;
  }
  const previous=new Map(trip.stops.map((stop,i)=>[stop.id,trip.stops[i-1]?.id]));
  const sorted=trip.stopOrder!=='manual'&&typeof automaticStopOrder==='function'?automaticStopOrder(trip.stops):[...trip.stops].sort((a,b)=>Number(b===departure)-Number(a===departure)||(trip.stopOrder==='manual'?0:compareStopSchedule(a,b)));
  if(sorted.every((stop,i)=>stop.id===trip.stops[i].id))return;
  migrateRouteFields(trip);
  trip.stops=sorted;invalidateRoadRoute(trip);
  trip.stops.forEach((stop,i)=>{
    delete stop.kmToNext;
    if(previous.get(stop.id)!==trip.stops[i-1]?.id){
      stop.kmFromPrevious=0;stop.routeKmFromPrevious=0;stop.routeDurationFromPrevious=0;
    }
  });
}

function daysBetween(t){if(!t.startDate||!t.endDate)return 0;return Math.max(1,Math.round((new Date(t.endDate)-new Date(t.startDate))/86400000)+1)}
function hav(a,b){if(!a||!b)return 0;const R=6371,toRad=x=>x*Math.PI/180;const dLat=toRad(b.lat-a.lat),dLon=toRad(b.lng-a.lng),la1=toRad(a.lat),la2=toRad(b.lat);const h=Math.sin(dLat/2)**2+Math.cos(la1)*Math.cos(la2)*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(h))}
function migrateRouteFields(t){
  if(!t?.stops?.length)return;
  // Compatibilidad con versiones anteriores: los km estaban guardados en la parada de salida.
  for(let i=0;i<t.stops.length-1;i++){
    const old=Number(t.stops[i].kmToNext||0), next=t.stops[i+1];
    if(old>0 && !Number(next.kmFromPrevious||0)) next.kmFromPrevious=old;
  }
}
function routeSignature(t=state.trip){return (t?.stops||[]).map(s=>`${Number(s.lat).toFixed(5)},${Number(s.lng).toFixed(5)}`).join('|')}
function legs(t=state.trip){
  migrateRouteFields(t);
  return t.stops.slice(1).map((to,i)=>{
    const from=t.stops[i], manual=Number(to.kmFromPrevious||0), routeFresh=t.routeCache?.signature===routeSignature(t), routed=routeFresh?Number(to.routeKmFromPrevious||0):0, straight=0;
    return {from,to,km:manual||routed||straight,durationSec:routeFresh?Number(to.routeDurationFromPrevious||0):0,source:manual?'manual':routed?'road':'approx'};
  });
}
function totalKm(t=state.trip){return legs(t).reduce((a,l)=>a+l.km,0)}
function fmtDuration(sec){sec=Math.round(Number(sec||0));if(!sec)return '';const h=Math.floor(sec/3600),m=Math.round((sec%3600)/60);return h?`${h} h ${m} min`:`${m} min`}
async function fetchRoadRoute(){throw new Error('El m\u00f3dulo de OpenRouteService no est\u00e1 disponible.')}

// Planning estimates only; never modify real expenses or request new route data.
// DOE reference: ~1% loss of MPG per 45.36 kg additional mass, roof-box losses vary with speed.
const FUEL_ROOF={none:{label:'Sin baca',kg:0,loss:[0,0,0]},bars:{label:'Barras de techo / baca vacía',kg:8,loss:[.01,.03,.07]},box:{label:'Cofre de techo',kg:20,loss:[.04,.10,.18]},cargo:{label:'Baca con carga / esquís / bicicletas',kg:35,loss:[.05,.14,.22]}};
const FUEL_TRUNK={empty:{label:'Vacío / equipaje mínimo',kg:0},light:{label:'Poco cargado',kg:20},medium:{label:'Medio lleno',kg:45},full:{label:'Lleno',kg:80},custom:{label:'Peso personalizado',kg:0}};
function fuelNonnegative(v,max=Infinity){const n=Number(v);return Number.isFinite(n)?Math.min(max,Math.max(0,n)):0}
function fuelOccupants(t){
 const people=(t.people||[]).filter(p=>!p.inactive),unique=[...new Map(people.map(p=>[p.accountId||p.id,p])).values()];
 const driver=unique.find(p=>p.id===t.car?.driverId)||null;
 return {people:unique,assigned:unique.length,driver};
}
function fuelConfig(car={}){
 return {roof:Object.hasOwn(FUEL_ROOF,car.roof)?car.roof:'none',trunk:Object.hasOwn(FUEL_TRUNK,car.trunk)?car.trunk:'empty',trunkKg:fuelNonnegative(car.trunkKg,500),personKg:car.personKg==null?75:Math.max(1,fuelNonnegative(car.personKg,200)),baseLoaded:car.baseLoaded===true,adjustSpeed:car.adjustSpeed===true};
}
function fuelSpeedFactor(speed){
 if(!Number.isFinite(speed)||speed<=0)return 1;
 if(speed<25)return 1.10;if(speed<45)return 1.04;if(speed<=85)return 1;if(speed<=105)return 1.05;return 1.12;
}
function estimateFuelFromLegs(t,rows){
 const car=t.car||{},cfg=fuelConfig(car),roster=fuelOccupants(t),occupants=Math.max(1,roster.assigned);
 const roof=FUEL_ROOF[cfg.roof],trunkKg=cfg.trunk==='custom'?cfg.trunkKg:FUEL_TRUNK[cfg.trunk].kg;
 const passengerKg=Math.max(0,occupants-1)*cfg.personKg,extraKg=passengerKg+trunkKg+roof.kg;
 const massLoss=cfg.baseLoaded?0:Math.min(.15,.01*extraKg/45.359237),massFactor=1/(1-massLoss);
 const base=fuelNonnegative(car.consumption),price=fuelNonnegative(car.fuelPrice),tank=fuelNonnegative(car.tank);
 const motorized=!['foot-walking','cycling-regular'].includes(t.tollOptions?.profile);
 let km=0,liters=0,baseLiters=0,speedKm=0,unknownLegs=0;
 const details=[];
 for(const leg of rows){
  const distance=fuelNonnegative(leg.km);if(!distance){unknownLegs++;continue}
  const sec=Number(leg.durationSec),speed=leg.source==='road'&&Number.isFinite(sec)&&sec>0?distance/(sec/3600):null;
  const usableSpeed=Number.isFinite(speed)&&speed>=3&&speed<=160;
  const band=usableSpeed?(speed<45?0:speed<90?1:2):1;
  const roofLoss=cfg.baseLoaded?0:roof.loss[band];
  const speedFactor=cfg.adjustSpeed&&usableSpeed?fuelSpeedFactor(speed):1;
  const rate=motorized?base*massFactor/(1-roofLoss)*speedFactor:0,amount=distance*rate/100;
  km+=distance;liters+=amount;baseLiters+=motorized?distance*base/100:0;if(usableSpeed)speedKm+=distance;
  details.push({km:distance,liters:amount,cost:amount*price,consumption:rate,speed:usableSpeed?speed:null});
 }
 const consumption=km?liters*100/km:motorized?base*massFactor/(1-(cfg.baseLoaded?0:roof.loss[1])):0;
 return {km,liters,cost:liters*price,consumption,base,baseLiters,extraLiters:liters-baseLiters,occupants,assigned:roster.assigned,driver:roster.driver,passengerKg,trunkKg,roofKg:roof.kg,extraKg,speedKm,unknownLegs,rangeKm:tank&&consumption?tank*100/consumption:null,tanks:tank?liters/tank:null,details};
}
function fuelEstimate(t=state.trip){return estimateFuelFromLegs(t,legs(t))}
function fuelSelectOptions(map,value){return Object.entries(map).map(([id,v])=>'<option value="'+id+'" '+(id===value?'selected':'')+'>'+esc(v.label)+'</option>').join('')}
function fuelSettingsHTML(t){
 const car=t.car||{},cfg=fuelConfig(car),roster=fuelOccupants(t);
 return '<fieldset class="fuel-settings-field"><legend>Carga y consumo realista</legend><div class="field"><label for="car-driver">Conductor de este coche</label><select id="car-driver"><option value="">Sin asignar</option>'+roster.people.map(p=>'<option value="'+esc(p.id)+'" '+(roster.driver?.id===p.id?'selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select><small class="muted" id="fuel-roster-note">'+roster.assigned+' personas asignadas · conductor incluido. Se actualiza con los viajeros del coche.</small></div><div class="form-grid"><div class="field"><label for="car-roof">Baca / techo</label><select id="car-roof">'+fuelSelectOptions(FUEL_ROOF,cfg.roof)+'</select></div><div class="field"><label for="car-trunk">Maletero</label><select id="car-trunk">'+fuelSelectOptions(FUEL_TRUNK,cfg.trunk)+'</select></div><div class="field" id="car-trunk-custom" '+(cfg.trunk==='custom'?'':'hidden')+'><label for="car-trunk-kg">Peso del equipaje (kg)</label><input id="car-trunk-kg" type="number" min="0" max="500" step="1" value="'+cfg.trunkKg+'"></div><div class="field"><label for="car-person-kg">Peso medio por pasajero (kg)</label><input id="car-person-kg" type="number" min="1" max="200" step="1" value="'+cfg.personKg+'"></div></div><label class="fuel-option"><input id="car-base-loaded" type="checkbox" '+(cfg.baseLoaded?'checked':'')+'> Mi consumo base ya incluye esta carga (no sumar otra vez)</label><label class="fuel-option"><input id="car-adjust-speed" type="checkbox" '+(cfg.adjustSpeed?'checked':'')+'> Ajustar también por velocidad media estimada de la ruta</label><p class="small muted">Consumo base: mixto, con conductor y sin carga extra. Pesos de maletero y techo orientativos, no límites de seguridad. <a href="https://www.fueleconomy.gov/feg/driveHabits.jsp" target="_blank" rel="noopener noreferrer">Referencia DOE</a>.</p><div id="fuel-live-estimate" class="fuel-live-estimate"></div></fieldset>';
}
function readFuelSettings(car={}){
 const read=(id,defaultValue)=>document.getElementById(id)?.value??defaultValue;
 const cfg=fuelConfig(car);
 return {...car,driverId:read('car-driver',car.driverId||'')||null,roof:read('car-roof',cfg.roof),trunk:read('car-trunk',cfg.trunk),trunkKg:fuelNonnegative(read('car-trunk-kg',cfg.trunkKg),500),personKg:Math.max(1,fuelNonnegative(read('car-person-kg',cfg.personKg),200)),baseLoaded:document.getElementById('car-base-loaded')?.checked??cfg.baseLoaded,adjustSpeed:document.getElementById('car-adjust-speed')?.checked??cfg.adjustSpeed};
}
function fuelDetailsHTML(f){
 return '<div class="fuel-breakdown"><strong>'+num(f.consumption)+' L/100 km ajustados</strong><small class="muted">Base '+num(f.base)+' L/100 km · '+f.occupants+' ocupantes'+(f.driver?' · Conductor: '+esc(f.driver.name):' · Conductor sin asignar')+'</small><small class="muted">Carga extra estimada: '+num(f.extraKg)+' kg'+(f.rangeKm?' · Autonomía teórica '+num(f.rangeKm)+' km':'')+'</small>'+(f.unknownLegs?'<small class="muted">Hay tramos sin distancia calculada; estimación parcial.</small>':'')+'</div>';
}
function bindFuelSettings(){
 const select=$('#car-driver'),preview=$('#fuel-live-estimate');if(!select||!preview)return;
 function previewUpdate(){
  const car=readFuelSettings({...state.trip.car,consumption:fuelNonnegative($('#car-cons').value),fuelPrice:fuelNonnegative($('#car-price').value),tank:fuelNonnegative($('#car-tank').value)});
  $('#car-trunk-custom').hidden=car.trunk!=='custom';
  const f=estimateFuelFromLegs({...state.trip,car},legs(state.trip));
  preview.innerHTML='<strong>'+num(f.liters)+' L · '+money(f.cost)+'</strong>'+fuelDetailsHTML(f);
 }
 for(const id of ['car-driver','car-roof','car-trunk','car-trunk-kg','car-person-kg','car-base-loaded','car-adjust-speed','car-cons','car-price','car-tank'])document.getElementById(id)?.addEventListener('input',previewUpdate);
 previewUpdate();
}

function spent(t=state.trip){return t.expenses.reduce((a,e)=>a+Number(e.amount||0),0)}
function categoryTotals(t=state.trip){const out={};categories.forEach(c=>out[c]=0);t.expenses.forEach(e=>out[e.category]=(out[e.category]||0)+Number(e.amount||0));return out}
function tripBudget(t=state.trip){const explicit=Number(t.budget||0);const cats=Object.values(t.budgetByCategory||{}).reduce((a,n)=>a+Number(n||0),0);return explicit||cats}
function nextStop(t=state.trip){if(!t.stops.length)return null;return (typeof clockFields==='function'?t.stops.filter(s=>s.immediateDeparture&&!s.done&&s.departureAnchor?.slice(0,10)===clockFields(new Date()).date).sort((a,b)=>b.departureAnchor.localeCompare(a.departureAnchor))[0]:null)||t.stops.find(s=>!s.done)||t.stops[t.stops.length-1]}
function normalizeShares(t=state.trip){const people=t.people.filter(p=>!p.inactive);let sum=people.reduce((a,p)=>a+Number(p.share||0),0);if(!sum){people.forEach(p=>p.share=100/people.length);return}people.forEach(p=>p.share=Number(p.share||0)/sum*100)}
function expensesForSharing(expenses){
  return expenses.map(expense=>{
    const copy=structuredClone(expense);
    delete copy.globalExpenseId;copy.wholeTrip=false;
    // Initial publishing keeps local photos in the original trip; shared bills can upload a new receipt.
    delete copy.receiptId;delete copy.receiptPath;
    return copy;
  });
}
function balancePeople(t=state.trip){
  const people=[...t.people];
  for(const expense of t.expenses)if(expense.payerName&&!people.some(p=>p.id===expense.paidBy))people.push({id:expense.paidBy,name:expense.payerName,share:0,inactive:true});
  return people;
}
function balances(t=state.trip){
  const bal=Object.fromEntries(balancePeople(t).map(p=>[p.id,0]));
  for(const e of t.expenses){
    const paid=Number(e.amount||0); if(!bal.hasOwnProperty(e.paidBy)) continue; bal[e.paidBy]+=paid;
    const participants=(e.shares?.length?e.shares:t.people.map(p=>({personId:p.id,percent:p.share}))).filter(x=>bal.hasOwnProperty(x.personId));
    const sum=participants.reduce((a,x)=>a+Number(x.percent||0),0)||100;
    participants.forEach(x=>bal[x.personId]-=Number.isInteger(x.amountCents)?x.amountCents/100:paid*(Number(x.percent||0)/sum));
  }
  for(const s of t.settlements||[]){if(bal.hasOwnProperty(s.from))bal[s.from]+=Number(s.amount||0);if(bal.hasOwnProperty(s.to))bal[s.to]-=Number(s.amount||0)}
  return bal;
}
function simplifyDebts(t=state.trip){
  const b=balances(t), creditors=[],debtors=[];
  Object.entries(b).forEach(([id,v])=>{if(v>.005)creditors.push({id,v});else if(v<-.005)debtors.push({id,v:-v})});
  creditors.sort((a,b)=>b.v-a.v);debtors.sort((a,b)=>b.v-a.v);const out=[];let i=0,j=0;
  while(i<debtors.length&&j<creditors.length){const a=Math.min(debtors[i].v,creditors[j].v);out.push({from:debtors[i].id,to:creditors[j].id,amount:a});debtors[i].v-=a;creditors[j].v-=a;if(debtors[i].v<.01)i++;if(creditors[j].v<.01)j++;}
  return out;
}
function personName(id){return state.trip&&balancePeople().find(p=>p.id===id)?.name||'—'}
function stopIcon(type){return ({Alojamiento:'🏠',Restaurante:'🍴',Supermercado:'🛒',Actividad:'🎟️',Gasolinera:'⛽',Parking:'🅿️',Mirador:'🏔️',Turismo:'📍',Ferry:'⛴️',Parada:'🚩',Otro:'•'})[type]||'📍'}

function destroyMainMap(){
  const m=state.map;
  state.map=null;state.markers=[];state.polyline=null;
  if(!m)return;
  try{
    // Leaflet lanza errores internos si intentamos quitar un mapa cuyo nodo ya fue reemplazado.
    // Solo hacemos remove() mientras el contenedor sigue conectado al DOM.
    if(m._container?.isConnected){m.off();m.remove()}
  }catch(err){console.warn('No se pudo limpiar el mapa anterior',err)}
}
function destroyPickerMap(){
  const m=state.pickerMap;state.pickerMap=null;
  if(!m)return;
  try{if(m._container?.isConnected){m.off();m.remove()}}catch(err){console.warn('No se pudo limpiar el selector de mapa',err)}
}

function render(){
  sortStopsBySchedule(state.trip);
  destroyMainMap();
  if(!state.trip){renderTrips();return}
  $('#app').innerHTML=`<div class="app-shell">${topbar()}${hero()}${tabs()}<main id="panel">${panel()}</main>${bottomNav()}<button class="fab" title="Añadir" onclick="window.tt.quickAdd()">＋</button></div>`;
  bindCommon();
  if(state.tab==='ruta') setTimeout(initMap,0);
}
function topbar(){return `<header class="topbar"><div class="brand"><div class="logo"><img src="assets/logo/logo.png" alt="TripTrail"></div><div><div>TripTrail</div><div class="small muted desktop-label">Roadtrips · rutas · gastos</div></div></div><div class="top-actions"><button class="btn ghost" data-act="trips">← <span class="desktop-label">Mis viajes</span></button><button class="icon-btn" data-act="theme">${prefs.theme==='dark'?'☀️':'🌙'}</button><button class="icon-btn" data-act="settings">⚙️</button></div></header>`}
function hero(){const t=state.trip,b=tripBudget(t),s=spent(t),f=fuelEstimate(t),pct=b?Math.min(100,s/b*100):0;return `<section class="hero"><div class="card trip-hero"><div><div class="eyebrow">${t.startDate&&t.endDate?`${dateFmt(t.startDate)} → ${dateFmt(t.endDate)}`:'Roadtrip'}</div><h1>${esc(t.name)}</h1><div class="row wrap"><span class="pill">${daysBetween(t)||'—'} días</span><span class="pill">${num(f.km)} km</span><span class="pill">${t.stops.length} paradas</span><span class="pill">${t.people.filter(p=>!p.inactive).length} viajeros</span></div></div><div class="metrics"><div class="metric"><strong>${money(s)}</strong><span>Gastado</span></div><div class="metric"><strong>${money(b)}</strong><span>Presupuesto</span></div><div class="metric"><strong>${num(f.liters)} L</strong><span>Combustible est.</span></div><div class="metric"><strong>${money(f.cost)}</strong><span>Coste combustible est.</span></div>${typeof ttTollMetricHTML==='function'?ttTollMetricHTML(t):''}</div></div><div class="card progress-card"><div class="progress-head"><div><div class="eyebrow">Presupuesto</div><div class="money">${b?Math.round(pct):0}%</div></div><div style="text-align:right"><strong>${money(s)}</strong><div class="small muted">de ${money(b)}</div></div></div><div class="progress"><span style="width:${pct}%"></span></div><div class="stat-grid"><div class="stat-box"><span class="small muted">Disponible</span><strong>${money(Math.max(0,b-s))}</strong></div><div class="stat-box"><span class="small muted">Coste/día</span><strong>${money(daysBetween(t)?s/daysBetween(t):0)}</strong></div></div></div></section>`}
function tabs(){const arr=[['inicio','Inicio'],['ruta','Ruta'],['itinerario','Día a día'],['gastos','Gastos'],['balance','Balance'],['stats','Estadísticas'],['equipaje','Equipaje']];return `<nav class="tabs">${arr.map(([id,l])=>`<button class="tab-btn ${state.tab===id?'active':''}" data-tab="${id}">${l}</button>`).join('')}</nav>`}
function bottomNav(){const arr=[['inicio','⌂','Inicio'],['ruta','🗺️','Ruta'],['itinerario','◷','Días'],['gastos','€','Gastos'],['balance','⇄','Balance']];arr.push(['stats','\u25a5','Estad\u00edsticas'],['equipaje','\u25a3','Equipaje']);return `<nav class="bottom-nav">${arr.map(([id,ic,l])=>`<button class="${state.tab===id?'active':''}" data-tab="${id}"><span class="ico">${ic}</span>${l}</button>`).join('')}</nav>`}
function panel(){return ({inicio:homePanel,ruta:routePanel,itinerario:itineraryPanel,gastos:expensesPanel,balance:balancePanel,stats:statsPanel,equipaje:typeof packingPanel==='function'?packingPanel:homePanel})[state.tab]?.()||homePanel()}
function homePanel(){const t=state.trip,n=nextStop(t),leg=n?legs(t).find(x=>x.to.id===n.id):null;return `<div class="grid-2"><section class="card card-pad next-card"><div class="section-title"><div><div class="eyebrow">Siguiente parada</div><h2>${n?`${stopDisplayIcon(n)} ${esc(n.name)}`:'Añade tu primera parada'}</h2><p>${n?esc(n.address||`${n.lat?.toFixed?.(5)||''}, ${n.lng?.toFixed?.(5)||''}`):'Crea el recorrido y luego podrás abrirlo en tu navegador favorito.'}</p></div></div>${n?`<div class="row wrap"><span class="pill">${leg?num(leg.km):'—'} km desde anterior</span>${n.date?`<span class="pill">${dateFmt(n.date)}</span>`:''}</div><div style="height:14px"></div><button class="btn primary" data-act="navigate" data-id="${n.id}">▶ Iniciar trayecto</button>`:`<button class="btn primary" data-act="add-stop">＋ Añadir parada</button>`}</section><section class="card card-pad"><div class="section-title"><div><div class="eyebrow">Resumen</div><h2>Viaje de un vistazo</h2></div></div><div class="stat-grid"><div class="stat-box"><span class="small muted">Ruta</span><strong>${num(totalKm(t))} km</strong></div><div class="stat-box"><span class="small muted">Gastos</span><strong>${t.expenses.length}</strong></div><div class="stat-box"><span class="small muted">Adjuntos</span><strong>${t.attachmentIds?.length||0}</strong></div><div class="stat-box"><span class="small muted">Balance</span><strong>${simplifyDebts(t).length} pagos</strong></div>${typeof ttTollMetricHTML==='function'?ttTollMetricHTML(t,'stat-box'):''}</div></section></div><div style="height:16px"></div><section class="card card-pad"><div class="section-title"><div><h2>Próximas paradas</h2><p>El orden de esta lista define la ruta.</p></div><button class="btn" data-act="add-stop">＋ Parada</button></div>${stopList(t.stops.slice(0,5))}</section>`}
function stopCard(s){const realIdx=state.trip.stops.findIndex(x=>x.id===s.id),prev=state.trip.stops[realIdx-1],leg=prev?legs(state.trip).find(x=>x.to.id===s.id):null;return `<article class="item stop-item"><div class="stop-num">${realIdx+1}</div><div><h4>${stopDisplayIcon(s)} ${esc(s.name)}</h4><div class="stop-meta">${s.isDeparture?'<span class="pill">Salida</span>':''}<span>${esc(s.type)}</span>${s.date?`<span>${dateFmt(s.date)}${s.time?' - '+esc(s.time):''}</span>`:''}${leg?`<span class="leg-distance">↳ ${num(leg.km)} km desde ${esc(prev.name)}${leg.durationSec?` · ${fmtDuration(leg.durationSec)}`:''}${leg.source==='manual'?' · manual':leg.source==='road'?' · carretera':' · aprox.'}</span>`:'<span>Punto de salida</span>'}</div>${s.notes?`<div class="small muted" style="margin-top:7px">${esc(s.notes)}</div>`:''}</div><div class="item-actions">${stopLinksHTML(s)}<button class="mini-btn" data-act="nav-stop" data-id="${s.id}" title="Navegar" aria-label="Navegar">▶</button>${state.trip.stops.some(stopScheduleKey)?'':`<button class="mini-btn" data-act="up-stop" data-id="${s.id}" title="Subir parada" aria-label="Subir parada">↑</button><button class="mini-btn" data-act="down-stop" data-id="${s.id}" title="Bajar parada" aria-label="Bajar parada">↓</button>`}<button class="mini-btn" data-act="edit-stop" data-id="${s.id}" title="Editar parada" aria-label="Editar parada">✎</button></div></article>`}
function stopList(stops){if(!stops.length)return `<div class="empty"><strong>Todavía no hay paradas</strong>Toca “Añadir parada” y elige búsqueda, mapa, ubicación o coordenadas.</div>`;return `<div class="list">${stops.map(stopCard).join('')}</div>`}
function routePanel(){const c=state.trip.routeCache,sig=routeSignature(state.trip),fresh=c?.signature===sig;return `<div class="grid-2"><section class="card map-card"><div id="map"></div><div id="routeStatus" class="route-status ${fresh?'ok':''}">${state.trip.stops.length<2?'Añade al menos 2 paradas.':fresh?`Ruta por carretera · ${num(c.distanceKm)} km · ${fmtDuration(c.durationSec)}`:'Calculando ruta por carretera…'}</div></section><section class="card card-pad"><div class="section-title route-heading"><div><h2>Ruta</h2><p>Cada distancia pertenece al tramo desde la parada anterior.</p></div><div class="row wrap route-actions"><button class="btn" data-act="recalc-route">↻ Carreteras</button>${state.trip.stops.some(stopScheduleKey)?'':`<button class="btn" data-act="optimize">⚡ Optimizar</button>`}<button class="btn primary" data-act="add-stop" aria-label="A\u00f1adir parada" title="A\u00f1adir parada">＋</button></div></div><div id="routeStops">${stopList(state.trip.stops)}</div></section></div>`}
function itineraryPanel(){const t=state.trip,dates=[];if(t.startDate&&t.endDate){let d=new Date(t.startDate+'T12:00:00'),e=new Date(t.endDate+'T12:00:00');while(d<=e&&dates.length<60){dates.push(d.toISOString().slice(0,10));d.setDate(d.getDate()+1)}}const grouped=dates.length?dates:[...new Set(t.stops.map(s=>s.date).filter(Boolean))];return `<section class="card card-pad"><div class="section-title"><div><h2>Día a día</h2><p>Las paradas con fecha aparecen automáticamente en su jornada.</p></div><button class="btn primary" data-act="add-stop">＋ Añadir</button></div>${grouped.length?grouped.map((d,i)=>{const ss=typeof plannerActive==='function'&&plannerActive(t)?t.stops.filter(s=>plannerDay(s)===d):t.stops.filter(s=>s.date===d).sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99'));return `<div class="item" style="margin-bottom:12px"><div class="section-title"><div><div class="eyebrow">Día ${i+1}</div><h3>${dateFmt(d)}</h3></div></div>${ss.length?`<div class="timeline">${ss.map(s=>`<div class="timeline-event"><div class="time">${esc(s.time||'Sin hora')}</div><strong>${stopDisplayIcon(s)} ${esc(s.name)}</strong><div class="small muted">${esc(s.address||s.type)}</div>${stopLinksHTML(s)}</div>`).join('')}</div>`:`<div class="small muted">Sin planes todavía.</div>`}</div>`}).join(''):`<div class="empty"><strong>Define las fechas del viaje</strong>Después podrás organizar automáticamente las paradas por día.</div>`}</section>`}
function expensesPanel(){const t=state.trip;return `<div class="grid-2"><section class="card card-pad"><div class="section-title"><div><h2>Gastos</h2><p>Registra quién paga y el reparto de cada gasto.</p></div><button class="btn primary" data-act="add-expense">＋ Gasto</button></div>${t.expenses.length?`<div class="list">${[...t.expenses].reverse().map(e=>`<article class="item expense-row"><div><strong><span class="category-dot"></span> ${esc(e.title)}</strong><div class="small muted">${esc(e.category)} · pagó ${esc(personName(e.paidBy))}${e.date?' · '+dateFmt(e.date):''}</div></div><div style="text-align:right"><div class="amount">${money(e.amount)}</div>${e.globalTotal?`<div class="small muted">Parte del coche; total ${money(e.globalTotal)}</div>`:''}<button class="mini-btn" data-act="view-expense" data-id="${e.id}">${e.receiptPath||e.receiptId?'Ver gasto y recibo':'Ver reparto'}</button> <button class="mini-btn" data-act="edit-expense" data-id="${e.id}">Editar</button></div></article>`).join('')}</div>`:`<div class="empty"><strong>Sin gastos</strong>Añade supermercado, gasolina, restaurantes, actividades y cualquier otro coste.</div>`}</section><section class="card card-pad"><div class="section-title"><div><h2>Presupuesto</h2><p>Previsto por categoría.</p></div><button class="btn" data-act="budget">Editar</button></div>${budgetBars()}</section></div>`}
function budgetBars(){const t=state.trip,ct=categoryTotals(t),max=Math.max(1,...categories.map(c=>Math.max(Number(t.budgetByCategory?.[c]||0),ct[c]||0)));return `<div class="chart-bars">${categories.map(c=>{const b=Number(t.budgetByCategory?.[c]||0),r=ct[c]||0;return `<div class="bar-row"><span class="small">${esc(c)}</span><div><div class="bar-track"><div class="bar-fill" style="width:${r/max*100}%"></div></div><div class="small muted">${money(r)} / ${money(b)}</div></div><strong class="small">${b?Math.round(r/b*100):0}%</strong></div>`}).join('')}</div>`}
function balancePanel(){const b=balances(),debts=simplifyDebts();return `<div class="grid-2"><section class="card card-pad"><div class="section-title"><div><h2>Balance</h2><p>Lo que cada persona ha adelantado frente a lo que le correspondía pagar.</p></div></div><div class="list">${balancePeople().map(p=>`<div class="item balance-person"><div><strong>${esc(p.name)}</strong><div class="small muted">${p.inactive?'Historial / pagador compartido':`Reparto base ${num(p.share)}%`}</div></div><strong class="${b[p.id]>=0?'balance-positive':'balance-negative'}">${b[p.id]>=0?'+':''}${money(b[p.id])}</strong></div>`).join('')}</div></section><section class="card card-pad"><div class="section-title"><div><h2>Para quedar a cero</h2><p>Pagos simplificados.</p></div></div>${debts.length?`<div class="list">${debts.map(d=>`<article class="item"><div class="small muted">${esc(personName(d.from))} paga a ${esc(personName(d.to))}</div><div class="money" style="font-size:1.8rem;margin:5px 0">${money(d.amount)}</div><button class="btn" data-act="settle" data-from="${d.from}" data-to="${d.to}" data-amount="${d.amount}">Marcar como pagado</button></article>`).join('')}</div>`:`<div class="empty"><strong>Todo cuadrado</strong>No hay pagos pendientes.</div>`}</section></div>`}
function statsPanel(){const t=state.trip,ct=categoryTotals(t),f=fuelEstimate(t),b=tripBudget(t),s=spent(t);return `<div class="grid-3"><section class="card card-pad"><div class="eyebrow">Coste total</div><div class="money">${money(s)}</div><div class="small muted">${money(daysBetween(t)?s/daysBetween(t):0)} por día</div></section><section class="card card-pad"><div class="eyebrow">Carretera</div><div class="money">${num(f.km)} km</div><div class="small muted">${num(f.liters)} L · ${money(f.cost)} estimados</div>${fuelDetailsHTML(f)}</section><section class="card card-pad"><div class="eyebrow">Presupuesto</div><div class="money">${b?Math.round(s/b*100):0}%</div><div class="small muted">${money(Math.max(0,b-s))} disponible</div></section></div><div style="height:16px"></div><section class="card card-pad"><div class="section-title"><div><h2>Gasto por categoría</h2><p>Comparativa del gasto real.</p></div><button class="btn" data-act="print">Exportar PDF</button></div>${statsBars(ct)}</section>`}
function statsBars(ct){const max=Math.max(1,...Object.values(ct));return `<div class="chart-bars">${categories.filter(c=>ct[c]>0).map(c=>`<div class="bar-row"><span>${esc(c)}</span><div class="bar-track"><div class="bar-fill" style="width:${ct[c]/max*100}%"></div></div><strong>${money(ct[c])}</strong></div>`).join('')||'<div class="empty"><strong>No hay datos</strong>Añade gastos para ver estadísticas.</div>'}</div>`}

function renderTrips(){
  destroyMainMap();
  const trips=[...state.trips].sort((a,b)=>b.updatedAt-a.updatedAt);
  $('#app').innerHTML=`<div class="app-shell"><header class="topbar"><div class="brand"><div class="logo"><img src="assets/logo/logo.png" alt="TripTrail"></div><div><div>TripTrail</div><div class="small muted">Tus roadtrips, solo en este dispositivo</div></div></div><div class="top-actions"><button class="btn ghost" data-act="import">Importar</button><button class="icon-btn" data-act="theme">${prefs.theme==='dark'?'☀️':'🌙'}</button></div></header><section class="trip-hero card" style="margin-bottom:16px"><div><div class="eyebrow">Local-first · sin cuenta</div><h1>¿Dónde vamos?</h1><p class="muted">Diseña el viaje, controla la ruta y reparte todos los gastos.</p></div><div><button class="btn primary" data-act="new-trip">＋ Nuevo viaje</button></div></section><section><div class="section-title"><div><h2>Mis viajes</h2><p>${trips.length} guardados en este dispositivo</p></div></div>${trips.length?`<div class="trip-grid">${trips.map(t=>`<article class="card trip-card"><div><div class="eyebrow">${t.startDate?dateFmt(t.startDate):'Sin fecha'}</div><h3>${esc(t.name)}</h3><div class="row wrap"><span class="pill">${daysBetween(t)||'—'} días</span><span class="pill">${t.stops.length} paradas</span><span class="pill">${money(spent(t))}</span></div></div><div><button class="btn primary go" data-act="open-trip" data-id="${t.id}">Abrir viaje</button><div class="row" style="margin-top:8px"><button class="mini-btn grow" data-act="duplicate-trip" data-id="${t.id}">Duplicar</button><button class="mini-btn" data-act="delete-trip" data-id="${t.id}">Eliminar</button></div></div></article>`).join('')}</div>`:`<div class="empty"><strong>Aún no hay viajes</strong>Crea el primero y empieza por las paradas.</div>`}</section></div>`;
  bindCommon();
}

function bindCommon(){
  $$('[data-tab]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.tab;render()});
  $$('[data-act]').forEach(b=>b.onclick=e=>handleAction(e.currentTarget.dataset));
}
async function handleAction(d){
  const a=d.act;
  if(a==='theme'){prefs.theme=prefs.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=prefs.theme;render();return}
  if(a==='trips'){state.trip=null;prefs.currentTrip='';render();return}
  if(a==='new-trip') return openTripModal();
  if(a==='open-trip'){state.trip=structuredClone(state.trips.find(t=>t.id===d.id));migrateRouteFields(state.trip);if(typeof routePlanPreferred==='function')routePlanPreferred(state.trip);prefs.currentTrip=d.id;state.tab='inicio';render();return}
  if(a==='duplicate-trip'){const src=state.trips.find(t=>t.id===d.id),copy=structuredClone(src);copy.id=uid();copy.name+=' (copia)';copy.createdAt=copy.updatedAt=Date.now();await idbPut('trips',copy);state.trips.push(copy);renderTrips();return}
  if(a==='delete-trip'){if(confirm('¿Eliminar este viaje? Los adjuntos asociados no se recuperarán.')){const t=state.trips.find(x=>x.id===d.id);for(const id of t.attachmentIds||[])await idbDel('attachments',id);await idbDel('trips',d.id);state.trips=state.trips.filter(x=>x.id!==d.id);renderTrips()}return}
  if(a==='settings') return openSettings();
  if(a==='add-stop') return openStopModal();
  if(a==='edit-stop') return openStopModal(state.trip.stops.find(s=>s.id===d.id));
  if(a==='up-stop'||a==='down-stop'){if(state.trip.stopOrder!=='manual'&&state.trip.stops.some(stopScheduleKey))return alert('El orden depende del d\u00eda y la hora. Edita el horario para cambiarlo.');const i=state.trip.stops.findIndex(s=>s.id===d.id),j=a==='up-stop'?i-1:i+1;if(j>=0&&j<state.trip.stops.length){[state.trip.stops[i],state.trip.stops[j]]=[state.trip.stops[j],state.trip.stops[i]];invalidateRoadRoute(state.trip);state.trip.stops.forEach((s,k)=>{if(k===0){s.routeKmFromPrevious=0;s.routeDurationFromPrevious=0}});await saveTrip();render()}return}
  if(a==='nav-stop'||a==='navigate') return openNavigation(state.trip.stops.find(s=>s.id===d.id));
  if(a==='recalc-route'){await recalculateRoadRoute(true);return}
  if(a==='optimize') return previewOptimize();
  if(a==='add-expense') return openExpenseModal();
  if(a==='edit-expense') return openExpenseModal(state.trip.expenses.find(e=>e.id===d.id));
  if(a==='budget') return openBudget();
  if(a==='settle'){state.trip.settlements.push({id:uid(),from:d.from,to:d.to,amount:Number(d.amount),date:new Date().toISOString().slice(0,10)});await saveTrip();render();return}
  if(a==='print'){window.print();return}
  if(a==='import'){$('#importInput').click();return}
}
window.tt={quickAdd(){showChoice('Añadir al viaje',[['Parada','Crear una ubicación o actividad',()=>openStopModal()],['Gasto','Registrar un pago',()=>openExpenseModal()],['Ajustes','Personas, coche y exportación',()=>openSettings()]])}};

function modal(title,html,actions=[],eyebrow='TripTrail'){
  destroyPickerMap();
  $('#modalTitle').textContent=title;$('#modalEyebrow').textContent=eyebrow;$('#modalBody').innerHTML=html;$('#modalActions').innerHTML=actions.map(a=>`<button type="button" class="btn ${a.class||''}" data-modal-action="${a.id}">${a.label}</button>`).join('');$('#modal').showModal();
  return Object.fromEntries(actions.map(a=>[a.id,$(`[data-modal-action="${a.id}"]`)]));
}
function closeModal(){cancelPlaceSearch();destroyPickerMap();if($('#modal').open)$('#modal').close()}
function showChoice(title,choices){const acts=modal(title,choices.map((c,i)=>`<button type="button" class="item" style="display:block;width:100%;text-align:left;margin-bottom:6px" data-choice="${i}"><strong>${esc(c[0])}</strong><div class="small muted">${esc(c[1])}</div></button>`).join(''),[]);$$('[data-choice]').forEach(b=>b.onclick=()=>{const fn=choices[Number(b.dataset.choice)][2];closeModal();fn()})}

function openTripModal(){const a=modal('Crear viaje',`<div class="field"><label>Nombre</label><input id="t-name" placeholder="Ej. Dolomitas 2027" autofocus></div><div class="form-grid"><div class="field"><label>Inicio</label><input id="t-start" type="date"></div><div class="field"><label>Fin</label><input id="t-end" type="date"></div></div><div class="field"><label>Presupuesto total opcional</label><input id="t-budget" type="number" min="0" step="0.01" placeholder="0"></div>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'Crear viaje',class:'primary'}],'Nuevo roadtrip');a.cancel.onclick=closeModal;a.save.onclick=async()=>{const t=blankTrip($('#t-name').value.trim()||'Nuevo viaje');t.startDate=$('#t-start').value;t.endDate=$('#t-end').value;t.budget=Number($('#t-budget').value||0);await idbPut('trips',t);state.trips.push(t);state.trip=structuredClone(t);prefs.currentTrip=t.id;closeModal();render()}}


const stopEmojiOptions=['📍','🚩','🏘️','🏠','🏨','🏕️','🛏️','🍴','🍕','🍔','☕','🥐','🛒','⛽','🔌','🅿️','🚗','🚐','🚆','⛴️','✈️','🏔️','⛰️','🥾','🧗','🎿','🏂','🚴','🌲','🌳','🌊','🏖️','🏞️','💧','🌅','📸','🏰','🏛️','⛪','🎟️','🎡','🎢','🎭','🎵','🛍️','🧺','🚻','🚿','💊','🏥','⭐','❤️','🎉'];
function validStopEmoji(value){return typeof value==='string'&&stopEmojiOptions.includes(value)?value:''}
function stopDisplayIcon(stop){return validStopEmoji(stop?.emoji)||stopIcon(stop?.type)}
function stopEmojiField(stop={}){
 const chosen=validStopEmoji(stop.emoji);
 return '<details class="stop-emoji-picker"><summary><span>Icono de la parada</span><span id="s-emoji-preview">'+esc(stopDisplayIcon(stop))+'</span></summary><input type="hidden" id="s-emoji" value="'+esc(chosen)+'"><div class="stop-emoji-grid"><button type="button" class="mini-btn stop-emoji-auto" data-stop-emoji="" aria-pressed="'+String(!chosen)+'">Automático</button>'+stopEmojiOptions.map(emoji=>'<button type="button" class="mini-btn" data-stop-emoji="'+esc(emoji)+'" aria-label="Icono '+esc(emoji)+'" aria-pressed="'+String(emoji===chosen)+'">'+esc(emoji)+'</button>').join('')+'</div></details>';
}
function bindStopEmoji(){
 const field=document.querySelector('#s-emoji'),picker=field?.closest('.stop-emoji-picker'),type=document.querySelector('#s-type'),preview=document.querySelector('#s-emoji-preview');
 if(!picker||!type||!preview)return;
 const update=()=>{preview.textContent=validStopEmoji(field.value)||stopIcon(type.value);for(const button of picker.querySelectorAll('[data-stop-emoji]'))button.setAttribute('aria-pressed',String(button.dataset.stopEmoji===field.value))};
 for(const button of picker.querySelectorAll('[data-stop-emoji]'))button.onclick=()=>{field.value=validStopEmoji(button.dataset.stopEmoji);update();picker.open=false;picker.querySelector('summary')?.focus()};
 type.addEventListener('change',update);update();
}
function collectStopEmoji(){return validStopEmoji(document.querySelector('#s-emoji')?.value)}
function stopMarkerContent(stop,badge){
 const label=badge==='?'?'?':String(Number.isInteger(badge)&&badge>0?badge:'?');
 return '<span class="stop-marker-emoji">'+esc(stopDisplayIcon(stop))+'</span><span class="stop-marker-badge">'+esc(label)+'</span>';
}

// Optional external links, stored with the stop/proposal JSON. Never render executable URL schemes.
const STOP_LINK_FIELDS=[
 {key:'placeUrl',id:'s-place-url',label:'Enlace del lugar',button:'Ver lugar',icon:'📍',placeholder:'Google Maps, web oficial…'},
 {key:'ticketsUrl',id:'s-tickets-url',label:'Enlace de compra de entradas',button:'Entradas',icon:'🎟️',placeholder:'Web de venta de entradas…'},
 {key:'activityUrl',id:'s-activity-url',label:'Enlace de excursión o actividad',button:'Actividad',icon:'🥾',placeholder:'Ruta, excursión, Wikiloc…'}
];
function safeStopUrl(value){
 if(typeof value!=='string')return '';
 const raw=value.trim();
 if(!raw||raw.length>2048||/[\u0000-\u001f\u007f]/.test(raw)||!/^https?:\/\//i.test(raw))return '';
 try{const u=new URL(raw);return (u.protocol==='https:'||u.protocol==='http:')&&u.hostname&&!u.username&&!u.password?u.href:''}catch{return ''}
}
function stopLinkFields(stop={}){
 return '<fieldset class="stop-link-fields"><legend>Enlaces (opcionales)</legend>'+STOP_LINK_FIELDS.map(f=>'<div class="field"><label for="'+f.id+'">'+f.icon+' '+f.label+'</label><input id="'+f.id+'" type="text" inputmode="url" autocomplete="off" maxlength="2048" placeholder="'+esc(f.placeholder)+'" value="'+esc(typeof stop[f.key]==='string'?stop[f.key]:'')+'"></div>').join('')+'<p class="small muted">Pega una dirección web http:// o https://. Puedes dejar cualquier enlace vacío.</p></fieldset>';
}
function collectStopLinks(validate=true){
 const fields={};
 for(const f of STOP_LINK_FIELDS){
  const raw=(document.getElementById(f.id)?.value||'').trim();
  if(!validate){fields[f.key]=raw;continue}
  const url=safeStopUrl(raw);
  if(raw&&!url)throw new Error(f.label+': introduce una dirección web HTTP o HTTPS válida.');
  fields[f.key]=url;
 }
 return fields;
}
function stopLinkIcon(key){
 const paths={
  placeUrl:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  ticketsUrl:'<path d="M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4V5Z"/><path d="M14 5v3m0 3v2m0 3v3"/>',
  activityUrl:'<path d="m2 19 7-12 4 7 3-5 6 10H2Z"/><path d="m7 11 2 2 2-2"/>'
 };
 return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+(paths[key]||'')+'</svg>';
}
function stopLinksHTML(stop={}){
 const links=STOP_LINK_FIELDS.map(f=>{
  const url=safeStopUrl(stop[f.key]);if(!url)return '';
  return '<a class="stop-external-link" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer" title="'+esc(f.label)+'" aria-label="'+esc(f.label)+'">'+stopLinkIcon(f.key)+'</a>';
 }).filter(Boolean);
 return links.length?'<div class="stop-external-links" aria-label="Enlaces de la parada">'+links.join('')+'</div>':'';
}

function stopForm(s={}){const existingIdx=state.trip?.stops?.findIndex(x=>x.id===s.id)??-1,hasPrev=!s.isDeparture&&(existingIdx>0||(!s.id&&state.trip?.stops?.length>0));return `<div class="field"><label>Nombre</label><input id="s-name" value="${esc(s.name||'')}" placeholder="Lago di Braies"></div>${stopEmojiField(s)}<label class="check-row"><input id="s-departure" type="checkbox" ${s.isDeparture?'checked':''}> Punto de salida: comenzar el viaje desde aqu\u00ed</label><div class="form-grid"><div class="field"><label>Tipo</label><select id="s-type">${stopTypes.map(x=>`<option ${s.type===x?'selected':''}>${x}</option>`).join('')}</select></div><div class="field"><label>Fecha</label><input id="s-date" type="date" required value="${esc(s.date||'')}"></div></div><div class="form-grid"><div class="field"><label>Hora (opcional)</label><input id="s-time" type="time" value="${esc(s.time||'')}"></div><div class="field"><label>Km desde la parada anterior</label><input id="s-km" type="number" min="0" step="0.1" value="${s.kmFromPrevious||''}" placeholder="Automático por carretera" ${hasPrev?'':'disabled'}><div class="small muted">${hasPrev?'Déjalo vacío para usar la distancia calculada por carretera.':'La primera parada es el punto de salida.'}</div></div></div><div class="field"><label>Dirección / descripción</label><input id="s-address" value="${esc(s.address||'')}" placeholder="Dirección o nombre del lugar"></div><div class="row wrap"><button type="button" class="btn" id="searchPlace">🔎 Buscar</button><button type="button" class="btn" id="pickMap">🗺️ Elegir en mapa</button><button type="button" class="btn" id="reversePlace">Direcci&oacute;n del punto</button><button type="button" class="btn" id="myLoc">◎ Mi ubicación</button></div><div style="height:12px"></div><div class="form-grid"><div class="field"><label>Latitud</label><input id="s-lat" data-osm-type="${esc(s.osm_type||'')}" data-osm-id="${esc(s.osm_id||'')}" data-osm-lat="${s.lat??''}" data-osm-lng="${s.lng??''}" type="number" step="any" value="${s.lat??''}"></div><div class="field"><label>Longitud</label><input id="s-lng" type="number" step="any" value="${s.lng??''}"></div></div><div id="searchResults"></div><div class="field"><label>Notas</label><textarea id="s-notes" placeholder="Reserva, parking, horario, ideas...">${esc(s.notes||'')}</textarea></div>${stopLinkFields(s)}`}
function openStopModal(stop=null){const isEdit=!!stop&&state.trip.stops.some(x=>x.id===stop.id),a=modal(isEdit?'Editar parada':'Añadir parada',stopForm(stop||{}),[{id:'delete',label:'Eliminar',class:'danger'},{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}],isEdit?'Ruta':'Nueva parada');$('#modal').dataset.editStopId=isEdit?stop.id:'';if(!isEdit)a.delete.style.display='none';a.cancel.onclick=closeModal;a.delete.onclick=async()=>{if(confirm('¿Eliminar esta parada?')){state.trip.stops=state.trip.stops.filter(x=>x.id!==stop.id);invalidateRoadRoute(state.trip);await saveTrip();closeModal();render()}};a.save.onclick=async()=>{const lat=Number($('#s-lat').value),lng=Number($('#s-lng').value);if(!$('#s-name').value.trim())return alert('Pon un nombre a la parada.');if(!Number.isFinite(lat)||!Number.isFinite(lng))return alert('Necesito latitud y longitud. Usa Buscar, Mapa, Mi ubicación o escríbelas.');requireStopSchedule($('#s-date').value,$('#s-time').value);const oldLat=Number(stop?.lat),oldLng=Number(stop?.lng);const obj={...stopOSMIdentity(),...collectStopLinks(),emoji:collectStopEmoji(),...(typeof collectStopTiming==='function'?collectStopTiming():{}),id:stop?.id||uid(),insertAfter:stop?.insertAfter||null,isDeparture:$('#s-departure').checked===true,name:$('#s-name').value.trim(),type:$('#s-type').value,date:$('#s-date').value,time:$('#s-time').value,address:$('#s-address').value.trim(),lat,lng,kmFromPrevious:Number($('#s-km').value||0),routeKmFromPrevious:Number(stop?.routeKmFromPrevious||0),routeDurationFromPrevious:Number(stop?.routeDurationFromPrevious||0),notes:$('#s-notes').value.trim(),done:stop?.done||false};if(isEdit){Object.assign(state.trip.stops.find(x=>x.id===obj.id),obj)}else if(stop?.insertAfter){const at=state.trip.stops.findIndex(s=>s.id===stop.insertAfter);state.trip.stops.splice(at+1,0,obj);state.trip.stopOrder='manual'}else state.trip.stops.push(obj);if(obj.isDeparture)state.trip.stops.forEach(s=>{if(s.id!==obj.id&&s.isDeparture)s.isDeparture=false});if(!isEdit||oldLat!==lat||oldLng!==lng)invalidateRoadRoute(state.trip);await saveTrip();closeModal();render()};$('#s-departure').onchange=()=>{$('#s-km').disabled=$('#s-departure').checked||!state.trip.stops.some(s=>s.id!==stop?.id)};$('#searchPlace').onclick=searchPlace;$('#reversePlace').onclick=reversePlace;$('#myLoc').onclick=useMyLocation;$('#pickMap').onclick=()=>openMapPicker();bindStopEmoji();}
function stopOSMIdentity(){const input=$('#s-lat'),lng=$('#s-lng');return input?.dataset.osmId&&['node','way','relation'].includes(input.dataset.osmType)&&Number(input.value)===Number(input.dataset.osmLat)&&Number(lng.value)===Number(input.dataset.osmLng)?{osm_type:input.dataset.osmType,osm_id:input.dataset.osmId}:{osm_type:null,osm_id:null}}
function geocodingAttribution(){return '<small>Geocoding: <a href="https://account.heigit.org/info/tos" target="_blank" rel="noopener">HeiGIT Pelias</a> / <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OSM contributors</a> / <a href="https://openaddresses.io/" target="_blank" rel="noopener">OpenAddresses</a> / <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> / <a href="https://whosonfirst.org/docs/licenses/" target="_blank" rel="noopener">Who\u2019s On First</a></small>'}
function selectOSMPlace(x){const input=$('#s-lat');input.value=x.lat;$('#s-lng').value=x.lon;$('#s-address').value=x.display_name;if(!$('#s-name').value)$('#s-name').value=x.display_name.split(',')[0];input.dataset.osmType=x.osm_type||'';input.dataset.osmId=x.osm_id||'';input.dataset.osmLat=x.lat;input.dataset.osmLng=x.lon;if(x.source&&$('#searchResults'))$('#searchResults').innerHTML=geocodingAttribution()}
let placeTimer,placeRequest,placeSequence=0,placeQuery='';
function cancelPlaceSearch(){clearTimeout(placeTimer);placeRequest?.abort();placeSequence++;placeQuery=''}
async function searchPlace(action='search'){
 if(typeof action!=='string')action='search';
 const query=$('#s-address')?.value.trim()||$('#s-name')?.value.trim(),box=$('#searchResults');if(!box||!query||query.length<(action==='autocomplete'?3:2))return;
 const key=action+':'+query;if(placeQuery===key)return;clearTimeout(placeTimer);placeRequest?.abort();const controller=new AbortController(),sequence=++placeSequence;placeRequest=controller;placeQuery=key;box.textContent='Buscando\u2026';
 try{
  const data=await travelAPI(action,{query},controller.signal);if(sequence!==placeSequence||controller.signal.aborted||!box.isConnected)return;
  box.innerHTML=data.length?`<div class="list">${data.map((x,i)=>`<button type="button" class="item" data-place="${i}"><strong>${esc(x.name||x.display_name.split(',')[0])}</strong><div class="small muted">${esc(x.display_name)}</div></button>`).join('')}</div>${geocodingAttribution()}`:'Sin resultados.';
  box.querySelectorAll('[data-place]').forEach(button=>button.onclick=()=>{cancelPlaceSearch();selectOSMPlace(data[Number(button.dataset.place)]);box.innerHTML=geocodingAttribution()});
 }catch(error){if(!controller.signal.aborted&&sequence===placeSequence&&box.isConnected){placeQuery='';box.textContent=error.message}}
}
document.addEventListener('input',event=>{
 if(event.target?.id!=='s-address')return;
 const query=event.target.value.trim();if(placeQuery==='autocomplete:'+query&&placeRequest&&!placeRequest.signal.aborted)return;cancelPlaceSearch();const box=$('#searchResults');if(box)box.textContent='';if(query.length<3)return;
 const input=event.target;placeTimer=setTimeout(()=>{if(input.isConnected&&input.value.trim()===query)searchPlace('autocomplete')},500);
});
document.querySelector('#modal')?.addEventListener('close',cancelPlaceSearch);

async function reversePlace(){cancelPlaceSearch();const input=$('#s-lat'),controller=new AbortController(),sequence=placeSequence;placeRequest=controller;try{const data=await travelAPI('reverse',{coordinates:[Number($('#s-lng').value),Number(input.value)]},controller.signal);if(data[0]&&input.isConnected&&sequence===placeSequence&&!controller.signal.aborted)selectOSMPlace(data[0])}catch(error){if(!controller.signal.aborted)alert(error.message)}}

function useMyLocation(){if(!navigator.geolocation)return alert('Geolocalización no disponible.');navigator.geolocation.getCurrentPosition(p=>{$('#s-lat').value=p.coords.latitude;$('#s-lng').value=p.coords.longitude;if(!$('#s-name').value)$('#s-name').value='Mi ubicación'},()=>alert('No se pudo acceder a tu ubicación.'))}
function openMapPicker(){
  const draft={proposalId:$('#modal').dataset.proposalId||null,reason:$('#proposal-reason')?.value||'',estimatedCost:$('#proposal-cost')?.value||0,...(typeof collectStopCars==='function'?collectStopCars():{}),...stopOSMIdentity(),...collectStopLinks(false),emoji:collectStopEmoji(),...(typeof collectStopTiming==='function'?collectStopTiming():{}),insertAfter:$('#modal').dataset.insertAfter||null,isDeparture:$('#s-departure')?.checked===true,suggestion:$('#modal').dataset.suggestion==='true',id:state.trip.stops.find(x=>x.id===($('#modal').dataset.editStopId||''))?.id,name:$('#s-name')?.value||'',type:$('#s-type')?.value||'Parada',date:$('#s-date')?.value||'',time:$('#s-time')?.value||'',kmFromPrevious:Number($('#s-km')?.value||0),address:$('#s-address')?.value||'',lat:Number($('#s-lat')?.value)||40.4168,lng:Number($('#s-lng')?.value)||-3.7038,notes:$('#s-notes')?.value||''};
  closeModal();
  const a=modal('Elige un punto en el mapa',`<div class="notice">Toca el mapa donde quieras colocar la parada.</div><div style="height:10px"></div><div id="pickMapCanvas" style="height:min(360px,45dvh);border-radius:12px;overflow:hidden"></div>`,[{id:'cancel',label:'Cancelar'}],'Ubicación');
  a.cancel.onclick=()=>{closeModal();openStopModal(draft)};
  setTimeout(async()=>{
    if(!(await waitForLeaflet()))return;
    const canvas=$('#pickMapCanvas');
    if(!canvas||!$('#modal').open)return;
    destroyPickerMap();
    const m=state.pickerMap=L.map(canvas).setView([draft.lat,draft.lng],6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'}).addTo(m);
    L.marker([draft.lat,draft.lng]).addTo(m);
    m.on('click',e=>{delete draft.osm_id;delete draft.osm_type;draft.lat=e.latlng.lat;draft.lng=e.latlng.lng;if(!draft.name)draft.name='Nueva parada';if(!draft.address)draft.address=`${draft.lat.toFixed(5)}, ${draft.lng.toFixed(5)}`;closeModal();openStopModal(draft)});
  },50);
}

function openExpenseModal(exp=null){if(!exp&&!state.trip.people.some(p=>!p.inactive))return alert('Asigna al menos una persona a este coche antes de registrar gastos.');normalizeShares();const isEdit=!!exp,defaultShares=exp?.shares||state.trip.people.filter(p=>!p.inactive||isEdit).map(p=>({personId:p.id,percent:p.share}));const a=modal(isEdit?'Editar gasto':'Nuevo gasto',`<div class="form-grid"><div class="field"><label>Concepto</label><input id="e-title" value="${esc(exp?.title||'')}" placeholder="Cena, gasolina, Mercadona..."></div><div class="field"><label>Importe</label><input id="e-amount" type="number" min="0" step="0.01" value="${exp?.amount||''}"></div></div><div class="form-grid"><div class="field"><label>Categoría</label><select id="e-cat">${categories.map(c=>`<option ${exp?.category===c?'selected':''}>${c}</option>`).join('')}</select></div><div class="field"><label>Fecha</label><input id="e-date" type="date" value="${exp?.date||new Date().toISOString().slice(0,10)}"></div></div><div class="field"><label>Pagado por</label><select id="e-paid">${state.trip.people.filter(p=>!p.inactive||isEdit).map(p=>`<option value="${p.id}" ${exp?.paidBy===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div><div class="divider"></div><div class="section-title"><div><h3>Reparto</h3><p>Porcentaje de este gasto; puede ser distinto al reparto general.</p></div></div>${state.trip.people.filter(p=>!p.inactive||isEdit).map(p=>{const sh=defaultShares.find(x=>x.personId===p.id)?.percent??0;return `<div class="form-grid"><div class="field"><label>${esc(p.name)}</label><input class="share-input" data-person="${p.id}" type="number" min="0" max="100" step="0.1" value="${sh}"></div></div>`}).join('')}<div id="shareSum" class="notice"></div><div class="field" style="margin-top:12px"><label>Notas</label><textarea id="e-notes">${esc(exp?.notes||'')}</textarea></div>`,[{id:'delete',label:'Eliminar',class:'danger'},{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar gasto',class:'primary'}],isEdit?'Gasto':'Nuevo gasto');if(!isEdit)a.delete.style.display='none';const upd=()=>{$('#shareSum').textContent=`Total reparto: ${num($$('.share-input').reduce((x,i)=>x+Number(i.value||0),0))}%`};$$('.share-input').forEach(i=>i.oninput=upd);upd();a.cancel.onclick=closeModal;a.delete.onclick=async()=>{state.trip.expenses=state.trip.expenses.filter(x=>x.id!==exp.id);await saveTrip();closeModal();render()};a.save.onclick=async()=>{const sum=$$('.share-input').reduce((x,i)=>x+Number(i.value||0),0);if(Math.abs(sum-100)>.05)return alert('El reparto debe sumar 100%.');const obj={id:exp?.id||uid(),title:$('#e-title').value.trim()||$('#e-cat').value,amount:Number($('#e-amount').value||0),category:$('#e-cat').value,date:$('#e-date').value,paidBy:$('#e-paid').value,shares:$$('.share-input').map(i=>({personId:i.dataset.person,percent:Number(i.value||0)})),notes:$('#e-notes').value.trim()};if(isEdit)Object.assign(exp,obj);else state.trip.expenses.push(obj);await saveTrip();closeModal();render()}}

function openBudget(){const a=modal('Presupuesto',`<div class="field"><label>Presupuesto total opcional</label><input id="b-total" type="number" min="0" step="0.01" value="${state.trip.budget||''}"><div class="small muted">Si lo dejas a 0, se usará la suma de categorías.</div></div><div class="divider"></div><div class="form-grid">${categories.map(c=>`<div class="field"><label>${esc(c)}</label><input class="b-cat" data-cat="${c}" type="number" min="0" step="0.01" value="${state.trip.budgetByCategory?.[c]||''}"></div>`).join('')}</div>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar',class:'primary'}],'Planificación');a.cancel.onclick=closeModal;a.save.onclick=async()=>{state.trip.budget=Number($('#b-total').value||0);state.trip.budgetByCategory=Object.fromEntries($$('.b-cat').map(i=>[i.dataset.cat,Number(i.value||0)]));await saveTrip();closeModal();render()}}

async function openSettings(){const attachments=await Promise.all((state.trip.attachmentIds||[]).map(id=>idbGet('attachments',id)));const a=modal('Ajustes del viaje',`<div class="field"><label>Nombre del viaje</label><input id="set-name" value="${esc(state.trip.name)}"></div><div class="form-grid"><div class="field"><label>Inicio</label><input id="set-start" type="date" value="${state.trip.startDate||''}"></div><div class="field"><label>Fin</label><input id="set-end" type="date" value="${state.trip.endDate||''}"></div></div><div class="divider"></div><div class="section-title"><div><h3>Coche</h3><p>Para estimar litros y coste de gasolina.</p></div></div><div class="form-grid"><div class="field"><label>Nombre</label><input id="car-name" value="${esc(state.trip.car?.name||'')}"></div><div class="field"><label>Combustible</label><input id="car-fuel" value="${esc(state.trip.car?.fuel||'Gasolina')}"></div><div class="field"><label>Consumo L/100 km</label><input id="car-cons" type="number" step="0.1" value="${state.trip.car?.consumption||''}"></div><div class="field"><label>Precio €/L</label><input id="car-price" type="number" step="0.01" value="${state.trip.car?.fuelPrice||''}"></div><div class="field"><label>Depósito L</label><input id="car-tank" type="number" step="1" value="${state.trip.car?.tank||''}"></div></div>${fuelSettingsHTML(state.trip)}${typeof vignetteSettingsHTML==='function'?vignetteSettingsHTML(state.trip):''}<div class="divider"></div><div class="section-title"><div><h3>Viajeros</h3><p>Reparto base para los gastos. Cada factura permite incluir o excluir personas.</p></div><button type="button" class="btn" id="addPerson">＋ Persona</button></div><div id="peopleEditor">${peopleEditor()}</div><div class="divider"></div><div class="section-title"><div><h3>Adjuntos</h3><p>PDFs, entradas, reservas y fotos guardadas en este dispositivo.</p></div><button type="button" class="btn" id="addAttach">＋ Archivo</button></div><div id="attachList">${attachments.filter(Boolean).map(x=>`<div class="attachment"><div><strong>${esc(x.name)}</strong><div class="small muted">${Math.round((x.size||0)/1024)} KB</div></div><button type="button" class="mini-btn" data-del-attach="${x.id}">Eliminar</button></div>`).join('')||'<div class="small muted">Sin adjuntos.</div>'}</div><div class="divider"></div><div class="row wrap"><button type="button" class="btn" id="exportBackup">Exportar backup</button><button type="button" class="btn" id="exportCSV">Exportar CSV</button><button type="button" class="btn" id="printTrip">PDF / imprimir</button></div>`,[{id:'cancel',label:'Cerrar'},{id:'save',label:'Guardar cambios',class:'primary'}],'Configuración');a.cancel.onclick=closeModal;a.save.onclick=async()=>{state.trip.name=$('#set-name').value.trim()||state.trip.name;state.trip.startDate=$('#set-start').value;state.trip.endDate=$('#set-end').value;state.trip.car=readFuelSettings({...state.trip.car,name:$('#car-name').value.trim(),fuel:$('#car-fuel').value.trim(),consumption:fuelNonnegative($('#car-cons').value),fuelPrice:fuelNonnegative($('#car-price').value),tank:fuelNonnegative($('#car-tank').value)});if(typeof readVignetteYears==='function')state.trip.car=readVignetteYears(state.trip.car);state.trip.people=$$('.person-row').map(r=>({...state.trip.people.find(p=>p.id===r.dataset.id),id:r.dataset.id,name:$('[data-pname]',r).value.trim()||'Persona',share:Number($('[data-pshare]',r).value||0)})).concat(state.trip.people.filter(p=>p.inactive));if(!fuelOccupants(state.trip).driver)state.trip.car.driverId=null;normalizeShares();await saveTrip();closeModal();render()};$('#addPerson').onclick=()=>{state.trip.people.push({id:uid(),name:'Nueva persona',share:0});$('#peopleEditor').innerHTML=peopleEditor();bindPersonDelete()};bindPersonDelete();$('#addAttach').onclick=()=>$('#attachInput').click();$$('[data-del-attach]').forEach(b=>b.onclick=async()=>{await idbDel('attachments',b.dataset.delAttach);state.trip.attachmentIds=state.trip.attachmentIds.filter(x=>x!==b.dataset.delAttach);await saveTrip();closeModal();openSettings()});$('#exportBackup').onclick=()=>exportBackup();$('#exportCSV').onclick=exportCSV;$('#printTrip').onclick=()=>window.print();bindFuelSettings()}
function peopleEditor(people=state.trip.people){return people.map(p=>`<div class="person-row form-grid" data-id="${p.id}"><div class="field"><label>Nombre</label><input data-pname value="${esc(p.name)}"></div><div class="field"><label>Reparto %</label><div class="row"><input data-pshare type="number" min="0" max="100" step="0.1" value="${num(p.share).replace(',','.')}"><button type="button" class="mini-btn" data-del-person="${p.id}">✕</button></div></div></div>`).join('')}
function bindPersonDelete(){$$('[data-del-person]').forEach(b=>b.onclick=()=>{if(state.trip.people.length<=1)return alert('Debe quedar al menos una persona.');state.trip.people=state.trip.people.filter(p=>p.id!==b.dataset.delPerson);$('#peopleEditor').innerHTML=peopleEditor();bindPersonDelete()})}

function openNavigation(stop){if(!stop)return;const leg=state.trip.routeCache?.provider==='ors'?state.trip.routeCache.legs?.find(l=>JSON.parse(l.legKey)[1]===stop.id):null;$('#navBody').innerHTML=`<div class="destination"><strong>${esc(stop.name)}</strong></div><p class="muted">Indicaciones de OpenRouteService \u00b7 Datos OpenStreetMap.</p>${leg?`<ol>${leg.segments.flatMap(s=>s.steps||[]).map(s=>`<li>${esc(s.instruction)} <small>(${num(s.distance)} m)</small></li>`).join('')}</ol>`:'<p>Calcula la ruta con ORS para ver las indicaciones.</p>'}`;$('#navModal').showModal()}

function waitForLeaflet(tries=0){if(typeof L!=='undefined')return Promise.resolve(true);if(tries>30)return Promise.resolve(false);return new Promise(res=>setTimeout(()=>res(waitForLeaflet(tries+1)),100))}
async function initMap(){
  const mapEl=$('#map');
  if(!mapEl)return;
  if(!(await waitForLeaflet())){const st=$('#routeStatus');if(st)st.textContent='No se pudo cargar el mapa. Comprueba la conexión.';return}
  // Puede que el usuario haya cambiado de pestaña mientras esperábamos a Leaflet.
  if(!mapEl.isConnected||$('#map')!==mapEl)return;
  destroyMainMap();
  state.map=L.map(mapEl,{zoomControl:true}).setView([40.4168,-3.7038],5);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'}).addTo(state.map);
  const pts=[];
  state.trip.stops.forEach((s,i)=>{if(Number.isFinite(Number(s.lat))&&Number.isFinite(Number(s.lng))){const icon=L.divIcon({className:'',html:`<div class="map-pin${typeof routeAccountColor==='function'&&isShared()?' account-pin':''}" style="--author-color:${typeof routeAccountColor==='function'?routeAccountColor(s.createdBy):'var(--brand)'}">${stopMarkerContent(s,i+1)}</div>`,iconSize:[42,42],iconAnchor:[21,38]});const m=L.marker([s.lat,s.lng],{icon}).addTo(state.map).bindPopup(()=>typeof stopNavigationPopup==='function'?stopNavigationPopup(s):`<strong>${esc(s.name)}</strong><br>${esc(s.type)}`);pts.push([s.lat,s.lng]);m._ttStopId=s.id;state.markers.push(m)}});
  const cached=state.trip.routeCache?.signature===routeSignature(state.trip)&&(typeof ttCacheAligned!=='function'||ttCacheAligned(state.trip))?state.trip.routeCache:null;
  if(cached?.geometry?.length>1) drawRoadGeometry(cached.geometry);
  else if(pts.length>1)state.map.fitBounds(pts,{padding:[35,35]});
  else if(pts.length===1)state.map.setView(pts[0],12);
  if(pts.length>1&&!cached)recalculateRoadRoute(false);
}
function drawRoadGeometry(geometry){
  if(!state.map||!state.map._container?.isConnected||!geometry?.length)return;
  if(state.polyline)try{state.map.removeLayer(state.polyline)}catch{}
  state.polyline=L.polyline(geometry,{weight:6,opacity:.82,lineJoin:'round',lineCap:'round'}).addTo(state.map);
  state.map.fitBounds(state.polyline.getBounds(),{padding:[35,35]});
}
async function recalculateRoadRoute(force=false){
  if(state.trip.stops.length<2)return;
  const st=$('#routeStatus');if(st){st.className='route-status loading';st.textContent='Calculando carreteras y kilómetros…'}
  try{
    const cache=await fetchRoadRoute(state.trip,{force});
    // Redibujamos toda la vista. render() limpia el mapa ANTES de sustituir su nodo DOM,
    // evitando el fallo interno de Leaflet (_leaflet_pos).
    render();
  }catch(err){
    console.warn('Road routing unavailable',err);
    if(st){st.className='route-status warn';st.textContent='No se pudo calcular por carretera. Se muestran distancias aproximadas; puedes reintentar con ↻ Carreteras.'}
  }
}

async function previewOptimize(){if(state.trip.stopOrder!=='manual'&&state.trip.stops.some(stopScheduleKey))return alert('El orden depende del d\u00eda y la hora. Edita el horario para cambiarlo.');const t=state.trip;if(t.stops.length<3)return alert('Necesitas al menos 3 paradas para optimizar.');try{const result=await travelAPI('optimize',{coordinates:t.stops.map(s=>[Number(s.lng),Number(s.lat)]),profile:typeof routeProfile==='function'?routeProfile(t):'driving-car'});if(state.trip?.id!==t.id)return;const ordered=result.order.map(i=>t.stops[i]),a=modal('Optimizaci\u00f3n ORS',`<p>Salida y destino conservados.</p><ol>${ordered.map(s=>`<li>${esc(s.name)}</li>`).join('')}</ol>`,[{id:'cancel',label:'Cancelar'},{id:'apply',label:'Aplicar',class:'primary'}]);a.cancel.onclick=closeModal;a.apply.onclick=async()=>{if(state.trip?.id!==t.id)return;t.stops=ordered;invalidateRoadRoute(t);await saveTrip();closeModal();render()}}catch(error){alert(error.message)}}

async function exportBackup(){const include=confirm('Aceptar = incluir PDFs/fotos en el backup.\nCancelar = exportar solo los datos.');const out={format:'triptrail-v1',exportedAt:new Date().toISOString(),trip:state.trip,attachments:[]};if(include){for(const id of state.trip.attachmentIds||[]){const x=await idbGet('attachments',id);if(x){out.attachments.push({...x,data:await blobToDataURL(x.blob)});delete out.attachments.at(-1).blob}}}downloadBlob(new Blob([JSON.stringify(out,null,2)],{type:'application/json'}),`${slug(state.trip.name)}.trip.json`)}
function exportCSV(){const rows=[['Fecha','Concepto','Categoría','Importe EUR','Pagado por','Notas'],...state.trip.expenses.map(e=>[e.date,e.title,e.category,e.amount,personName(e.paidBy),e.notes||''])];const csv=rows.map(r=>r.map(x=>`"${String(x??'').replaceAll('"','""')}"`).join(';')).join('\n');downloadBlob(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}),`${slug(state.trip.name)}-gastos.csv`)}
function downloadBlob(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function slug(s){return String(s||'viaje').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}
function blobToDataURL(blob){return new Promise(res=>{const r=new FileReader();r.onload=()=>res(r.result);r.readAsDataURL(blob)})}
function dataURLtoBlob(data){const [head,b64]=data.split(','),type=(head.match(/data:(.*?);/)||[])[1]||'application/octet-stream',bin=atob(b64),arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);return new Blob([arr],{type})}

function readImportFile(file){if(file&&typeof file.text==='function')return file.text();return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result||''));r.onerror=()=>reject(r.error||new Error('No se pudo leer el archivo'));r.readAsText(file)})}

$('#importInput').addEventListener('change',async e=>{const input=e.target,file=input.files[0];if(!file)return;try{const data=JSON.parse(await readImportFile(file));if(data.format!=='triptrail-v1'||!data.trip)throw new Error('Formato no reconocido');let t=data.trip;if(state.trips.some(x=>x.id===t.id)||t.expenses?.some(e=>e.globalExpenseId||e.receiptPath)){t=structuredClone(t);t.id=uid();t.name+=' (importado)'}t.attachmentIds=[];const attachmentMap=new Map();for(const x of data.attachments||[]){const id=uid(),blob=dataURLtoBlob(x.data);attachmentMap.set(x.id,id);await idbPut('attachments',{id,name:x.name,type:x.type,size:blob.size,blob});t.attachmentIds.push(id)}for(const expense of t.expenses||[])if(expense.receiptId)expense.receiptId=attachmentMap.get(expense.receiptId)||null;await idbPut('trips',t);state.trips.push(t);alert('Viaje importado correctamente.');renderTrips()}catch(err){alert('No se pudo importar: '+err.message)}finally{input.value=''}});
$('#attachInput').addEventListener('change',async e=>{for(const f of e.target.files){const id=uid();await idbPut('attachments',{id,name:f.name,type:f.type,size:f.size,blob:f});state.trip.attachmentIds=state.trip.attachmentIds||[];state.trip.attachmentIds.push(id)}await saveTrip();e.target.value='';if($('#modal').open){closeModal();openSettings()}});

async function boot(){await openDB();state.trips=await idbAll('trips');// Obsolete local PIN is not authentication; remove only its stored preference.
try{localStorage.removeItem('tt-pin')}catch{}
if(prefs.currentTrip){const t=state.trips.find(x=>x.id===prefs.currentTrip);if(t){state.trip=structuredClone(t);migrateRouteFields(state.trip);if(typeof routePlanPreferred==='function')routePlanPreferred(state.trip)}}render();window.__triptrailBooted=true;if(!(window.Capacitor&&typeof window.Capacitor.isNativePlatform==='function'&&window.Capacitor.isNativePlatform())&&location.protocol!=='file:'&&'serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{})}
window.startTripTrail=()=>boot().catch(err=>{console.error(err);const app=$('#app');if(app)app.innerHTML=`<div class="app-shell"><div class="card card-pad"><div class="eyebrow">Error de inicio</div><h2>TripTrail no ha podido arrancar</h2><p class="muted">${esc(err?.message||err||'Error desconocido')}</p><p>Si lo estás abriendo desde Visual Studio/VS Code, usa <strong>Live Server</strong> o abre una terminal en esta carpeta y ejecuta <code>python -m http.server 5500</code>.</p></div></div>`});

