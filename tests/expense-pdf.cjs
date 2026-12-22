const fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync('expense-pdf.js','utf8');
const money=n=>new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(n);
const h=new Function('money','Blob','const expensesPanel=()=> "";'.replace('const','let')+'let handleAction=()=>{};'+source+';return {expensePdfData,expensePdfDocument,expensePdfLiteral,expensePdfWrap,expensePdfContext,expensesPanel}') (money,Blob);
const a={id:'a',name:'Viaje a los Alpes',car:{name:'Coche rojo'},people:[{id:'p',name:'Laura',share:50},{id:'q',name:'Àlex',share:50}],expenses:[
 {id:'late',title:'Comida',category:'Restaurante',paidBy:'p',date:'2026-12-20',amount:17,shares:[{personId:'p',amountCents:850},{personId:'q',amountCents:850}]},
 {id:'early',title:'Gasolina (Francia)',category:'Gasolina',paidBy:'q',date:'2026-12-18',amount:10.01,shares:[{personId:'p',percent:50},{personId:'q',percent:50}]},
 {id:'s',globalExpenseId:'g',globalTotal:30,amount:20,date:'2026-12-19',title:'Túnel',category:'Peajes',paidBy:'r',payerName:'Marc',shares:[{personId:'p',amountCents:1000},{personId:'q',amountCents:1000}]}
]};
const b={...a,id:'b',car:{name:'Coche azul'},people:[{id:'r',name:'Marc',share:100}],expenses:[{...a.expenses[2],amount:10,shares:[{personId:'r',amountCents:1000}]}]};
const g={id:'g',payload:{...a.expenses[2],amount:30,participants:[{id:'p',name:'Laura',cents:1000},{id:'q',name:'Àlex',cents:1000},{id:'r',name:'Marc',cents:1000}]}};
const car=h.expensePdfData([a],[],false),whole=h.expensePdfData([a,b],[g],true);
assert.equal(car.total,4701);assert.equal(whole.total,5701);assert.equal(whole.rows.length,3);
assert.deepEqual(whole.groups.map(x=>x.date),['2026-12-18','2026-12-19','2026-12-20']);
assert.equal(whole.rows[1].parts.length,3);assert.equal(whole.rows[1].payer,'Marc');
assert.equal(car.rows[0].parts.reduce((s,p)=>s+p.cents,0),1001);
assert.ok(car.rows[1].note.includes('factura completa'));
assert.equal(h.expensePdfData([a,b],[],true).partial,true);
assert.equal(h.expensePdfData([],[],false).total,0);
const missing=h.expensePdfData([{...a,expenses:[{title:'Sin datos',amount:null,date:'invalid'}]}]);
assert.equal(missing.partial,true);assert.equal(missing.rows[0].date,'');
assert.equal(h.expensePdfLiteral('Café (€) \\'),'('+'Caf\\351 \\(\\200\\) \\\\'+')');
(async()=>{
 const compact=h.expensePdfDocument(whole,'Viaje a los Alpes','Todos los coches');
 assert.equal(compact.type,'application/pdf');assert.ok((await compact.text()).startsWith('%PDF-1.4'));
 const expanded=h.expensePdfData([{...a,expenses:Array.from({length:38},(_,i)=>({...a.expenses[0],id:String(i),title:'Gasto '+i+' '+('Comida en la montaña '.repeat(i%4)),shares:Array.from({length:6},(_,j)=>({personId:'p'+j,amountCents:j===5?200:300}))}))}]);
 const long=h.expensePdfDocument(expanded,'Viaje con bastantes gastos','Coche rojo');
 assert.ok(Number((await long.text()).match(/\/Count (\d+)/)[1])>1);
 if(process.argv[2]){fs.writeFileSync(process.argv[2],Buffer.from(await compact.arrayBuffer()));fs.writeFileSync(process.argv[2].replace('.pdf','-long.pdf'),Buffer.from(await long.arrayBuffer()))}
 assert.ok(fs.readFileSync('index.html','utf8').includes('expense-pdf.js'));
 assert.ok(fs.readFileSync('sw.js','utf8').includes('expense-pdf.js'));
 assert.ok(fs.readFileSync('tools/package-pages.mjs','utf8').includes('expense-pdf.js'));
 console.log('PASS: chronological daily expenses, exact saved and legacy shares, shared bill deduplication, per-car scope, partial data, valid multipage PDF and packaging');
})().catch(e=>{console.error(e);process.exitCode=1});
