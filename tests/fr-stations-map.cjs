function fakeDocument(){
 function el(tag){return {tag,textContent:'',children:[],listeners:{},value:'',append(...nodes){this.children.push(...nodes)},replaceChildren(...nodes){this.children=nodes},setAttribute(){},addEventListener(name,fn){this.listeners[name]=fn}}}
 return {createElement:el,addEventListener(){}};
}
function content(e){return [e.textContent,...e.children.map(content)].join(' ')}
function findTag(e,tag){if(e.tag===tag)return e;for(const child of e.children){const found=findTag(child,tag);if(found)return found}}
const fs=require('node:fs'),assert=require('node:assert/strict');
const tjs=fs.readFileSync('fr-tariffs.js','utf8'),mjs=fs.readFileSync('fr-pdf-tariffs.js','utf8')+fs.readFileSync('fr-stations-map.js','utf8'),rjs=fs.readFileSync('routing-options.js','utf8');
const helper=rjs.slice(rjs.indexOf('function tollValidCoord('),rjs.indexOf('// ORS country IDs'));
const h=new Function('document','priceText','routeSignature','const routeProfile=t=>t?.tollOptions?.profile||"driving-car";'+helper+tjs+mjs+';return {frGroupStations,frOfficialRoute,frParseTariffs,frParseStations,frIsFrenchTollPoint,frLegSpatialIndex,FR_TARIFF_SOURCES,frStationLayerItems,frHideVectorTolls,frOfficialPopup,frPDFLookup,frPDFStationReference,frBudgetForRoute,frFrenchPaidRanges,frSubtractRanges,frPDFIndex,frClipGeometry,frSegmentPieces,frDisplaySegments,frSegmentPopup}')(fakeDocument(),(price,currency)=>price.toFixed(2)+' '+currency,()=> 'test');
const groups=h.frGroupStations([{name:'ALPHA',display:'Alpha Entrée',coord:[2,46]},{name:'ALPHA',display:'Alpha Sortie',coord:[2.0003,46]},{name:'BETA',display:'Beta',coord:[2.13,46]},{name:'FAR',display:'Far',coord:[3,47]}]);
assert.equal(groups.length,3);assert.equal(groups[0].members.length,2);
const csv='gare_entree,gare_sortie,distance_tarifaire_km,tarif_classe_1,tarif_classe_2,tarif_classe_3,tarif_classe_4,tarif_classe_5\nALPHA,BETA,10,12.5,20,30,40,6\nBETA,ALPHA,10,13,21,31,41,7';
const table=h.frParseTariffs(csv,h.FR_TARIFF_SOURCES[0]),leg={geometry:[[2,46],[2.065,46],[2.13,46]],legKey:'["a","b"]',countryRanges:[[0,2,70]],tollSections:[{start:0,end:2}],tollCoverage:true},t={stops:[{id:'a',date:'2026-12-20'},{id:'b',date:'2026-12-20'}]};
const q=h.frOfficialRoute(t,[leg],groups,[table],1);
assert.equal(q.hits.length,2);assert.equal(q.candidates.length,1);assert.equal(q.total,12.5);
assert.equal(h.frOfficialRoute(t,[leg],groups,[table],2).total,20);
assert.equal(h.frOfficialRoute(t,[{...leg,tollSections:[],confirmedTollFree:true}],groups,[table],1).hits.length,0);
assert.equal(h.frOfficialRoute(t,[{...leg,countryRanges:[[0,2,193]]}],groups,[table],1).hits.length,0);
assert.equal(h.frIsFrenchTollPoint({position:1,legKey:leg.legKey,coord:[2.065,46]},[leg]),true);
assert.equal(h.frIsFrenchTollPoint({position:1,legKey:leg.legKey,coord:[2.065,46]},[{...leg,countryRanges:[[0,2,193]]}]),false);
assert.ok(h.frLegSpatialIndex(leg.geometry)([2.065,46]));assert.equal(h.frLegSpatialIndex(leg.geometry)([2.065,46.01]),null);
const map={getBounds:()=>({pad:()=>({contains:()=>true}),getEast:()=>5,getWest:()=>1,getNorth:()=>48,getSouth:()=>44}),getZoom:()=>9,latLngToContainerPoint:p=>({x:(p[1]-2)*1000,y:p[0]*1000})};
assert.equal(h.frStationLayerItems(map,groups,q,t,true).length,3);assert.equal(h.frStationLayerItems({...map,getZoom:()=>5},groups,q,t,true).length,2);assert.equal(h.frHideVectorTolls(map),true);
assert.ok(fs.readFileSync('tools/package-pages.mjs','utf8').includes("'fr-stations-map.js'"));
assert.ok(fs.readFileSync('sw.js','utf8').includes('fr-stations-map.js?v='+fs.readFileSync('sw.js','utf8').match(/triptrail-v(\d+)/)[1]));
console.log('PASS: official station grouping, route proximity, automatic price class, non-French preservation, visibility and packaging');

