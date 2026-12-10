const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {parseHTML}=require(process.argv[2]||'linkedom');
const {window}=parseHTML(fs.readFileSync('index.html','utf8'));
const values=new Map(),alerts=[],mapMarkers=[],mapLines=[];
const localStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
const L={
 map:element=>({_container:element,off(){},remove(){},setView(){return this},fitBounds(points){this.bounds=points;return this}}),
 tileLayer:()=>({addTo(){}}),divIcon:options=>options,
 marker(point,options){const marker={point,options,opened:false,addTo(){return this},bindPopup(html){this.popup=html;return this},openPopup(){this.opened=true;return this}};mapMarkers.push(marker);return marker},
 polyline(points,options){const line={points,options,addTo(){return this}};mapLines.push(line);return line}
};
const context=vm.createContext({window,document:window.document,localStorage,console,structuredClone,crypto:require('node:crypto').webcrypto,Intl,URL,L,clearTimeout,setTimeout,alert:message=>alerts.push(message)});
const modal=window.document.querySelector('#modal');modal.showModal=()=>{modal.open=true};modal.close=()=>{modal.open=false};
vm.runInContext(fs.readFileSync('app.js','utf8'),context);
vm.runInContext(fs.readFileSync('accounts.js','utf8'),context);
window.startTripTrailAccounts=async()=>{};
vm.runInContext(fs.readFileSync('route-suggestions.js','utf8'),context);
vm.runInContext("storageMode='local';render=()=>{destroyMainMap();document.querySelector('#app').innerHTML=state.trip?routePanel():'';bindCommon()};globalThis.hooks={account,state,refreshShared,resetAccount,routePanel,routeAccountColor,safeAvatar,handleAction,initMap,openStopModal,render,totalKm};",context);
const h=context.hooks,$=selector=>window.document.querySelector(selector),$$=selector=>[...window.document.querySelectorAll(selector)];
const admin='admin-account',member='member-account',friend='friend-account';
h.account.user={id:member,email:'member@example.com',user_metadata:{avatar_url:'https://example.com/avatar.png'}};
const trip={id:'trip',admin_id:admin,revision:0,data:{id:'trip',name:'Trip',startDate:'',endDate:'',people:[{id:'p',accountId:member,name:'Member',share:100},{id:'q',accountId:friend,name:'Friend',share:0}],stops:[{id:'start',name:'Start',lat:40,lng:0,type:'Parada',date:'2026-06-02',time:'12:00'}],expenses:[],car:{},attachmentIds:[]}};
const first={id:'suggestion-one',trip_id:'trip',status:'pending',created_by:member,stop:{name:'Lake',lat:42,lng:1,type:'Parada',date:'2026-06-01',time:'09:00'},reason:'Great view <script>alert(1)</script>',estimated_cost:20};
const second={id:'suggestion-two',trip_id:'trip',status:'pending',created_by:friend,stop:{name:'Beach',lat:41,lng:2,type:'Parada',date:'2026-06-03',time:'08:00'},reason:'Swimming',estimated_cost:0};
const rows={tt_trips:[trip],tt_expenses:[],tt_suggestions:[first,second,{...first,id:'other-trip',trip_id:'other'}],tt_suggestion_votes:[{suggestion_id:first.id,user_id:friend,approves:false,display_name:'Friend',avatar_url:'javascript:alert(1)'}]};
let finalCalls=0,failVote=false;
h.account.client={from(table){return {
 select(){let data=rows[table];const query={eq(key,value){data=data.filter(row=>row[key]===value);return query},order(){return query},then(resolve,reject){return Promise.resolve({data:structuredClone(data)}).then(resolve,reject)}};return query},
 async upsert(row){if(failVote)return {error:new Error('Offline')};const existing=rows[table].find(v=>v.suggestion_id===row.suggestion_id&&v.user_id===row.user_id);if(existing)Object.assign(existing,row);else rows[table].push(row);return {data:null}},
 async insert(row){rows[table].push({...row,id:'created-suggestion',created_by:admin,status:'pending'});return {data:null}}
 }},async rpc(name,args){
  if(name==='tt_schedule_stop_proposal'){const s=rows.tt_suggestions.find(s=>s.id===args.s);s.stop.date=args.proposal_day;s.stop.dayAnchor=args.proposal_day;return {data:null}}
  assert.equal(name,'tt_review_stop');finalCalls++;
  const s=rows.tt_suggestions.find(s=>s.id===args.s);s.status=args.accept_stop?'accepted':'rejected';
  if(args.accept_stop)trip.data.stops.push({...s.stop,id:s.id,createdBy:s.created_by,notes:s.reason});
  return {data:null};
 }};
