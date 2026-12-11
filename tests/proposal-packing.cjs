const assert=require('node:assert/strict'),fs=require('node:fs');
const p=fs.readFileSync('packing-items.js','utf8'),s=fs.readFileSync('route-suggestions.js','utf8'),m=fs.readFileSync('map-pois.js','utf8'),sql=fs.readFileSync('supabase/add-proposal-packing.sql','utf8');
const state={trip:{id:'car',stops:[{id:'confirmed',name:'Confirmed'}]}};
const pending=[{id:'proposal',stop:{name:'Pending',date:''}}];
const h=new Function('state','isShared','pendingSuggestions',p.slice(p.indexOf('function packingActivity('),p.indexOf('function proposalPackingButton('))+';return packingActivity')(state,()=>true,()=>pending);
assert.equal(h('confirmed').name,'Confirmed');assert.equal(h('proposal').id,'proposal');assert.equal(h('proposal').packingProposal,true);assert.equal(h('not-found'),null);
assert.ok(p.includes("'proposal-items':'stop-items'"));assert.ok(s.includes('proposalPackingButton(s)'));assert.ok(s.includes('stopNavigationPopup({...s.stop,id:s.id},true)'));assert.ok(m.includes('packingActivity(stop.id)'));
assert.ok(sql.includes("s.status='pending'"));assert.ok(sql.includes("old.status='pending' and new.status='rejected'"));assert.ok(sql.includes("jsonb_array_length(links-sid)=0"));
console.log('PASS: proposal packing resolver and integration wiring; SQL semantics tested separately in supabase/tests/proposal-packing.sql');