const future={stops:[{id:'a',date:'2027-07-01'},{id:'b',date:'2027-07-01'}]};
const fq=h.frOfficialRoute(future,[leg],groups,[table],1);
assert.equal(fq.candidates[0].referenceOnly,true);assert.equal(fq.total,null);assert.equal(fq.referenceTotal,12.5);
const folder='data/fr-tariffs/';
if(fs.existsSync(folder+'stations-2025.csv')){
 const stations=h.frParseStations(fs.readFileSync(folder+'stations-2025.csv','utf8')),realGroups=h.frGroupStations(stations);
 assert.equal(stations.length,1266);assert.ok(realGroups.length<stations.length&&realGroups.length>600);
 const area=h.frParseTariffs(fs.readFileSync(folder+'area-2026-02.csv','utf8'),h.FR_TARIFF_SOURCES[1]),aprr=h.frParseTariffs(fs.readFileSync(folder+'aprr-2026-02.csv','utf8'),h.FR_TARIFF_SOURCES[0]);
 // Synthetic connectors between actual station coordinates: prove the price integration without claiming a road geometry test.
 for(const [a,b,price,tariffTable] of [['AIX NORD','RUMILLY',1.7,area],['BEAUPONT','BEAUREPAIRE',2.6,aprr]]){
  const aa=realGroups.find(g=>g.names.has(a)),bb=realGroups.find(g=>g.names.has(b));
  assert.ok(aa&&bb);
  const road={...leg,geometry:[aa.coord,[(aa.coord[0]+bb.coord[0])/2,(aa.coord[1]+bb.coord[1])/2],bb.coord]};
  const real=h.frOfficialRoute(t,[road],[aa,bb],[tariffTable],1);
  assert.equal(real.candidates.length,1);assert.equal(real.candidates[0].price,price);
  console.log(tariffTable.source.id+': '+a+' → '+b+' = '+price+' EUR (original CSV, synthetic road fixture)');
 }
 console.log('Official source: '+stations.length+' points, '+realGroups.length+' spatial groups');
}

const unrelated={...q.candidates[0],entryId:'other-entry',exitId:'other-exit',fromName:'Unrelated A',toName:'Unrelated B',price:99};
const full={...q,candidates:[...q.candidates,unrelated],total:111.5};
const pa=h.frOfficialPopup(groups[0],[groups[0]],full,t,true),pb=h.frOfficialPopup(groups[1],[groups[1]],full,t,true),pf=h.frOfficialPopup(groups[2],[groups[2]],full,t,false);
assert.ok(!content(pa).includes('12.50 EUR'));
assert.ok(content(pa).includes('Entrada'));
assert.ok(content(pb).includes('Salida'));
assert.ok(!content(pa).includes('Unrelated'));
assert.ok(!content(pa).includes('111.50'));
assert.ok(!content(pf).includes('12.50 EUR'));
assert.ok(!content(pf).includes('99.00 EUR'));
const clustered=h.frOfficialPopup(groups[2],[groups[2],groups[0]],full,t,false),select=findTag(clustered,'select');
assert.ok(select);assert.ok(!content(clustered).includes('12.50 EUR'));
select.value=groups[0].id;select.listeners.change();
assert.ok(content(clustered).includes('Entrada hacia'));assert.ok(!content(clustered).includes('12.50 EUR'));assert.ok(!content(clustered).includes('99.00 EUR'));
console.log('PASS: station-specific popups, no unrelated prices or trip subtotal, explicit grouped-station selection');

