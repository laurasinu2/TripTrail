// Selected published tariff facts transcribed from the three user-supplied PDFs.
// No distance is published in these grids. Route matching uses explicit names and a geometric sanity check.
// Blank cells are not free roads. The VINCI file is class 1 only.
const FR_PDF_SOURCES={
 ASF:{id:'ASF / VINCI',file:'C1-TARIFS-WEB-2026-maille_maj062026.pdf',validFrom:'2026-06-01',validUntil:'2027-01-31'},
 SANEF:{id:'Sanef',file:'2026_02-Grille-Sanef.pdf',validFrom:'2026-02-01',validUntil:'2027-01-31'},
 SAPN:{id:'SAPN',file:'2026_02-Grille-SAPN.pdf',validFrom:'2026-02-01',validUntil:'2027-01-31'}
};
const FR_ASF_P2_COLS='Vienne|Chanas|Tain|Valence nord|Valence sud|Loriol|Montelimar nord|Montelimar sud|Bollene|Orange nord|Orange|Roquemaure|Remoulins|Nimes est|Nimes ouest|Nimes centre|Nimes Garons|Arles|Gallargues|Lunel'.split('|');
const FR_ASF_P2_ROWS=
'Sete|35.2,29,26.3,25.3,24.9,21.7,20.2,17.4,15.6,12,11.8,10.8,8.8,6.4,5.6,5.7,6.7,9.6,3.8,3.4\n'+
'Agde Pezenas|37.8,31.8,28.7,27.6,27.3,24.2,22.5,19.7,18.2,14.4,14.3,13.2,11.3,8.8,8,8.2,9.3,12.1,6.2,5.7\n'+
'Beziers Cabrials|38.9,33,30.3,28.7,28.4,25.5,23.9,21.1,19.6,16,15.9,14.4,12.9,10.2,9.6,9.8,10.4,13.2,7.3,7.1\n'+
'Beziers ouest|39.3,33.6,30.9,29.3,29,26.2,24.9,21.8,20.3,16.6,16.5,15.1,13.7,10.9,10.4,10.5,11,14.1,8.2,7.8\n'+
'Narbonne est|43.3,37.4,34.6,33.4,33,29.9,28.4,25.6,24.1,20.2,20.1,19.2,17.4,14.6,14,14.1,14.8,17.9,11.9,11.5\n'+
'Narbonne sud|43.5,37.6,34.8,33.6,33.2,30.1,28.6,25.8,24.3,20.4,20.3,19.4,17.6,14.8,14.2,14.3,15,18.1,12.1,11.7\n'+
'Sigean|45.6,39.5,36.7,35.5,35.1,32.2,30.7,27.9,26.6,23,22.9,21.2,19.8,17,16.3,16.5,17.5,20.4,14.3,14.1\n'+
'Leucate|46.1,40.8,38,36.3,35.9,33.5,32,28.9,27.5,23.6,23.5,22.6,20.8,18.4,17.6,17.8,18.5,21.5,15.4,15.1\n'+
'Perpignan nord|50.5,44.8,42.2,40.7,40.3,37.6,36,32.9,31.3,27.6,27.5,26.5,24.9,22.3,21.6,21.8,22.3,25.5,19.5,19.2\n'+
'Perpignan sud|50.7,45,42.4,40.9,40.5,37.8,36.2,33.1,31.5,27.8,27.7,26.7,25.1,22.5,21.8,22,22.5,25.8,19.7,19.4\n'+
'Le Perthus|55.5,50.8,48.1,46.1,45.7,43.4,41.2,38.5,37.2,32.9,32.7,31.8,30.4,28.1,27.4,27.6,28.2,31.3,25.3,24.9';
// The other Le Boulou rows are deliberately not conflated: the PDF distinguishes open/closed systems.
const FR_PDF_PAIRS=[
 ['ASF',1,'Vienne','Baillargues',[32.8]],['ASF',1,'Vienne','Saint Martin De Crau',[30.6]],['ASF',1,'Vienne','Lancon',[28.1]],['ASF',1,'Vienne','Arles',[27.6]],['ASF',1,'Saint Martin De Crau','Lancon',[5.2]],['ASF',1,'Arles','Baillargues',[7.4]],
 ['ASF',3,'Montpellier Saint Jean De Vedas','Beziers Cabrials',[4.9]],['ASF',3,'Montpellier Saint Jean De Vedas','Le Perthus',[23.1]],['ASF',3,'Beziers Cabrials','Le Perthus',[15.9]],
 ['SANEF',2,'Herquelingue','Amblainville',[25,37.1]],['SANEF',2,'Setques','Courcy',[26.6,38.7]],['SANEF',2,'Fresnes','Chamant',[18.9,27.5]],['SANEF',2,'Coutevroult','Schwindratzheim',[44.7,68.8]],['SANEF',2,'Coutevroult','Ormes',[12.6,18.7]],
 ['SAPN',2,'Bolbec','Fecamp',[1.6,2.7,2.8,4.7,1.1]],['SAPN',2,'Bolbec','Yvetot',[3.5,4.6,6.1,8.3,1.6]],['SAPN',2,'Bolbec','Yerville',[3.1,4.5,6.1,8.3,1.6]],['SAPN',2,'Fecamp','Yvetot',[1.9,2.8,3.5,4.9,.9]],['SAPN',2,'Fecamp','Yerville',[1.9,2.8,3.5,4.8,.9]],
 ['SAPN',2,'Beuzeville','Incarville',[7,10.7,14.6,21.2,4.1]],['SAPN',2,'Beuzeville','Heudebouville',[7.1,10.7,14.7,21.7,4.1]],['SAPN',2,'Incarville','Heudebouville',[2.5,3.9,5.5,7.9,1.6]]
];
// Only the explicit fixed-price tariff at the station; no arbitrary allocation of a corridor toll.
const FR_PDF_FIXED=[{source:FR_PDF_SOURCES.SAPN,page:2,name:'Montesson',prices:[10.8,20.8,37.2,45.7,5.5],note:'Tarifa base; puede aplicarse la reducida según hora y día.'}];
function frPDFKey(s){return frAliasKey(s).replace(/\bBPV\b/g,' ').replace(/\b(?:ENTREE|SORTIE)\b/g,' ').replace(/\bSENS [12]\b/g,' ').replace(/\s+/g,' ').trim()}
function frPDFPairs(){
 const list=FR_PDF_PAIRS.map(([id,page,a,b,prices])=>({source:FR_PDF_SOURCES[id],page,a,b,prices}));
 for(const line of FR_ASF_P2_ROWS.split('\n')){
  const [a,values]=line.split('|'),prices=values.split(',').map(Number);
  if(prices.length!==FR_ASF_P2_COLS.length)throw Error('Matriz ASF incompleta');
  FR_ASF_P2_COLS.forEach((b,i)=>{if(b!=='Orange')list.push({source:FR_PDF_SOURCES.ASF,page:2,a,b,prices:[prices[i]]})});
 }
 return list;
}
const frPDFIndex=frPDFPairs();
function frPDFGroupKeys(g){return new Set([...g.names].map(frPDFKey))}
function frPDFLookup(a,b,vehicleClass,date,km,entryDate=date){
 const ka=frPDFGroupKeys(a),kb=frPDFGroupKeys(b),direct=tollDistanceM(a.coord,b.coord)/1000;
 if(!Number.isFinite(km)||!Number.isFinite(direct)||direct<.05||km<direct*.9||km>Math.max(direct*1.65,direct+6))return null;
 const matches=frPDFIndex.filter(p=>Number.isFinite(p.prices[vehicleClass-1])&&((ka.has(frPDFKey(p.a))&&kb.has(frPDFKey(p.b)))||(ka.has(frPDFKey(p.b))&&kb.has(frPDFKey(p.a)))));
 if(matches.length!==1)return null;
 const m=matches[0],source=m.source,valid=[date,entryDate].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&d>=source.validFrom&&d<=source.validUntil);
 return {from:[...ka][0],to:[...kb][0],price:m.prices[vehicleClass-1],vehicleClass,source,page:m.page,referenceOnly:!valid,publishedGrid:true};
}
function frPDFStationReference(g,vehicleClass){
 const names=frPDFGroupKeys(g),m=FR_PDF_FIXED.find(p=>names.has(frPDFKey(p.name))&&Number.isFinite(p.prices[vehicleClass-1]));
 return m?{...m,price:m.prices[vehicleClass-1]}:null;
}
// Calibration: 25th percentile APRR and 75th percentile AREA, observed in the supplied
// 2026 CSVs for tariff distances 20–500 km, rounded outwards to centimes per km.
// This is a planning range, not a quote, confidence interval, or tariff cap.
const FR_KM_RATES={1:[.09,.15],2:[.14,.22],3:[.22,.32],4:[.31,.43],5:[.05,.08]};
function frUnionRanges(ranges){
 const out=[];for(const p of ranges.filter(p=>Number.isFinite(p.start)&&Number.isFinite(p.end)&&p.end>p.start).sort((a,b)=>a.start-b.start)){const last=out.at(-1);if(last&&p.start<=last.end)last.end=Math.max(last.end,p.end);else out.push({...p})}return out;
}
function frSubtractRanges(ranges,cuts){
 let out=ranges.map(p=>({...p}));
 for(const c of frUnionRanges(cuts))out=out.flatMap(p=>c.end<=p.start||c.start>=p.end?[p]:[{start:p.start,end:Math.min(c.start,p.end)},{start:Math.max(c.end,p.start),end:p.end}].filter(p=>p.end>p.start));
 return out;
}
function frFrenchPaidRanges(legs){
 let offset=0,unknown=false;const ranges=[];
 for(const leg of legs){
  if(!leg.geometry?.length)continue;
  const at=frRouteKm(leg.geometry),length=at(leg.geometry.length-1);
  if(!Number.isFinite(length))continue;
  const sections=leg.tollSections||[],countries=leg.countryRanges||[];
  if(sections.length&&!countries.length)unknown=true;
  for(const s of sections)for(const r of countries.filter(r=>r[2]===70)){
   const a=Math.max(s.start,r[0]),b=Math.min(s.end,r[1]);if(b>a)ranges.push({start:offset+at(a),end:offset+at(b)});
  }
  offset+=length;
 }
 return {ranges:frUnionRanges(ranges),unknown};
}
function frBudgetForRoute(legs,candidates,vehicleClass,hits,independent=[]){
 const rate=FR_KM_RATES[vehicleClass];if(!rate)return null;
 const original=frFrenchPaidRanges(legs),unknown=original.unknown,ranges=frSubtractRanges(original.ranges,independent.map(p=>({start:p.start,end:p.end}))),priced=candidates.filter(m=>!m.ambiguous);
 // Reference tariffs are included only in the planning budget, never in the current-price subtotal.
 const covered=priced.map(m=>({start:m.entryKm,end:m.exitKm})),left=frSubtractRanges(ranges,covered),round=n=>Math.round(n*100)/100;
 const paidKm=ranges.reduce((n,r)=>n+r.end-r.start,0),remainingKm=left.reduce((n,r)=>n+r.end-r.start,0),known=round(priced.reduce((n,m)=>n+m.price,0));
 if(!ranges.length&&!priced.length)return {available:false,unknown};
 const estimates=left.filter(r=>r.end-r.start>.001).map(r=>({...r,km:r.end-r.start,min:round((r.end-r.start)*rate[0]),max:round((r.end-r.start)*rate[1]),stationIds:[...new Set(hits.filter(h=>h.km>=r.start-.3&&h.km<=r.end+.3).map(h=>h.groupId))]}));
 return {available:true,unknown,paidKm,remainingKm,known,rate,estimates,min:round(known+remainingKm*rate[0]),max:round(known+remainingKm*rate[1]),reference:priced.some(m=>m.referenceOnly)};
}