(async()=>{
 await h.refreshShared();h.state.trip=structuredClone({...trip.data,expenses:[]});h.state.tab='ruta';h.render();
 assert.equal($$('.suggestion-item').length,2);assert.equal(modal.open,undefined);
 assert.equal($$('.route-stops').length,1);
 assert.deepEqual([...$('.route-stops').children].map(card=>card.querySelector('.suggestion-title,h4').textContent.replace(/^.*Start$/,'Start')),['Lake','Start','Beach']);
 const realDeparture=h.state.trip.stops[0],proposedDeparture=h.account.suggestions.find(s=>s.id===first.id);
 realDeparture.isDeparture=true;proposedDeparture.stop.isDeparture=true;h.render();
 assert.deepEqual([...$('.route-stops').children].map(card=>card.querySelector('.suggestion-title,h4').textContent.replace(/^.*Start$/,'Start')),['Start','Lake','Beach']);
 delete realDeparture.isDeparture;delete proposedDeparture.stop.isDeparture;h.render();
 assert.ok(!$('.suggestion-heading'));assert.ok(!$('.suggestion-legend'));
 assert.equal($('.route-stops').querySelectorAll('.divider').length,0);
 const savedStops=h.state.trip.stops;h.state.trip.stops=[];h.render();
 assert.equal($('.route-stops').children.length,2);assert.ok(!$('.empty'));h.state.trip.stops=savedStops;h.render();
 assert.equal($$('.suggestion-item [data-act="final-suggestion"]').length,0);
 const memberCard=$('.suggestion-item');
 assert.equal(memberCard.querySelectorAll('.suggestion-actions button').length,2);
 assert.equal(memberCard.querySelectorAll('[data-act="vote-suggestion"]').length,2);
 assert.equal(memberCard.querySelectorAll('.suggestion-votes button').length,0);
 assert.equal(memberCard.querySelector('.suggestion-actions button').textContent.trim(),'\u2713');
 assert.ok(memberCard.querySelector('.suggestion-actions button').getAttribute('aria-label'));
 assert.equal(memberCard.children.length,2);
 const color=h.routeAccountColor(member);assert.notEqual(color,h.routeAccountColor(friend));
 assert.equal($('[data-suggestion="suggestion-one"]').style.getPropertyValue('--author-color'),color);
 assert.equal(h.safeAvatar('javascript:alert(1)'),'');assert.equal(h.safeAvatar('data:image/svg+xml,bad'),'');
 assert.ok(!$('.suggestion-item script'));assert.ok(!$('.vote-avatar img'));
 await h.initMap();
 const markers=mapMarkers.filter(m=>m.options?.title?.startsWith('Propuesta:'));
 assert.equal(markers.length,2);assert.equal(mapLines.filter(l=>l.options.dashArray==='6 8').length,0,'road geometry is drawn only after an ORS calculation');
 assert.ok(markers[0].options.icon.html.includes(color));assert.ok(markers[0].popup.includes('&lt;script&gt;'));
 assert.ok(h.state.map.bounds.some(point=>point[0]===42));assert.equal(h.state.trip.stops.length,1);assert.equal(h.totalKm(),0);
 await h.handleAction({act:'suggestion-info',id:first.id});
 assert.equal($('#suggestion-detail-'+first.id).hidden,false);assert.equal(markers[0].opened,true);assert.equal(modal.open,undefined);
 const approve=$('[data-act="vote-suggestion"][data-choice="yes"][data-id="'+first.id+'"]');
 await approve.onclick({currentTarget:approve});
 assert.deepEqual(alerts,[]);assert.equal(first.status,'pending');assert.equal(h.state.trip.stops.length,1);
 assert.equal($$('.vote-avatar.vote-yes').length,1);assert.ok($('.vote-avatar img'));assert.equal($('[data-choice="yes"][data-id="'+first.id+'"]').getAttribute('aria-pressed'),'true');
 await h.handleAction({act:'vote-suggestion',id:first.id,choice:'no'});
 assert.equal(rows.tt_suggestion_votes.filter(v=>v.user_id===member).length,1);assert.equal(rows.tt_suggestion_votes.find(v=>v.user_id===member).approves,false);
 failVote=true;await h.handleAction({act:'vote-suggestion',id:first.id,choice:'yes'});assert.equal(alerts.pop(),'Offline');failVote=false;
 await h.handleAction({act:'final-suggestion',id:first.id,choice:'yes'});assert.match(alerts.pop(),/Solo el admin/);assert.equal(finalCalls,0);
 h.account.user={id:admin,email:'admin@example.com'};h.render();assert.equal(h.routeAccountColor(member),color);assert.equal($$('[data-act="final-suggestion"]').length,4);
 assert.equal($$('.suggestion-item [data-act="vote-suggestion"]').length,0);
 assert.equal($('.suggestion-item').querySelectorAll('.suggestion-actions button').length,2);
 assert.equal($('.suggestion-item').querySelector('.suggestion-actions button').getAttribute('aria-pressed'),null);
 const accept=$('[data-act="final-suggestion"][data-choice="yes"][data-id="'+first.id+'"]');
 await accept.onclick({currentTarget:accept});
 assert.equal(finalCalls,1);assert.equal($$('.suggestion-item').length,1);assert.equal(h.state.trip.stops.length,2);
 assert.equal(h.state.trip.stops[0].id,first.id);assert.equal(h.state.trip.stops[0].createdBy,member);assert.equal($$('.account-stop')[0].style.getPropertyValue('--author-color'),color);
 await h.handleAction({act:'final-suggestion',id:second.id,choice:'no'});assert.equal($$('.suggestion-item').length,0);assert.equal(h.state.trip.stops.length,2);
 h.openStopModal({suggestion:true});assert.equal(modal.open,true);assert.equal($('#modalTitle').textContent,'Proponer parada');
 $('#s-name').value='Cafe';$('#s-lat').value='41';$('#s-lng').value='0';$('#proposal-reason').value='Lunch break';$('#proposal-cost').value='0';$('#s-departure').checked=true;
 assert.equal($('#s-date').hasAttribute('required'),false);assert.equal($('#s-time').hasAttribute('required'),false);
 await $('[data-modal-action="save"]').onclick();assert.deepEqual(alerts,[]);assert.equal(modal.open,false);
 assert.equal($('.suggestion-item').length,1);assert.equal(h.state.tab,'ruta');assert.equal(h.state.trip.stops.length,2);
 const idea=rows.tt_suggestions.find(s=>s.id==='created-suggestion');
 assert.equal(idea.stop.date,'');assert.equal(idea.stop.time,'');assert.equal(idea.stop.isDeparture,false);
 assert.ok($('.unscheduled-proposals').textContent.includes('Cafe'));assert.ok(!$('.route-stops').textContent.includes('Cafe'));
 const beforeAccept=finalCalls;await h.handleAction({act:'final-suggestion',id:idea.id,choice:'yes'});
 assert.equal(finalCalls,beforeAccept);assert.equal(modal.open,true);$('#proposal-day').value='2026-06-02';await $('[data-modal-action="save"]').onclick();
 assert.equal(idea.status,'pending');assert.equal(idea.stop.date,'2026-06-02');assert.equal($('.unscheduled-proposals'),null);assert.ok($('.route-stops').textContent.includes('Cafe'));
 await h.handleAction({act:'final-suggestion',id:idea.id,choice:'yes'});
 assert.deepEqual(alerts,[]);assert.equal(h.state.trip.stops.length,3);assert.ok(h.state.trip.stops.some(s=>s.name==='Cafe'));
 await h.resetAccount(null);assert.equal(h.account.suggestions.length,0);assert.equal(h.account.votes.length,0);assert.equal(h.state.trip,null);
 console.log('PASS: inline suggestions, account colors, map markers and dashed links, escaped descriptions, avatars, changing votes, admin decisions, proposal creation, and logout');
})().catch(error=>{console.error(error);process.exitCode=1});
