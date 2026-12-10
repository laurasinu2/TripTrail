// shortcut: unlinked receipts need Storage cleanup; add scheduled cleanup if unused files accumulate.
const bills={shared:new Map()};
const refreshWithoutBills=refreshShared;
refreshShared=async function(){
  const userId=account.user?.id;
  await refreshWithoutBills();
  if(!userId||account.user?.id!==userId)return;
  const rows=await checked(account.client.from('tt_shared_expenses').select('*'));
  if(account.user?.id===userId)bills.shared=new Map(rows.map(row=>[row.id,row]));
};
const resetWithoutBills=resetAccount;
resetAccount=async function(user){bills.shared.clear();return resetWithoutBills(user)};
function billCents(value){
  const text=String(value).trim();
  if(!/^\d+(?:\.\d{1,2})?$/.test(text))throw new Error('Introduce un importe con hasta dos decimales.');
  const [whole,fraction='']=text.split('.'),cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(cents)||cents<=0||cents>999999999999)throw new Error('El importe debe ser positivo y v\u00e1lido.');
  return cents;
}
function allocateBill(people,included,cents){
  const selected=people.filter(p=>included.has(p.id));
  if(!selected.length)throw new Error('Incluye al menos una persona.');
  if(selected.some(p=>!Number.isFinite(Number(p.weight))||Number(p.weight)<0))throw new Error('Revisa el reparto en los ajustes del admin.');
  const weight=selected.reduce((sum,p)=>sum+Number(p.weight),0);
  if(!weight)throw new Error('El admin debe configurar un reparto positivo para estas personas.');
  const allocations=selected.map(p=>{const exact=cents*Number(p.weight)/weight;return {...p,cents:Math.floor(exact),remainder:exact-Math.floor(exact)}});
  const order=[...allocations].sort((a,b)=>b.remainder-a.remainder||(a.id<b.id?-1:a.id>b.id?1:0));
  let remainder=cents-allocations.reduce((sum,p)=>sum+p.cents,0);
  for(let i=0;i<remainder;i++)order[i].cents++;
  return allocations.map(({remainder,...p})=>p);
}
function receiptFileError(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))return 'Usa una foto JPG, PNG o WEBP.';
  if(file.size>10*1024*1024||!file.size)return 'La foto debe ocupar entre 1 byte y 10 MB.';
  return '';
}
async function validateReceipt(file){
  const error=receiptFileError(file);if(error)throw new Error(error);
  const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const png=[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
  const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const webp=String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
  if(!(file.type==='image/png'&&png||file.type==='image/jpeg'&&jpeg||file.type==='image/webp'&&webp))throw new Error('El contenido de la foto no coincide con su formato.');
}
async function receiptURL(expense){
  if(expense.receiptPath){if(!account.user||!account.client)throw new Error('Inicia sesi\u00f3n con acceso al viaje original para ver este recibo.');const data=await checked(account.client.storage.from('trip-receipts').createSignedUrl(expense.receiptPath,300));return {url:data.signedUrl,temporary:false}}
  if(expense.receiptId){const attachment=await idbGet('attachments',expense.receiptId);if(!attachment?.blob)throw new Error('El recibo no est\u00e1 en este dispositivo.');await validateReceipt(attachment.blob);return {url:URL.createObjectURL(attachment.blob),temporary:true}}
  return null;
}
function expenseSource(expense){
  if(!isShared()||!expense?.globalExpenseId)return {data:expense,version:expense?.version||0};
  const bill=bills.shared.get(expense.globalExpenseId);
  if(!bill)throw new Error('Actualiza el viaje para cargar este gasto compartido.');
  return {data:bill.payload,version:bill.version,global:bill};
}
openExpenseModal=async function(expense=null,readOnly=false){
  if(expense&&!readOnly&&isShared()&&!isTripAdmin())throw new Error('Solo el admin puede editar gastos.');
  const trip=state.trip,tripId=trip.id,shared=isShared(),source=expenseSource(expense),old=source.data;
  const expenseId=expense?.id||uid(),billId=expense?.globalExpenseId||uid();
  const savedPeople=old?.participants||old?.splitWeights||old?.shares?.map(s=>({id:s.personId,name:trip.people.find(p=>p.id===s.personId)?.name||s.personId,weight:s.percent,carId:tripId}))||[];
  const originalScope=expense?.globalExpenseId?!shared?false:true:!!old?.wholeTrip,originalIds=new Set(savedPeople.map(p=>p.id));
  let people=[],included=new Set(originalIds),file=null,preview=null,load=0,loading=true;
  const actions=readOnly?[{id:'close',label:'Cerrar'}]:[{id:'cancel',label:'Cancelar'},{id:'save',label:'Guardar gasto',class:'primary'},...(expense?[{id:'delete',label:'Eliminar',class:'danger'}]:[])];
  const a=modal(readOnly?'Detalle del gasto':expense?'Editar gasto':'Nuevo gasto',`<div class="form-grid"><div class="field"><label for="e-title">Concepto</label><input id="e-title" maxlength="200" value="${esc(old?.title||'')}" required></div><div class="field"><label for="e-amount">Importe total</label><input id="e-amount" type="number" min="0.01" max="9999999999.99" step="0.01" value="${old?.amount??''}" required></div><div class="field"><label for="e-cat">Categor\u00eda</label><select id="e-cat">${categories.map(c=>`<option value="${esc(c)}" ${old?.category===c?'selected':''}>${esc(c)}</option>`).join('')}</select></div><div class="field"><label for="e-date">Fecha</label><input id="e-date" type="date" value="${old?.date||new Date().toISOString().slice(0,10)}" required></div></div><div class="field"><label for="e-paid">Pagado por</label><select id="e-paid"></select></div><div class="divider"></div><h3>Reparto del gasto</h3><label class="check-row"><input id="bill-all-people" type="checkbox" ${originalScope?'checked':''}> Para todas las personas del viaje, sin importar el coche</label><p class="small muted">Incluye o excluye personas. Los porcentajes base los configura el admin en Ajustes.</p><div id="bill-people" class="bill-people"></div><div id="bill-split-note" class="small muted" role="status">Cargando participantes...</div><div class="form-grid bill-attachments-grid"><div class="field"><label for="e-notes">Notas</label><textarea id="e-notes" maxlength="4000">${esc(old?.notes||'')}</textarea></div><div class="field"><label for="bill-receipt">Foto de la factura</label>${readOnly?'':'<input id="bill-receipt" type="file" accept="image/jpeg,image/png,image/webp"><span class="small muted">JPG, PNG o WEBP. M\u00e1ximo 10 MB.</span>'}<div id="bill-receipt-preview"></div></div></div>`,actions);
  const token=$('#e-title'),current=()=>$('#e-title')===token&&$('#modal').open;
  const scope=$('#bill-all-people');scope.checked=originalScope;
  if(readOnly)$$('input,select,textarea',$('#modalBody')).forEach(input=>input.disabled=true);
  if(a.close)a.close.onclick=closeModal;if(a.cancel)a.cancel.onclick=closeModal;
  $('#modal').addEventListener('close',()=>{if(preview?.temporary)URL.revokeObjectURL(preview.url)},{once:true});
  async function showReceipt(data){
    const next=await receiptURL(data);
    if(!current()){if(next?.temporary)URL.revokeObjectURL(next.url);return}
    if(preview?.temporary)URL.revokeObjectURL(preview.url);preview=next;
    $('#bill-receipt-preview').innerHTML=next?`<a href="${esc(next.url)}" target="_blank" rel="noopener"><img class="bill-receipt-image" src="${esc(next.url)}" alt="Foto de la factura"></a>`:'<span class="small muted">Sin foto adjunta.</span>';
  }
  function split(){
    const matching=scope.checked===originalScope&&included.size===originalIds.size&&[...included].every(id=>originalIds.has(id));
    const weights=matching&&savedPeople.length?people.map(p=>({...p,weight:savedPeople.find(saved=>saved.id===p.id)?.weight??p.weight})):people;
    return allocateBill(weights,included,billCents($('#e-amount').value));
  }
  function drawPeople(){
    let allocation=[],error='';try{allocation=split()}catch(e){error=e.message}
    $('#bill-people').innerHTML=people.map(p=>{
      const part=allocation.find(a=>a.id===p.id),percent=part?part.cents/billCents($('#e-amount').value)*100:0;
      return `<div class="bill-person-row"><span>${esc(p.name)}</span><span class="small muted">${part?num(percent)+'% - '+money(part.cents/100):included.has(p.id)?'':'Excluido'}</span><button type="button" class="bill-include" role="switch" aria-checked="${included.has(p.id)}" aria-label="${included.has(p.id)?'Excluir':'Incluir'} a ${esc(p.name)}" data-include-person="${esc(p.id)}" ${readOnly?'disabled':''}><span></span></button></div>`;
    }).join('')||'<p class="muted">Sin participantes disponibles.</p>';
    $('#bill-split-note').textContent=error||'El importe se reparte exactamente entre las personas incluidas.';
    $$('[data-include-person]').forEach(button=>button.onclick=()=>{const id=button.dataset.includePerson;if(included.has(id))included.delete(id);else included.add(id);drawPeople()});
  }
  async function loadPeople(initial=false){
    const request=++load;loading=true;if(a.save)a.save.disabled=true;
    const result=shared?await checked(account.client.rpc('tt_expense_people',{t:tripId,whole_trip:scope.checked})):trip.people.filter(p=>!p.inactive).map(p=>({id:p.id,name:p.name,weight:p.share,carId:tripId}));
    if(!current()||request!==load)return;
    people=result;
    if(initial&&expense){
      for(const saved of savedPeople)if(!people.some(p=>p.id===saved.id))people.push(saved);
      included=new Set(originalIds);
    }else included=new Set(people.map(p=>p.id));
    const previous=$('#e-paid').value||old?.paidBy;
    const payers=[...people];
    if(old?.paidBy&&!payers.some(p=>p.id===old.paidBy))payers.push({id:old.paidBy,name:old.payerName||trip.people.find(p=>p.id===old.paidBy)?.name||old.paidBy});
    const chosen=payers.some(p=>p.id===previous)?previous:payers[0]?.id;
    $('#e-paid').innerHTML=payers.map(p=>`<option value="${esc(p.id)}" ${p.id===chosen?'selected':''}>${esc(p.name)}</option>`).join('');
    loading=false;if(a.save)a.save.disabled=false;drawPeople();
  }
  scope.onchange=()=>loadPeople().catch(e=>{if(current()){$('#bill-split-note').textContent=e.message;loading=true;if(a.save)a.save.disabled=true}});
  $('#e-amount').oninput=()=>{if(!loading)drawPeople()};
  if($('#bill-receipt'))$('#bill-receipt').onchange=async event=>{
    const selected=event.target.files?.[0];if(!selected)return;
    try{await validateReceipt(selected);if(!current())return;file=selected;if(preview?.temporary)URL.revokeObjectURL(preview.url);preview={url:URL.createObjectURL(selected),temporary:true};$('#bill-receipt-preview').innerHTML=`<img class="bill-receipt-image" src="${esc(preview.url)}" alt="Foto de la factura seleccionada">`}catch(error){event.target.value='';alert(error.message)}
  };
  if(a.save)a.save.onclick=()=>accountTask(a.save,async()=>{
    if(loading)throw new Error('Espera a que se carguen los participantes.');
    const allocations=split(),amount=billCents($('#e-amount').value)/100;
    const title=$('#e-title').value.trim(),date=$('#e-date').value,payer=$('#e-paid').value;
    if(!title||!stopScheduleKey({date,time:'00:00'})||!payer)throw new Error('Completa concepto, fecha y pagador.');
    const details={title,amount,category:$('#e-cat').value||categories[0],date,paidBy:payer,notes:$('#e-notes').value.trim(),receiptPath:old?.receiptPath||null};
    const whole=scope.checked;let uploaded=null,attachment=null,persisted=false;
    try{
      if(file){
        await validateReceipt(file);
        if(shared){
          const extension={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file.type];
          uploaded=`${tripId}/${uid()}/receipt.${extension}`;
          await checked(account.client.storage.from('trip-receipts').upload(uploaded,file,{contentType:file.type,upsert:false}));details.receiptPath=uploaded;
        }else{
          details.receiptPath=null;attachment=uid();await idbPut('attachments',{id:attachment,name:file.name,type:file.type,size:file.size,blob:file});
        }
      }
      if(shared){
        await checked(account.client.rpc('tt_save_bill',{t:tripId,expense_id:expenseId,bill_id:billId,expected_version:source.version,details,included_people:[...included],whole_trip:whole}));persisted=true;
        await refreshShared();
      }else{
        const previous=structuredClone(trip),payerPerson=people.find(p=>p.id===payer);
        const record={...details,id:expenseId,wholeTrip:whole,version:source.version+1,payerName:payerPerson?.name,shares:allocations.map(p=>({personId:p.id,percent:p.cents/(amount*100)*100,amountCents:p.cents})),splitWeights:allocations,receiptId:attachment||old?.receiptId};
        if(attachment)trip.attachmentIds.push(attachment);
        const index=trip.expenses.findIndex(e=>e.id===expenseId);if(index<0)trip.expenses.push(record);else trip.expenses[index]=record;
        try{await saveTrip();persisted=true}catch(error){if(state.trip?.id===tripId)state.trip=previous;throw error}
      }
    }catch(error){
      if(!persisted&&uploaded)try{await checked(account.client.storage.from('trip-receipts').remove([uploaded]))}catch(cleanup){console.warn('Receipt cleanup deferred',cleanup)}
      if(!persisted&&attachment)await idbDel('attachments',attachment);
      if(persisted){if(current())closeModal();throw new Error('El gasto se guard\u00f3. Actualiza el viaje para verlo.')}throw error;
    }
    if(current())closeModal();render();
  });
  if(a.delete)a.delete.onclick=()=>accountTask(a.delete,async()=>{
    if(shared){
      const table=expense.globalExpenseId?'tt_shared_expenses':'tt_expenses';
      let request=account.client.from(table).delete().eq('id',expense.globalExpenseId||expenseId);
      if(!expense.globalExpenseId)request=request.eq('trip_id',tripId);
      const deleted=await checked(request.select('id'));if(!deleted?.length)throw new Error('El gasto cambi\u00f3 o ya no tienes permiso.');await refreshShared();
    }else{
      const previous=structuredClone(trip);trip.expenses=trip.expenses.filter(e=>e.id!==expenseId);
      try{await saveTrip()}catch(error){if(state.trip?.id===tripId)state.trip=previous;throw error}
    }
    if(current())closeModal();render();
  });
  try{await loadPeople(true);if(current())await showReceipt(old||{})}catch(error){if(current())$('#bill-split-note').textContent=error.message}
};
async function billBackup(includeFiles){
  const out={format:'triptrail-v1',exportedAt:new Date().toISOString(),trip:sanitizeTripRoute(structuredClone(state.trip)),attachments:[]};
  if(!includeFiles)return out;
  for(const id of out.trip.attachmentIds||[]){
    const attachment=await idbGet('attachments',id);
    if(attachment){const {blob,...metadata}=attachment;out.attachments.push({...metadata,data:await blobToDataURL(blob)})}
  }
  const downloaded=new Map();
  for(const expense of out.trip.expenses){
    if(!expense.receiptPath)continue;
    if(!account.client||!account.user)throw new Error('Inicia sesi\u00f3n para incluir los recibos compartidos en el backup.');
    let id=downloaded.get(expense.receiptPath);
    if(!id){
      const blob=await checked(account.client.storage.from('trip-receipts').download(expense.receiptPath));await validateReceipt(blob);
      id=uid();downloaded.set(expense.receiptPath,id);
      out.attachments.push({id,name:'recibo-'+expense.id,type:blob.type,size:blob.size,data:await blobToDataURL(blob)});out.trip.attachmentIds.push(id);
    }
    expense.receiptId=id;delete expense.receiptPath;
  }
  return out;
}
exportBackup=async function(){
  try{
    const include=confirm('Aceptar = incluir PDFs/fotos y recibos en el backup.\nCancelar = exportar solo los datos.');
    const backup=await billBackup(include);
    downloadBlob(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),`${slug(state.trip.name)}.trip.json`);
  }catch(error){alert('No se pudo exportar el backup: '+error.message)}
};
const panelWithoutGlobalInfo=expensesPanel;
expensesPanel=function(){
  let html=panelWithoutGlobalInfo();
  if(!isShared())return html;
  const missing=[...bills.shared.values()].filter(b=>(b.origin_trip_id===state.trip.id||b.payload.payerCarId===state.trip.id)&&!state.trip.expenses.some(e=>e.globalExpenseId===b.id));
  if(missing.length)html+=`<section class="card card-pad" style="margin-top:16px"><h3>Facturas compartidas sin coste para este coche</h3>${missing.map(b=>`<div class="item"><strong>${esc(b.payload.title)}</strong><span> ${money(b.payload.amount)}</span> <button class="mini-btn" data-act="view-global-bill" data-id="${b.id}">Ver reparto y recibo</button>${isTripAdmin()?` <button class="mini-btn" data-act="edit-global-bill" data-id="${b.id}">Editar</button>`:''}</div>`).join('')}</section>`;
  return html;
};
const actionWithoutBills=handleAction;
handleAction=async function(d){
  if(d.act==='view-expense')return accountTask(null,()=>openExpenseModal(state.trip.expenses.find(e=>e.id===d.id),true));
  if(d.act==='view-global-bill'||d.act==='edit-global-bill')return accountTask(null,async()=>{
    const bill=bills.shared.get(d.id);if(!bill)throw new Error('Actualiza el viaje.');
    await openExpenseModal({id:'shared:'+bill.id,globalExpenseId:bill.id},d.act==='view-global-bill');
  });
  return actionWithoutBills(d);
};

