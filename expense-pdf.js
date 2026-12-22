// Download a real, local A4 PDF of the stored expense ledger. No external service.
function expensePdfCents(value){
 const n=Number(value);return value!==null&&value!==undefined&&value!==''&&Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER/100?Math.round(n*100):null;
}
function expensePdfMoney(cents){return cents==null?'Sin importe':money(cents/100)}
function expensePdfDate(date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return '';
 const d=new Date(date+'T12:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===date?date:'';
}
function expensePdfDay(date){return date?new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z')):'Sin fecha'}
function expensePdfShares(expense,people,cents,names){
 const saved=expense.participants?.length?expense.participants:expense.shares?.length?expense.shares:expense.splitWeights?.length?expense.splitWeights:null;
 const parts=(saved||people.filter(p=>!p.inactive).map(p=>({id:p.id,name:p.name,weight:p.share}))).map(p=>({
  id:p.personId||p.id,name:p.name||expense.splitWeights?.find(x=>x.id===(p.personId||p.id))?.name||names.get(p.personId||p.id)||'Participante sin nombre',
  cents:Number.isSafeInteger(p.amountCents)?p.amountCents:Number.isSafeInteger(p.cents)?p.cents:null,
  weight:Number(p.percent??p.weight??0)
 }));
 if(!parts.length||cents==null)return {parts:[],note:'Reparto no disponible'};
 if(parts.every(p=>p.cents!==null)){
  return {parts,note:parts.reduce((s,p)=>s+p.cents,0)===cents?'':'El reparto guardado no coincide con el importe'};
 }
 // Legacy expenses only stored percentages. Allocate their cents without rounding drift.
 if(parts.some(p=>p.cents!==null||!Number.isFinite(p.weight)||p.weight<0))return {parts,note:'Reparto incompleto'};
 const weight=parts.reduce((s,p)=>s+p.weight,0);
 if(!weight)return {parts,note:'Reparto no disponible'};
 const sign=cents<0?-1:1,absolute=Math.abs(cents);
 const portions=parts.map(p=>{const exact=absolute*p.weight/weight;return {...p,cents:Math.floor(exact),fraction:exact-Math.floor(exact)}});
 let left=absolute-portions.reduce((s,p)=>s+p.cents,0);
 const order=[...portions].sort((a,b)=>b.fraction-a.fraction||String(a.id).localeCompare(String(b.id)));
 for(let i=0;i<left&&i<order.length;i++)order[i].cents++;
 return {parts:portions.map(p=>({...p,cents:p.cents*sign})),note:saved?'':'Reparto estimado según los participantes del coche'};
}
function expensePdfData(trips,globalBills=[],whole=false){
 const names=new Map(),rows=[],seen=new Set(),projections=new Map();
 for(const trip of trips)for(const p of trip.people||[])if(p.name)names.set(p.id,p.name);
 const add=(e,trip,extra='')=>{
  const cents=expensePdfCents(e.amount),split=expensePdfShares(e,trip?.people||[],cents,names);
  const scope=extra||((trips.length>1&&trip)?'Coche: '+(trip.car?.name||'Mi coche'):'');
  rows.push({date:expensePdfDate(e.date),title:e.title||'Sin concepto',category:e.category||'Sin categoría',payer:e.payerName||names.get(e.paidBy)||'Pagador no identificado',cents,parts:split.parts,note:[scope,split.note].filter(Boolean).join(' · ')});
 };
 for(const trip of trips)for(const e of trip.expenses||[]){
  if(whole&&e.globalExpenseId){if(!projections.has(e.globalExpenseId))projections.set(e.globalExpenseId,[]);projections.get(e.globalExpenseId).push({e,trip});continue}
  add(e,trip,e.globalExpenseId&&e.globalTotal!=null?'Parte del coche · factura completa '+expensePdfMoney(expensePdfCents(e.globalTotal)):'');
 }
 if(whole){
  for(const bill of globalBills){
   if(seen.has(bill.id)||!bill.payload)continue;seen.add(bill.id);
   add(bill.payload,null,'Factura compartida');
  }
  // Old/offline projections without the full shared record: keep only their stored amounts.
  for(const [id,items] of projections){
   if(seen.has(id))continue;
   for(const {e,trip} of items)add(e,trip,'Parte disponible · '+(trip.car?.name||'Mi coche')+' · factura compartida sin detalle completo');
  }
 }
 rows.sort((a,b)=>(a.date||'9999-99-99').localeCompare(b.date||'9999-99-99')||String(a.category).localeCompare(String(b.category),'es')||String(a.title).localeCompare(String(b.title),'es'));
 const groups=[];
 for(const row of rows){
  if(groups.at(-1)?.date!==row.date)groups.push({date:row.date,rows:[],total:0});
  const group=groups.at(-1);group.rows.push(row);group.total+=row.cents??0;
 }
 return {rows,groups,total:groups.reduce((n,g)=>n+g.total,0),partial:rows.some(r=>r.cents==null||r.note.includes('sin detalle completo'))};
}
function expensePdfContext(){
 const current=state.trip,shared=isShared(current),group=shared?tripGroup(current.id):current.id;
 const ids=shared?new Set(groupCars(current.id).map(c=>c.trip_id)):new Set([current.id]);
 // The admin can export the whole group; members only export the active car.
 const all=shared&&isTripAdmin(current)?[current,...state.trips.filter(t=>t.id!==current.id&&ids.has(t.id)&&isShared(t)&&isTripAdmin(t))]:[current];
 const globals=shared&&isTripAdmin(current)?[...bills.shared.values()].filter(b=>b.group_id===group):[];
 return {current,all,globals,wholeAvailable:all.length>1,groupComplete:all.length===ids.size};
}
// PDF standard Helvetica/WinAnsi encoding preserves Spanish/Catalan and Euro signs.
// For characters outside the built-in font, transliterate when possible.
const EXPENSE_PDF_CP1252={'€':128,'‚':130,'ƒ':131,'„':132,'…':133,'†':134,'‡':135,'ˆ':136,'‰':137,'Š':138,'‹':139,'Œ':140,'Ž':142,'‘':145,'’':146,'“':147,'”':148,'•':149,'–':150,'—':151,'˜':152,'™':153,'š':154,'›':155,'œ':156,'ž':158,'Ÿ':159};
function expensePdfText(value){
 const clean=String(value??'').replace(/[\r\n\t\u00a0\u202f]+/g,' ').replace(/\s+/g,' ').trim();
 return [...clean].map(c=>{
  const n=c.codePointAt(0);if(n>=32&&n<=126||n>=160&&n<=255)return c;
  if(Object.hasOwn(EXPENSE_PDF_CP1252,c))return c;
  const ascii=c.normalize('NFKD').replace(/\p{M}/gu,'');
  return /^[\x20-\x7e]+$/.test(ascii)?ascii:'?';
 }).join('');
}
function expensePdfLiteral(value){
 return '('+[...expensePdfText(value)].map(c=>{
  const b=EXPENSE_PDF_CP1252[c]??c.charCodeAt(0);
  return b>=127?'\\'+b.toString(8).padStart(3,'0'):'()\\'.includes(c)?'\\'+c:c;
 }).join('')+')';
}
function expensePdfWidth(value,size,bold=false){
 const narrow=" ilI.,:;!'|·",wide='MW@%Œœ',medium='ABCDEFGHKNOPQRSTUVXYZ0123456789';
 return [...expensePdfText(value)].reduce((sum,c)=>sum+(narrow.includes(c)?.34:wide.includes(c)?.98:medium.includes(c)?.72:.64),0)*size*(bold?1.04:1);
}
function expensePdfWrap(value,width,size,bold=false){
 const words=expensePdfText(value).split(' '),lines=[];let line='';
 for(let word of words){
  if(line&&expensePdfWidth(line+' '+word,size,bold)<=width){line+=' '+word;continue}
  if(line){lines.push(line);line=''}
  while(word&&expensePdfWidth(word,size,bold)>width){
   let i=1;while(i<word.length&&expensePdfWidth(word.slice(0,i+1),size,bold)<=width)i++;
   lines.push(word.slice(0,i));word=word.slice(i);
  }
  line=word;
 }
 if(line||!lines.length)lines.push(line);return lines;
}
function expensePdfDocument(report,tripName,scope){
 const W=595.28,H=841.89,M=36,R=W-M,body=R-M,bottom=H-62,cols=[M,M+146,M+229,M+315,M+387,R],pages=[];
 const dark='0.08 0.15 0.19',muted='0.31 0.38 0.42',teal='0.03 0.43 0.40',rule='0.86 0.89 0.89';
 let ops=[],y=0,page=0;
 const n=v=>Number(v.toFixed(2));
 const text=(x,top,value,size=10,bold=false,color=dark)=>ops.push(color+' rg BT /'+(bold?'F2':'F1')+' '+size+' Tf 1 0 0 1 '+n(x)+' '+n(H-top-size)+' Tm '+expensePdfLiteral(value)+' Tj ET');
 const rect=(x,top,w,h,color)=>ops.push(color+' rg '+n(x)+' '+n(H-top-h)+' '+n(w)+' '+n(h)+' re f');
 const line=(top)=>ops.push(rule+' RG 0.55 w '+M+' '+n(H-top)+' m '+n(R)+' '+n(H-top)+' l S');
 const right=(x,top,value,size=10,bold=false,color=dark)=>text(x-expensePdfWidth(value,size,bold),top,value,size,bold,color);
 function finish(){line(H-49);text(M,H-40,'TripTrail · Gastos registrados',9,false,muted);right(R,H-40,'Página '+page,9,false,muted);pages.push(ops.join('\n')+'\n')}
 function start(){
  if(page)finish();ops=[];page++;
  rect(0,0,W,7,teal);text(M,24,'TripTrail',11,true,teal);
  text(M,44,'Resumen de gastos',page===1?22:17,true);y=page===1?76:69;
  const title=expensePdfWrap(tripName,body,12,true);
  for(const value of title.slice(0,3)){text(M,y,value,12,true);y+=15}
  for(const value of expensePdfWrap(scope,body,10)){text(M,y,value,10,false,muted);y+=13}
  if(page===1){
   y+=8;rect(M,y,body,49,'0.91 0.96 0.95');text(M+12,y+7,'TOTAL DE GASTOS'+(report.partial?' (PARCIAL)':''),9,true,teal);
   text(M+12,y+20,expensePdfMoney(report.total),19,true);right(R-12,y+20,report.rows.length+' '+(report.rows.length===1?'gasto':'gastos'),11,true,teal);y+=60;
  }else y+=9;
 }
 function dayHeader(group,continuation=false){
  const title=expensePdfDay(group.date)+(continuation?' · continuación':'');
  rect(M,y,body,25,'0.90 0.94 0.94');text(M+8,y+6,title,11,true,teal);right(R-8,y+6,expensePdfMoney(group.total),11,true,teal);y+=31;
  ['Concepto','Categoría','Pagado por','Importe','Reparto'].forEach((value,i)=>text(cols[i]+5,y,value,9,true,muted));
  y+=15;line(y);y+=4;
 }
 start();
 if(!report.rows.length){text(M,y+15,'No hay gastos registrados en este ámbito.',12,false,muted)}
 for(const group of report.groups){
  if(y+76>bottom)start();dayHeader(group);
  for(const [index,row] of group.rows.entries()){
   const values=[row.title,row.category,row.payer,expensePdfMoney(row.cents),row.parts.length?row.parts.map(p=>p.name+': '+expensePdfMoney(p.cents)+(p.cents!=null&&row.cents? ' ('+new Intl.NumberFormat('es-ES',{maximumFractionDigits:2}).format(p.cents/row.cents*100)+'%)':'')).join('\n'):'Reparto no disponible'];
   const cells=values.map((value,i)=>String(value).split('\n').flatMap(v=>expensePdfWrap(v,cols[i+1]-cols[i]-10,i===4?9:10,i===0||i===3)));
   const note=row.note?expensePdfWrap(row.note,cols[1]-M-10,8):[];
   if(note.length){cells[0].push(...note.map(v=>({note:v})))}
   const height=Math.max(...cells.map(c=>c.length));
   let at=0;
   // Continue exceptionally long distributions on a new page instead of clipping.
   while(at<height){
    const available=Math.floor((bottom-y-10)/13);
    if(available<1||(at===0&&height<=30&&available<height)){start();dayHeader(group,true);continue}
    const take=Math.min(height-at,available),h=take*13+10;
    if(index%2===0)rect(M,y,body,h,'0.975 0.982 0.982');
    if(at>=cells[0].length)text(cols[0]+5,y+5,expensePdfWrap(row.title+' (cont.)',cols[1]-M-10,9,true)[0],9,true);
    cells.forEach((ls,i)=>ls.slice(at,at+take).forEach((value,j)=>{
     if(typeof value==='object')text(cols[i]+5,y+5+j*13,value.note,8,false,muted);
     else text(cols[i]+5,y+5+j*13,value,i===4?9:10,i===0||i===3);
    }));
    y+=h;line(y);at+=take;
   }
  }
  y+=12;
 }
 finish();
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
 const kids=[];
 for(const stream of pages){
  const id=objs.length+1;kids.push(id+' 0 R');
  objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+W+' '+H+'] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(id+1)+' 0 R >>');
  objs.push('<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
 }
 objs[1]='<< /Type /Pages /Count '+pages.length+' /Kids ['+kids.join(' ')+'] >>';
 let pdf='%PDF-1.4\n',offsets=[0];
 for(const [i,obj] of objs.entries()){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'}
 const xref=pdf.length;
 pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return new Blob([pdf],{type:'application/pdf'});
}
function downloadExpensePdf(whole=false){
 const context=expensePdfContext(),trips=whole&&context.wholeAvailable?context.all:[context.current];
 whole=whole&&context.wholeAvailable;
 const report=expensePdfData(trips,whole?context.globals:[],whole);
 if(whole&&!context.groupComplete)report.partial=true;
 const scope=whole?'Todos los coches accesibles'+(!context.groupComplete?' (listado parcial)':''):'Coche: '+(context.current.car?.name||'Mi coche')+' · gastos imputados';
 const blob=expensePdfDocument(report,context.current.name||'Viaje',scope);
 downloadBlob(blob,'gastos-'+(slug(context.current.name)||'viaje')+(whole?'':'-'+(slug(context.current.car?.name)||'coche'))+'.pdf');
}
function openExpensePdf(){
 const context=expensePdfContext();
 if(!context.wholeAvailable){downloadExpensePdf();return}
 const tripId=context.current.id,user=account.user?.id;
 const a=modal('Descargar resumen de gastos',`<div class="field"><label for="expense-pdf-scope">Gastos incluidos</label><select id="expense-pdf-scope"><option value="all">Todos los coches accesibles</option><option value="car">Solo ${esc(context.current.car?.name||'este coche')}</option></select></div><p class="small muted">El PDF incluye concepto, categoría, pagador, importe, reparto por persona y subtotal por día.</p>`,[{id:'cancel',label:'Cancelar'},{id:'save',label:'Descargar PDF',class:'primary'}]);
 a.cancel.onclick=closeModal;
 a.save.onclick=()=>{try{if(state.trip?.id!==tripId||account.user?.id!==user)throw new Error('El viaje activo ha cambiado.');downloadExpensePdf($('#expense-pdf-scope').value==='all');closeModal()}catch(error){alert(error.message)}};
}
const expensePanelBeforePdf=expensesPanel;
expensesPanel=function(){
 return expensePanelBeforePdf().replace('<button class="btn primary" data-act="add-expense">＋ Gasto</button>','<div class="row wrap expense-pdf-actions"><button class="btn" type="button" data-act="expense-pdf" title="Descargar resumen de gastos en PDF" aria-label="Descargar resumen de gastos en PDF">↓ PDF</button><button class="btn primary" data-act="add-expense">＋ Gasto</button></div>');
};
const actionBeforeExpensePdf=handleAction;
handleAction=async function(d){
 if(d.act==='expense-pdf'){try{openExpensePdf()}catch(error){alert('No se pudo generar el PDF: '+error.message)}return}
 return actionBeforeExpensePdf(d);
};
