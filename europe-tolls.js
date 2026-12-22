// Public 2026 planning tariffs. Coordinates identify tunnel corridors, not precise tollbooths.
const TT_ALPINE=[
 {id:'mont-blanc',name:'Túnel del Mont Blanc',center:[6.914,45.854],km:11.611,countries:[70,97],radius:500,source:'ATMB',url:'https://www.atmb.com/telepeage-tarifs/les-tarifs-au-tunnel-du-mont-blanc-pour-les-vehicules-legers/',from:'2026-01-01',to:'2026-12-31',prices:{70:{1:55.5,2:73.4,5:36.7},97:{1:56.4,2:74.7,5:37.3}},returnDays:7,returnPrices:{70:{1:69.2,2:92.3,5:46.1},97:{1:70.4,2:93.8,5:46.9}}},
 {id:'frejus',name:'Túnel de Fréjus',center:[6.688889,45.140833],km:12.895,countries:[70,97],radius:500,source:'SFTRF / SITAF',url:'https://www.sitaf.it/en/tariffs-and-passes/',from:'2026-01-01',to:'2026-12-31',prices:{70:{1:55.5,2:73.4,5:36.7},97:{1:56.4,2:74.7,5:37.3}},returnDays:7,returnPrices:{70:{1:69.2,2:92.3,5:46.1},97:{1:70.4,2:93.8,5:46.9}}},
 {id:'grand-st-bernard',name:'Túnel del Gran San Bernardo',center:[7.17266,45.8645],km:5.798,countries:[193,97],radius:220,source:'SISEX',url:'https://letunnel.com/en/',from:'2026-02-01',to:'2027-01-31',prices:{97:{1:33.5,5:20},193:{1:32,5:19}},currencies:{193:'CHF'},returnDays:30,returnPrices:{97:{1:53.5,5:28},193:{1:51,5:26.5}}},
 {id:'munt-la-schera',name:'Túnel de Munt la Schera (Livigno)',center:[10.196761,46.638442],km:3.385,countries:[193],radius:200,source:'Engadiner Kraftwerke',url:'https://www.tunnelticket.ch/en/page/prices',from:'2026-01-01',to:'2026-12-31',seasonal:true,currencies:{193:'CHF'},returnMonths:3,bookingUrl:'https://www.tunnelticket.ch/en',termsUrl:'https://www.tunnelticket.ch/en/terms-and-conditions'}
];
const TT_IT_RATE=[.07869,.09315],TT_IT_SOURCE='https://www.autostrade.it/en/web/autostrade/servizi-al-cliente/pedaggio/come-si-calcola-il-pedaggio';
function ttRouteIndex(legs,t){
 let offset=0;return legs.flatMap((leg,i)=>{
  if(!leg.geometry?.length)return [];
  const at=frRouteKm(leg.geometry),length=at(leg.geometry.length-1);if(!Number.isFinite(length))return [];
  const row={leg,at,length,offset,...frDateForLeg(t,leg,i)};offset+=length;return [row];
 });
}
function ttNearestOnLeg(row,coord,radius){
 const g=row.leg.geometry,xs=111195*Math.cos(coord[1]*Math.PI/180),ys=111195;let best=null;
 for(let i=1;i<g.length;i++){
  const a=g[i-1],b=g[i];if(!tollValidCoord(a)||!tollValidCoord(b))continue;
  const x=(a[0]-coord[0])*xs,y=(a[1]-coord[1])*ys,dx=(b[0]-a[0])*xs,dy=(b[1]-a[1])*ys;
  const f=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1))),distance=Math.hypot(x+dx*f,y+dy*f);
  if(distance<=radius&&(!best||distance<best.distance))best={position:i-1+f,distance,km:row.at(i-1+f),coord:[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f]};
 }
 return best;
}
function ttTunnelPrice(rule,country,vehicleClass,date){
 const referenceOnly=!date||date<rule.from||date>rule.to,currency=rule.currencies?.[country]||'EUR';
 if(rule.seasonal){
  if(vehicleClass!==1)return {min:null,max:null,currency,referenceOnly};
  const valid=/^\d{4}-\d{2}-\d{2}$/.test(date||''),month=valid?Number(date.slice(5,7)):null;
  // Cashpoint fare, single passage; winter Saturday may cost more.
  const summer=month>=5&&month<=11,day=valid?new Date(date+'T12:00:00Z').getUTCDay():null;
  const price=summer?17:day===6?35:day!==null?25:null;
  return {min:price??17,max:price??35,currency,referenceOnly};
 }
 const value=rule.prices?.[country]?.[vehicleClass];return {min:value??null,max:value??null,currency,referenceOnly};
}
// The crossing date is a local calendar date, not the trip's start date.
function ttValidTunnelDate(date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return false;
 const d=new Date(date+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===date;
}
function ttTunnelCrossingDate(t,row,hit){
 let ids;try{ids=JSON.parse(row.leg.legKey)}catch{}
 const to=t.stops?.find(s=>s.id===row.toId),from=t.stops?.find(s=>s.id===ids?.[0]);
 const departure=to?.legDeparture||from?.nextDeparture;
 const seconds=row.leg.durationSec;
 if(departure&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(departure)&&Number.isFinite(seconds)&&seconds>=0&&row.length>0){
  const start=Date.parse(departure.slice(0,16)+'Z');
  if(Number.isFinite(start))return new Date(start+seconds*1000*hit.km/row.length).toISOString().slice(0,10);
 }
 return to&&!to.arrivalPending&&ttValidTunnelDate(to.date)?to.date:'';
}
function ttTunnelDirection(rule,countries,row,hit){
 if(rule.countries.length===2){
  const ordered=countries.filter((c,i)=>i===0||c!==countries[i-1]);
  return ordered.length===2&&rule.countries.every(c=>ordered.includes(c))?ordered.join('>'):null;
 }
 // Both ends of Munt la Schera are in Switzerland; use the local north/south corridor.
 const g=row.leg.geometry,i=Math.floor(hit.position),a=g[Math.max(0,i-1)],b=g[Math.min(g.length-1,Math.ceil(hit.position)+1)];
 return a&&b&&Math.abs(b[1]-a[1])>.001?(b[1]>a[1]?'S>N':'N>S'):null;
}
function ttTunnelReverse(a,b){return !!a.direction&&!!b.direction&&a.direction.split('>').reverse().join('>')===b.direction}
function ttTunnelExpiry(rule,date){
 const d=new Date(date+'T00:00:00Z');
 if(rule.returnMonths){
  const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+rule.returnMonths);
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));
 }else d.setUTCDate(d.getUTCDate()+rule.returnDays);
 return d.toISOString().slice(0,10);
}
function ttRoundTripPrice(p,vehicleClass){
 const rule=p.rule;
 if(rule.returnMonths&&vehicleClass===1){
  const month=Number(p.date.slice(5,7)),saturday=new Date(p.date+'T12:00:00Z').getUTCDay()===6;
  return month>=5&&month<=11?25:saturday?42:35; // E-ticket, not the cashpoint fare.
 }
 return rule.returnPrices?.[p.entryCountry]?.[vehicleClass]??null;
}
// Pair only within this route option and in the actual order of its passages.
// Count the ticket at departure; the return is covered by that very same ticket.
function ttPairTunnelReturns(passages,vehicleClass){
 const out=passages.map(p=>({...p}));
 for(let i=0;i<out.length;i++){
  const a=out[i],rule=a.rule;
  if(a.ticket||a.referenceOnly||!ttValidTunnelDate(a.date)||!a.direction||(!rule.returnDays&&!rule.returnMonths))continue;
  const price=ttRoundTripPrice(a,vehicleClass);if(price==null)continue;
  const j=out.findIndex((b,k)=>k>i&&b.rule.id===rule.id&&!b.ticket);
  if(j<0)continue;
  const b=out[j],expiry=ttTunnelExpiry(rule,a.date);
  // Seven-day operators explicitly include the seventh calendar day until 23:59.
  // For other operators, do not assume the exact last-day cutoff when only a date is known.
  if(!ttTunnelReverse(a,b)||!ttValidTunnelDate(b.date)||b.date<a.date||b.date>expiry||(rule.returnDays!==7&&b.date===expiry))continue;
  const ticket={price,currency:a.currency,firstDate:a.date,returnDate:b.date,expiry,entryCountry:a.entryCountry,rule,firstDirection:a.direction,firstSingle:a.min,returnSingle:b.min,returnCurrency:b.currency};
  if(a.currency===b.currency&&a.min!=null&&b.min!=null)ticket.saving=Math.round((a.min+b.min-price)*100)/100;
  a.ticket=ticket;a.ticketRole='outbound';a.min=price;a.max=price;
  b.ticket=ticket;b.ticketRole='return';b.min=0;b.max=0;b.currency=a.currency;b.referenceOnly=false;
 }
 return out;
}
function ttAlpineCharges(t,legs,vehicleClass){
 if(routeProfile(t)!=='driving-car')return [];
 const result=[];
 for(const row of ttRouteIndex(legs,t)){
  const {leg,at,offset,length}=row;if(leg.confirmedTollFree)continue;
  for(const rule of TT_ALPINE){
   const hit=ttNearestOnLeg(row,rule.center,rule.radius);if(!hit)continue;
   const near=(leg.countryRanges||[]).filter(r=>at(r[1])>=hit.km-rule.km&&at(r[0])<=hit.km+rule.km).sort((a,b)=>a[0]-b[0]),countries=near.map(r=>r[2]);
   if(!rule.countries.every(c=>countries.includes(c)))continue;
   const paid=(leg.tollSections||[]).some(s=>at(s.end)>=hit.km-.4&&at(s.start)<=hit.km+.4);
   // Both the geographic match and paid-road metadata must agree. No charge for a nearby free pass.
   if(!paid)continue;
   const entryCountry=countries.find(c=>rule.countries.includes(c));if(entryCountry==null)continue;
   const direction=ttTunnelDirection(rule,countries,row,hit),date=ttTunnelCrossingDate(t,row,hit);
   const start=offset+Math.max(0,hit.km-rule.km/2),end=offset+Math.min(length,hit.km+rule.km/2);
   if(result.some(p=>p.rule.id===rule.id&&p.direction===direction&&Math.abs(p.km-(offset+hit.km))<.3))continue;
   result.push({kind:'tunnel',name:rule.name,rule,start,end,km:offset+hit.km,coord:hit.coord,legKey:leg.legKey,toId:row.toId,date,entryCountry,direction,...ttTunnelPrice(rule,entryCountry,vehicleClass,date)});
  }
 }
 return ttPairTunnelReturns(result.sort((a,b)=>a.km-b.km),vehicleClass);
}
function ttCountryRanges(t,legs,country){
 const out=[];
 for(const row of ttRouteIndex(legs,t))for(const s of row.leg.tollSections||[])for(const r of row.leg.countryRanges||[]){
  if(r[2]!==country)continue;
  const a=Math.max(s.start,r[0]),b=Math.min(s.end,r[1]);if(b>a)out.push({start:row.offset+row.at(a),end:row.offset+row.at(b)});
 }
 return frUnionRanges(out);
}
function ttItalianEstimates(t,legs,tunnels,vehicleClass){
 if(routeProfile(t)!=='driving-car')return [];
 // ASPI class A is a reference for ordinary passenger cars, not a universal Italian tariff.
 const ranges=frSubtractRanges(ttCountryRanges(t,legs,97),tunnels.map(x=>({start:x.start,end:x.end})));
 return ranges.filter(r=>r.end-r.start>.001).map(r=>({...r,km:r.end-r.start,min:vehicleClass===1?Math.round((r.end-r.start)*TT_IT_RATE[0]*100)/100:null,max:vehicleClass===1?Math.round((r.end-r.start)*TT_IT_RATE[1]*100)/100:null,country:'IT',source:'Autostrade per l’Italia · clase A · referencia 2026',url:TT_IT_SOURCE}));
}
function ttTollAugment(q,t,legs){
 const tunnels=ttAlpineCharges(t,legs,q.vehicleClass);
 // Do not retain a French pair spanning an independently charged tunnel.
 const candidates=q.candidates.filter(m=>!tunnels.some(p=>m.entryKm<p.end&&m.exitKm>p.start));
 const valid=candidates.filter(m=>!m.ambiguous&&!m.referenceOnly),refs=candidates.filter(m=>!m.ambiguous&&m.referenceOnly),sum=arr=>Math.round(arr.reduce((n,m)=>n+m.price,0)*100)/100;
 const budget=frBudgetForRoute(legs,candidates,q.vehicleClass,q.hits,tunnels);
 return {...q,candidates,total:valid.length?sum(valid):null,referenceTotal:refs.length?sum(refs):null,budget,tunnels,italy:ttItalianEstimates(t,legs,tunnels,q.vehicleClass)};
}
function ttRangeText(min,max,currency='EUR'){return min==null||max==null?'Pendiente':Math.abs(min-max)<.005?priceText(min,currency):priceText(min,currency)+' – '+priceText(max,currency)}
function ttTunnelDirectionText(p){
 const names={70:'Francia',97:'Italia',193:'Suiza',N:'Norte',S:'Sur'};
 return p.direction?.split('>').map(c=>names[c]||c).join(' → ')||'Sentido sin confirmar';
}
function ttTicketValidity(ticket){
 const r=ticket.rule;
 return r.returnDays===7?'Válido hasta el '+ticket.expiry+' a las 23:59':r.returnMonths?'Vigencia: 3 meses desde la ida':'Vigencia: 30 días desde la ida';
}
function ttTunnelPopup(passages){
 const list=Array.isArray(passages)?passages:[passages],p=list[0];
 const root=document.createElement('div');root.className='toll-popup toll-map-popup fr-segment-popup';
 const add=(tag,txt,cls)=>{const e=document.createElement(tag);e.textContent=txt;if(cls)e.className=cls;root.append(e);return e};
 const link=(text,url)=>{const e=add('a',text);e.href=url;e.target='_blank';e.rel='noopener noreferrer';return e};
 add('strong',p.name);
 for(const pass of list){
  add('small',(pass.date||'Fecha pendiente')+' · '+ttTunnelDirectionText(pass),'muted');
  add('p',ttRangeText(pass.min,pass.max,pass.currency),'fr-route-price');
  if(pass.ticketRole==='outbound'){
   const ticket=pass.ticket;
   add('div','⚠ Compra el billete de ida y vuelta '+(pass.rule.bookingUrl?'online antes de la ida':'en el peaje de ida')+'.','tt-tunnel-ticket-alert');
   add('div','Regreso previsto: '+ticket.returnDate+'. '+ttTicketValidity(ticket)+'.');
   if(ticket.saving>0)add('small','Ahorro frente a dos pasos individuales: '+priceText(ticket.saving,ticket.currency));
   if(pass.rule.bookingUrl)link('Comprar billete oficial',pass.rule.bookingUrl);
  }else if(pass.ticketRole==='return'){
   add('div','✓ Regreso cubierto: utiliza el billete de ida y vuelta comprado el '+pass.ticket.firstDate+'. No compres otro.','tt-tunnel-ticket-alert');
   add('small',ttTicketValidity(pass.ticket)+'.');
  }else add('div','Paso individual · tarifa según sentido y clase.');
 }
 add('small','Punto aproximado del túnel, no de la cabina. '+(list.some(x=>x.referenceOnly)?'Tarifa de referencia; comprueba vigencia.':''),'muted');
 link('Tarifas oficiales',p.rule.url);if(p.rule.termsUrl)link(' · Condiciones del billete',p.rule.termsUrl);return root;
}
function ttDrawTunnelPoints(map,q,t,day){
 const groups=new Map();
 for(const p of q?.tunnels||[]){
  if(day&&day!=='all'&&(day==='none'?!!p.date:p.date!==day))continue;
  if(!groups.has(p.rule.id))groups.set(p.rule.id,[]);
  groups.get(p.rule.id).push(p);
 }
 for(const list of groups.values()){
  const p=list[0],ticket=list.some(x=>x.ticket);
  const marker=L.marker([p.coord[1],p.coord[0]],{icon:L.divIcon({className:'toll-map-marker'+(ticket?' tt-tunnel-ticket-marker':''),html:tollIconSVG('special',29),iconSize:[29,29],iconAnchor:[14.5,14.5]}),title:p.name+(ticket?' · Billete de ida y vuelta':''),zIndexOffset:1800,bubblingMouseEvents:false}).addTo(map).bindPopup(()=>ttTunnelPopup(list));
  frOfficialState.segments.push({segment:p,layers:[marker]});
 }
}
const ttTunnelMatchCache=new WeakMap();
function ttKnownTunnelPoint(point,t,legs){
 if(!tollValidCoord(point.coord))return false;
 const q=frOfficialState.override?frOfficialState.previewQuote:frCurrentOfficial(t);
 let tunnels=q?.tunnels;
 if(!tunnels){const key=frVehicleClass(t)+'|'+JSON.stringify(t.stops.map(s=>s.date||''));let saved=ttTunnelMatchCache.get(legs);if(saved?.key!==key){saved={key,tunnels:ttAlpineCharges(t,legs,frVehicleClass(t))};ttTunnelMatchCache.set(legs,saved)}tunnels=saved.tunnels}
 // Remove only generic boundaries or duplicate named tunnel records; retain ordinary booths.
 return tunnels.some(p=>p.legKey===point.legKey&&tollDistanceM(p.coord,point.coord)<=p.rule.km*650&&(!point.record||point.record.toll_type==='tunnel'&&/mont.blanc|monte.bianco|fr[eé]jus|bernard|bernardo|schera/i.test(point.record.toll_name||'')));
}
function ttTollBreakdown(t,q){
 const cache=t?.routeCache?.signature===routeSignature(t)?t.routeCache:null,legs=cache?.legs||[];
 if(!cache)return {rows:[],totals:[],pending:true,reason:'Calcula Carreteras para estimar los peajes.'};
 if(routeProfile(t)!=='driving-car')return {rows:[],totals:[{currency:'EUR',min:0,max:0}],pending:false};
 const rows=[],add=(name,min,max,currency,note,url=null)=>rows.push({name,min,max,currency,note,url});
 if(q){
  for(const m of q.candidates||[])if(!m.ambiguous)add(m.fromName+' → '+m.toName,m.price,m.price,'EUR',m.source.id+' · tarifa de pareja'+(m.referenceOnly?' · referencia 2026':' · estimación según ruta'));
  for(const e of q.budget?.estimates||[])add('Francia · '+e.km.toFixed(1)+' km de pago',e.min,e.max,'EUR','Estimación por distancia sin tarifa de pareja');
  for(const e of q.italy||[])add('Italia · '+e.km.toFixed(1)+' km de autopista',e.min,e.max,'EUR',e.source+'; otras concesiones pueden variar',e.url);
  for(const p of q.tunnels||[])add(p.name,p.min,p.max,p.currency,(p.ticketRole==='outbound'?'Ida y vuelta · '+p.ticket.firstDate+' → '+p.ticket.returnDate+' · '+ttTicketValidity(p.ticket)+(p.rule.bookingUrl?' · precio online':''):p.ticketRole==='return'?'Regreso incluido en el billete del '+p.ticket.firstDate:'Paso individual')+' · '+p.rule.source+(p.referenceOnly?' · tarifa de referencia':''),p.rule.url);
  for(const m of q.candidates||[])if(m.ambiguous)add(m.fromName+' → '+m.toName,null,null,'EUR','Pareja ambigua; no se suma, cubierta solo por estimación si hay distancia');
 }else if(cache.hasTolls)add('Autopistas y túneles',null,null,'EUR','Cargando catálogo y estimaciones');
 for(const p of vignettePlan(t,legs))add('Viñeta de '+p.rule.name,p.price,p.price,p.currency||'EUR',p.owned?'Ya adquirida':'Pago por periodo de validez',p.rule.url);
 // Other countries: keep unknown charges visible, rather than silently reporting zero.
 for(const row of ttRouteIndex(legs,t)){
  const l=row.leg,sections=vignetteRoadSections(l);
  for(const s of sections){
   const countries=l.countryRanges||[];
   if(!countries.length){add('Tramo de pago · país sin identificar',null,null,'EUR','Recalcula Carreteras para completar metadatos');continue}
   for(const r of countries)if(![70,97].includes(r[2])){
    const a=Math.max(s.start,r[0]),b=Math.min(s.end,r[1]);if(b<=a)continue;
    const ranges=frSubtractRanges([{start:row.offset+row.at(a),end:row.offset+row.at(b)}],(q?.tunnels||[]).map(p=>({start:p.start,end:p.end})));
    const km=ranges.reduce((n,x)=>n+x.end-x.start,0);
    if(km>.05)add('Otro tramo de pago · '+km.toFixed(1)+' km',null,null,'EUR','Tarifa independiente sin catálogo; no incluida');
   }
  }
 }
 const totals=new Map();
 for(const r of rows)if(r.min!=null&&r.max!=null){const v=totals.get(r.currency)||{currency:r.currency,min:0,max:0};v.min+=r.min;v.max+=r.max;totals.set(r.currency,v)}
 if(!rows.length&&cache.confirmedTollFree)totals.set('EUR',{currency:'EUR',min:0,max:0});
 return {rows,totals:[...totals.values()],pending:rows.some(r=>r.min==null)||!q&&!cache.confirmedTollFree||!cache.confirmedTollFree&&!rows.length,reason:!rows.length&&!cache.confirmedTollFree?'No se ha podido confirmar la ausencia de cargos.':''};
}
function ttTollTotalText(b){return b.totals.length?b.totals.map(v=>ttRangeText(v.min,v.max,v.currency)).join(' + ')+(b.pending?' *':''):'Pendiente'}
function ttTollMetricHTML(t,cls='metric'){
 const b=ttTollBreakdown(t,frCurrentOfficial(t));return '<button type="button" class="'+cls+' tt-toll-metric" data-act="toll-breakdown"><strong data-tt-toll-total>'+esc(ttTollTotalText(b))+'</strong><span>Peajes estimados ›</span></button>';
}
function ttRefreshTollMetric(t){
 const b=ttTollBreakdown(t,frCurrentOfficial(t));
 for(const el of document.querySelectorAll('[data-tt-toll-total]')){el.textContent=ttTollTotalText(b);el.title=b.pending?'Estimación parcial: quedan cargos pendientes':'Presupuesto orientativo por coche'}
}
let ttSummaryPending=null;
async function ttEnsureSummary(t){
 if(!t||!t.routeCache||t.routeCache.signature!==routeSignature(t))return;
 if(frCurrentOfficial(t)){ttRefreshTollMetric(t);return}
 const key=frQuoteKey(t),actor=account.user?.id;
 if(ttSummaryPending?.key===key&&ttSummaryPending.actor===actor)return ttSummaryPending.promise;
 const job={key,actor,promise:null};ttSummaryPending=job;
 job.promise=(async()=>{try{await frLoadCatalog();if(state.trip?.id===t.id&&account.user?.id===actor&&frQuoteKey(state.trip)===key){frCalculateOfficial(state.trip,null,frVehicleClass(state.trip));ttRefreshTollMetric(state.trip)}}finally{if(ttSummaryPending===job)ttSummaryPending=null}})();
 return job.promise;
}
async function ttOpenTollBreakdown(){
 const t=state.trip,actor=account.user?.id;if(!t)return;
 const a=modal('Peajes estimados','<div id="tt-toll-detail" role="status">Calculando presupuesto…</div>',[{id:'close',label:'Cerrar'}]);a.close.onclick=closeModal;
 const el=$('#tt-toll-detail');
 try{await ttEnsureSummary(t)}catch(e){if(el.isConnected)el.textContent=e.message;return}
 if(!el.isConnected||state.trip?.id!==t.id||account.user?.id!==actor)return;
 const b=ttTollBreakdown(state.trip,frCurrentOfficial(state.trip));
 el.innerHTML='<div class="tt-toll-total"><strong>'+esc(ttTollTotalText(b))+'</strong><p class="small muted">Por coche · importes en sus monedas originales. '+(b.pending?'* Cobertura parcial; quedan cargos pendientes. ':'')+'No es una cotización. Las tarifas de 2026 pueden cambiar.</p></div>'+(b.reason?'<p>'+esc(b.reason)+'</p>':'')+b.rows.map(r=>'<div class="tt-toll-row"><div><strong>'+esc(r.name)+'</strong><div class="small muted">'+esc(r.note)+'</div>'+(r.url?'<a class="small" href="'+esc(r.url)+'" target="_blank" rel="noopener noreferrer">Fuente oficial</a>':'')+'</div><strong>'+esc(ttRangeText(r.min,r.max,r.currency))+'</strong></div>').join('');
}