const per={names:new Set(['LE PERTHUS']),coord:[2.88,42.46]},vienne={names:new Set(['VIENNE']),coord:[4.87,45.52]};
assert.equal(h.frPDFLookup(per,vienne,1,'2026-12-20',470).price,55.5);
assert.equal(h.frPDFLookup(per,vienne,2,'2026-12-20',470),null);
assert.equal(h.frPDFLookup(per,vienne,1,'2027-07-01',470).referenceOnly,true);
assert.equal(h.frPDFLookup(per,vienne,1,'2026-12-20',100),null);
const budget=h.frBudgetForRoute([leg],[],1,[]);
assert.ok(budget.available&&budget.min>0&&budget.max>budget.min);
const complete=h.frBudgetForRoute([leg],q.candidates,1,q.hits);
assert.equal(complete.remainingKm,0);assert.equal(complete.min,12.5);assert.equal(complete.max,12.5);
const partial=h.frBudgetForRoute([leg],[{...q.candidates[0],entryKm:2,exitKm:6}],1,q.hits);
assert.ok(partial.remainingKm>0&&partial.remainingKm<budget.paidKm);
assert.equal(h.frBudgetForRoute([{...leg,countryRanges:[[0,2,193]]}],[],1,[]).available,false);
assert.equal(h.frBudgetForRoute([{...leg,countryRanges:[]}],[],1,[]).unknown,true);
assert.equal(h.frPDFStationReference({names:new Set(['MONTESSON BPV SENS 1'])},1).price,10.8);
assert.ok(h.frPDFIndex.length>200);
console.log('PASS: selected PDF tariffs, unsupported classes, reference dates, France-only remaining distance and non-overlapping budget');

const routeQ={...q,cache:{legs:[leg]}},segments=h.frDisplaySegments(routeQ,t);
assert.equal(segments.length,1);assert.equal(segments[0].kind,'pair');
assert.equal(segments[0].pieces[0].coords.length,3);
assert.ok(content(h.frSegmentPopup(segments[0],routeQ)).includes('12.50 EUR'));
assert.ok(content(h.frSegmentPopup(segments[0],routeQ)).includes('Salida: Beta'));
assert.equal(h.frDisplaySegments(routeQ,t,'2026-12-21').length,0);
const missingQ={...routeQ,candidates:[],budget};
const dashed=h.frDisplaySegments(missingQ,t);assert.equal(dashed[0].kind,'estimate');
assert.ok(content(h.frSegmentPopup(dashed[0],missingQ)).includes('no es el precio de una cabina'));
const clip=h.frClipGeometry([[2,46],[2.065,46],[2.13,46]],2,8);
assert.equal(clip.length,3);assert.ok(clip[0][0]>2&&clip.at(-1)[0]<2.13);
const nextLeg={...leg,legKey:'["b","c"]',geometry:[[2.13,46],[2.195,46],[2.26,46]]},twoDays={stops:[...t.stops,{id:'c',date:'2026-12-21'}]};
const both=h.frSegmentPieces([leg,nextLeg],twoDays,2,18);
assert.equal(both.length,2);assert.equal(h.frSegmentPieces([leg,nextLeg],twoDays,2,18,'2026-12-21').length,1);
assert.equal(h.frIsFrenchTollPoint({position:1,legKey:leg.legKey,coord:[2.065,46],record:{toll_type:'tunnel'}},[leg]),false);
console.log('PASS: selectable toll geometry, fractional boundaries, day filtering, station prices separated, special infrastructure preserved');

