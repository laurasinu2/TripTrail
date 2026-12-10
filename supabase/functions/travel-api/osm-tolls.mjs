// OSM tags are evidence, not a worldwide tariff catalogue. Ambiguous charges remain null.
export const TOLL_MESSAGES={free:'No tolls \u2014 \u20ac0',unknown:'Toll information unavailable.',unpriced:'This route contains toll roads, but pricing information is currently unavailable.'};
const xy=p=>[p[0]*Math.PI/180*6378137,6378137*Math.log(Math.tan(Math.PI/4+p[1]*Math.PI/360))];
const loc=e=>e.type==='node'?[e.lon,e.lat]:e.center?[e.center.lon,e.center.lat]:e.geometry?.[0]?[e.geometry[0].lon,e.geometry[0].lat]:null;
const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<85;
export function routeTiles(route,max=48){
 const tiles=new Map();let truncated=false;
 const add=p=>{const x=Math.floor(p[0]*100),y=Math.floor(p[1]*100);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){const key=(x+dx)+':'+(y+dy);if(!tiles.has(key)&&tiles.size>=max){truncated=true;continue}tiles.set(key,[ (y+dy)/100,(x+dx)/100,(y+dy+1)/100,(x+dx+1)/100])}};
 const ranges=route.tollSections?.length?route.tollSections.map(s=>[Math.max(0,s.start-1),Math.min(route.geometry.length-1,s.end+1)]):[[0,route.geometry.length-1]];
 for(const [start,end] of ranges){for(let i=start;i<=end;i++){const p=route.geometry[i];if(!valid(p)){truncated=true;continue}add(p);if(i>start){const a=route.geometry[i-1],n=Math.ceil(Math.max(Math.abs(p[0]-a[0]),Math.abs(p[1]-a[1]))/.004);if(n>10000){truncated=true;continue}for(let j=1;j<n;j++){add([a[0]+(p[0]-a[0])*j/n,a[1]+(p[1]-a[1])*j/n]);if(truncated&&tiles.size>=max)break}}if(truncated&&tiles.size>=max)break}if(truncated)break}
 return {tiles:[...tiles.entries()].map(([key,bbox])=>({key,bbox})),truncated};
}
export function overpassQuery(tiles){
 if(!tiles.length||tiles.length>12)throw new Error('Invalid Overpass query bounds.');
 const boxes=tiles.map(t=>t.bbox.map(n=>Number(n).toFixed(5)).join(','));
 return `[out:json][timeout:18][maxsize:16777216];(${boxes.map(b=>`node[barrier=toll_booth](${b});node[highway=toll_gantry](${b});`).join('')})->.booths;(${boxes.map(b=>`nwr[~"^(toll(:.*)?|charge(:.*)?)$"~"."](${b});nwr[fee=yes][highway](${b});`).join('')}.booths;way(bn.booths););out body geom 500;`;
}
export function routeIndex(route){
 const segments=[],grid=new Map();let limited=false;
 for(let i=1;i<route.geometry.length;i++){
  if(!valid(route.geometry[i-1])||!valid(route.geometry[i])){limited=true;continue}const a=xy(route.geometry[i-1]),b=xy(route.geometry[i]),n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/40));
  if(segments.length+n>100000){limited=true;break}
  for(let j=0;j<n;j++){const from=[a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n],to=[a[0]+(b[0]-a[0])*(j+1)/n,a[1]+(b[1]-a[1])*(j+1)/n],s={from,to,position:i-1+j/n,scale:1/n},id=segments.length;segments.push(s);for(let x=Math.floor(Math.min(from[0],to[0])/100);x<=Math.floor(Math.max(from[0],to[0])/100);x++)for(let y=Math.floor(Math.min(from[1],to[1])/100);y<=Math.floor(Math.max(from[1],to[1])/100);y++){const key=x+':'+y;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(id)}}
 }
 function nearest(point){if(!valid(point))return null;const p=xy(point),x=Math.floor(p[0]/100),y=Math.floor(p[1]/100);let best=null;
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const id of grid.get((x+dx)+':'+(y+dy))||[]){const s=segments[id],vx=s.to[0]-s.from[0],vy=s.to[1]-s.from[1],t=Math.max(0,Math.min(1,((p[0]-s.from[0])*vx+(p[1]-s.from[1])*vy)/(vx*vx+vy*vy||1))),d=Math.hypot(p[0]-s.from[0]-t*vx,p[1]-s.from[1]-t*vy);if(d<=4&&(!best||d<best.distance))best={distance:d,position:s.position+t*s.scale}}return best;
 }
 return {nearest,limited};
}
function geometryOf(e){if(e.type==='node')return [loc(e)];if(e.geometry)return e.geometry.map(p=>[p.lon,p.lat]);return (e.members||[]).flatMap(m=>(m.geometry||[]).map(p=>[p.lon,p.lat]))}
export function matchElements(route,elements){
 const index=routeIndex(route),ways=new Map();
 for(const e of elements.filter(e=>e.type==='way')){const points=geometryOf(e),matches=points.map(index.nearest),known=matches.filter(Boolean);if(known.length>=2){const first=known[0].position,last=known.at(-1).position,forward=last>=first;if(e.tags?.oneway==='yes'&&!forward)continue;ways.set(String(e.id),{element:e,start:Math.min(...known.map(p=>p.position)),end:Math.max(...known.map(p=>p.position)),full:matches.every(Boolean),direction:forward?'forward':'backward'})}}
 const matched=[];
 for(const e of elements){let match;
  if(e.type==='node'){if(!(e.tags?.barrier==='toll_booth'||e.tags?.highway==='toll_gantry'||Object.keys(e.tags||{}).some(k=>k==='toll'||k.startsWith('toll:'))))continue;const near=index.nearest(loc(e));if(!near||near.distance>2)continue;const parent=[...ways.values()].find(w=>(w.element.nodes||[]).some(id=>String(id)===String(e.id)));if(!parent)continue;match={start:near.position,end:near.position,full:true,direction:parent.direction,parent:String(parent.element.id)}}
  else if(e.type==='way')match=ways.get(String(e.id));
  // Area membership is not sufficient proof that a road charge applies to this vehicle.
  if(!match)continue;
  const tags=e.tags||{};if(!(tags.toll||tags['toll:hgv']||tags.charge||tags['charge:motorcar']||tags['charge:hgv']||tags.barrier==='toll_booth'||tags.highway==='toll_gantry'||tags.fee==='yes'))continue;
  matched.push({element:e,...match});
 }
 return {matched,limited:index.limited};
}
export function parseCharge(tags,vehicle={type:'car',class:'standard',payment:'cash'},full=true){
 const mode=vehicle.type==='truck'?'hgv':vehicle.type==='foot'?'foot':vehicle.type==='bicycle'?'bicycle':'motorcar';
 const raw=tags['charge:'+mode]??tags.charge??null;
 const conditional=Object.keys(tags).some(k=>(k.startsWith('charge')||k.startsWith('toll')||k==='fee:conditional')&&k.endsWith(':conditional'));
 const toll=tags['toll:'+mode]??tags.toll;
 if(conditional)return {price:null,currency:null,raw_charge:raw,reason:'conditional_tariff'};
 if(toll==='no'||tags.fee==='no'&&!tags.toll)return {price:null,currency:null,raw_charge:raw,reason:'vehicle_exempt'};
 if(tags.direction||tags['toll:forward']||tags['toll:backward'])return {price:null,currency:null,raw_charge:raw,reason:'direction_requires_verification'};
 if(!full||vehicle.class&&vehicle.class!=='standard'&&!tags['charge:'+mode])return {price:null,currency:null,raw_charge:raw,reason:'journey_or_vehicle_class_unknown'};
 const paymentTag={cash:'payment:cash',bankCard:'payment:debit_cards',creditCard:'payment:credit_cards',transponder:'payment:electronic_toll_collection'}[vehicle.payment];
 if(paymentTag&&tags[paymentTag]==='no')return {price:null,currency:null,raw_charge:raw,reason:'selected_payment_unavailable'};
 const match=String(raw||'').trim().match(/^(\d+(?:\.\d{1,3})?)\s+([A-Z]{3})(?:\/(?:vehicle|motorcar|hgv|crossing))?$/);
 return match?{price:Number(match[1]),currency:match[2],raw_charge:raw,reason:null}:{price:null,currency:null,raw_charge:raw,reason:raw?'unsupported_charge_format':'price_not_mapped'};
}
export function catalogRecord(e,vehicle,fetched,tariffKey){
 const tags=e.tags||{},p=loc(e),charge=parseCharge(tags,vehicle,true);
 return {tariff_key:tariffKey,osm_type:e.type,osm_id:String(e.id),toll_name:tags.name||tags.ref||'OSM '+e.type+' '+e.id,toll_type:tags.barrier==='toll_booth'?'booth':tags.highway==='toll_gantry'?'gantry':tags.bridge?'bridge':tags.tunnel?'tunnel':'toll_road',country_code:tags['addr:country']||tags['ISO3166-1:alpha2']||null,road_reference:tags.ref||null,latitude:p?.[1]??null,longitude:p?.[0]??null,vehicle_type:vehicle.type,vehicle_class:vehicle.class||'standard',payment_method:vehicle.payment||'unknown',travel_direction:'unknown',...charge,tariff_conditions:{reason:charge.reason},source:'openstreetmap_overpass',source_tags:tags,geometry:e.geometry||[],nodes:e.nodes||[],members:e.members||[],last_fetched_at:fetched};
}
export function summarizeTolls(route,records,coverage=true){
 if(route.confirmedTollFree)return {records:[],status:'toll_free',message:TOLL_MESSAGES.free,total:0,knownTotal:0,currency:'EUR'};
 const applicable=records.filter(r=>r.tariff_conditions?.reason!=='vehicle_exempt'),known=applicable.filter(r=>r.price!==null&&r.price!==undefined),currencies=[...new Set(known.map(r=>r.currency))],currency=currencies.length===1?currencies[0]:null;
 // A priced booth and a priced road containing it may describe the same charge.
 const unique=known.filter(r=>!known.some(other=>other!==r&&other.osm_type==='way'&&r.osm_type==='node'&&other._nodes?.includes(String(r.osm_id))));
 let value=0;for(const r of unique){const f=10**new Intl.NumberFormat('en',{style:'currency',currency:r.currency}).resolvedOptions().maximumFractionDigits;value+=Math.round(r.price*f)/f}
 const hasTolls=route.hasTolls||applicable.length>0;
 const allSectionsPriced=route.tollSections?.length&&route.tollSections.every(s=>known.some(r=>r.osm_type==='way'&&r._full&&r._start<=s.start+.01&&r._end>=s.end-.01));
 const complete=coverage&&unique.length===known.length&&known.length>0&&known.length===applicable.length&&allSectionsPriced&&currencies.length===1;
 const knownTotal=currency&&known.length?value:null;
 return {records,status:complete?'complete':known.length?'partial':hasTolls?'unpriced':'unknown',total:complete?knownTotal:null,knownTotal,currency,message:complete?`Estimated toll cost: ${knownTotal} ${currency}`:known.length?`Known toll costs: ${currency?knownTotal+' '+currency:'see individual currencies'}. Additional toll charges may apply.`:hasTolls?TOLL_MESSAGES.unpriced:TOLL_MESSAGES.unknown};
}