const eu=new Function('document','const routeProfile=()=> "driving-car";const routeSignature=()=> "test";const vignettePlan=()=>[];const vignetteRoadSections=l=>l.tollSections||[];const priceText=(v,c)=>v+" "+c;'+helper+tjs+mjs+fs.readFileSync('europe-tolls.js','utf8')+';return {TT_ALPINE,ttTunnelPrice,ttAlpineCharges,ttItalianEstimates,ttTollAugment,ttTollBreakdown,ttPairTunnelReturns,ttTunnelPopup}')(fakeDocument());
const mb={geometry:[[6.86,45.88],[6.914,45.854],[6.99,45.82]],countryRanges:[[0,1,70],[1,2,97]],tollSections:[{start:0,end:2}],legKey:'["a","b"]'};
const mt={...t,routeCache:{signature:'test',legs:[mb],hasTolls:true}};
const ts=eu.ttAlpineCharges(mt,[mb],1);
assert.equal(ts.length,1);assert.equal(ts[0].min,55.5);
assert.equal(eu.ttAlpineCharges(mt,[{...mb,tollSections:[]}],1).length,0);
assert.equal(eu.ttAlpineCharges(mt,[{...mb,countryRanges:[[0,2,70]]}],1).length,0);
assert.equal(eu.ttTunnelPrice(eu.TT_ALPINE[0],97,1,'2026-12-20').min,56.4);
assert.equal(eu.ttTunnelPrice(eu.TT_ALPINE[0],97,1,'2027-01-02').referenceOnly,true);
assert.equal(eu.ttTunnelPrice(eu.TT_ALPINE[3],193,1,'2026-12-19').min,35);
assert.equal(eu.ttTunnelPrice(eu.TT_ALPINE[3],193,1,'2026-07-01').min,17);
const aug=eu.ttTollAugment({candidates:[],vehicleClass:1,hits:[]},mt,[mb]),bd=eu.ttTollBreakdown(mt,aug);
assert.equal(bd.rows.filter(r=>r.name==='Túnel del Mont Blanc').length,1);
assert.ok(bd.totals[0].min>=55.5);
assert.ok(eu.ttItalianEstimates(mt,[mb],ts,1).reduce((n,r)=>n+r.km,0)<eu.ttItalianEstimates(mt,[mb],[],1)[0].km);
assert.equal(eu.ttTollBreakdown({...mt,routeCache:null},null).pending,true);
assert.ok(fs.readFileSync('tools/package-pages.mjs','utf8').includes("'europe-tolls.js'"));
console.log('PASS: Alpine tunnel directions, free-pass rejection, seasonal rates, budget exclusion and summary');


const back={...mb,geometry:[...mb.geometry].reverse(),countryRanges:[[0,1,97],[1,2,70]],legKey:'["b","c"]'};
const returnTrip={stops:[{id:'a',date:'2026-12-18'},{id:'b',date:'2026-12-18'},{id:'c',date:'2026-12-25'}],routeCache:{signature:'test',legs:[mb,back],hasTolls:true}};
const paired=eu.ttAlpineCharges(returnTrip,[mb,back],1);
assert.deepEqual(paired.map(p=>p.min),[69.2,0]);
assert.equal(paired[0].ticket.expiry,'2026-12-25');
assert.ok(content(eu.ttTunnelPopup(paired)).includes('Compra el billete de ida y vuelta'));
assert.ok(content(eu.ttTunnelPopup(paired)).includes('No compres otro'));
assert.equal(eu.ttTollBreakdown(returnTrip,{tunnels:paired}).rows.filter(r=>r.name==='Túnel del Mont Blanc').reduce((n,r)=>n+r.min,0),69.2);
const expired={...returnTrip,stops:[...returnTrip.stops.slice(0,2),{id:'c',date:'2026-12-26'}]};
assert.deepEqual(eu.ttAlpineCharges(expired,[mb,back],1).map(p=>p.min),[55.5,56.4]);
const noDate={...returnTrip,stops:[...returnTrip.stops.slice(0,2),{id:'c',date:''}]};
assert.ok(!eu.ttAlpineCharges(noDate,[mb,back],1).some(p=>p.ticket));
const first={...paired[0],ticket:null,ticketRole:null,min:55.5,max:55.5},second={...paired[1],ticket:null,ticketRole:null,min:56.4,max:56.4,currency:'EUR'};
assert.ok(!eu.ttPairTunnelReturns([first,{...first,date:'2026-12-20'}],1).some(p=>p.ticket));
assert.deepEqual(eu.ttPairTunnelReturns([{...second,date:'2026-12-18'},{...first,date:'2026-12-25'}],1).map(p=>p.min),[70.4,0]);
const gsb=eu.TT_ALPINE.find(r=>r.id==='grand-st-bernard');
const swiss=eu.ttPairTunnelReturns([{...first,rule:gsb,direction:'193>97',entryCountry:193,currency:'CHF',min:32,max:32},{...second,rule:gsb,direction:'97>193',entryCountry:97,currency:'EUR',min:33.5,max:33.5}],1);
assert.deepEqual(swiss.map(p=>[p.min,p.currency]),[[51,'CHF'],[0,'CHF']]);
console.log('PASS: tunnel return ticket, seventh-day boundary, direction, missing date, currency-safe return, map purchase alert');
