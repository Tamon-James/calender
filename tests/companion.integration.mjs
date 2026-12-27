import assert from 'node:assert/strict';
import https from 'node:https';
import {randomBytes,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const fixture = (mode,input = {}) => {
  const result = spawnSync(process.env.PHP_BINARY || 'C:/xampp/php/php.exe',['tests/companion-fixture.php',mode],{input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(result.status,0,'fixture failed: ' + mode);
  return JSON.parse(result.stdout);
};
function client() {
  const cookies = new Map();
  let csrf = '';
  return {cookies,async request(action,data,extra = {}) {
    const response = await new Promise((resolve,reject) => {
      const req = https.request('https://localhost:8443/api.php?action='+action,{rejectUnauthorized:false,method:data === undefined ? 'GET':'POST',headers:{Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; '),...(data === undefined ? {} : {'Content-Type':'application/json','X-CSRF-Token':csrf,Origin:'https://localhost:8443'}),...extra}},res=>{
        let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
      });
      req.on('error',reject);if(data !== undefined) req.write(JSON.stringify(data));req.end();
    });
    for(const value of response.headers['set-cookie'] || []) {
      const pair=value.split(';')[0];const at=pair.indexOf('=');const name=pair.slice(0,at),content=pair.slice(at+1);
      if(content === '' || content === 'deleted') cookies.delete(name);else cookies.set(name,content);
    }
    const result=JSON.parse(response.body);if(result.csrf) csrf=result.csrf;
    return {status:response.status,data:result,headers:response.headers};
  }};
}
fixture('prepare');
const ownerCredentials={username:'test_owner',password:randomBytes(24).toString('base64url')};
const guestCredentials={username:'chochin_test',password:randomBytes(24).toString('base64url')};
fixture('seed-owner',ownerCredentials);
const owner=client(),guest=client();
const login=async (c,credentials,remember=false) => {await c.request('session');return c.request('login',{...credentials,remember});};
const ok=async (c,action,data) => {const result=await c.request(action,data);assert.equal(result.status,200,action);return result;};
assert.equal((await login(owner,ownerCredentials,true)).status,200);
assert.ok(!owner.cookies.has('calendar_remember'));
const ownerRemember = owner.cookies.get('calendar_owner_remember');
assert.match(ownerRemember,/^[a-f0-9]{32}\.[a-f0-9]{64}$/);
const ownerSelector = ownerRemember.split('.')[0];
const ownerStored = fixture('token',{selector:ownerSelector});
assert.equal(ownerStored.token_hash,createHash('sha256').update(ownerRemember.split('.')[1]).digest('hex'));
assert.ok(ownerStored.expires_at > Date.now()/1000+2591990 && ownerStored.expires_at <= Date.now()/1000+2592000);
// A cold browser only sends the persistent cookie, not the PHP session cookie.
const coldOwner = client();
coldOwner.cookies.set('calendar_owner_remember',ownerRemember);
assert.equal((await coldOwner.request('session')).data.authenticated,true);
assert.equal((await coldOwner.request('session')).data.role,'owner');
assert.equal(fixture('token',{selector:ownerSelector}).expires_at,ownerStored.expires_at);
const secondCold = client();
secondCold.cookies.set('calendar_owner_remember',ownerRemember);
assert.equal((await secondCold.request('session')).data.authenticated,true);
assert.equal((await coldOwner.request('offline-snapshot')).status,200);
assert.equal((await login(coldOwner,ownerCredentials,false)).status,200);
assert.ok(!coldOwner.cookies.has('calendar_owner_remember'));
assert.equal((await secondCold.request('session')).data.authenticated,false);
assert.equal((await login(owner,ownerCredentials,true)).status,200);
const expiringOwner = client();
await login(expiringOwner,ownerCredentials,true);
fixture('expire-token',{selector:expiringOwner.cookies.get('calendar_owner_remember').split('.')[0]});
assert.equal((await expiringOwner.request('session')).data.authenticated,false);
assert.ok(!expiringOwner.cookies.has('calendar_owner_remember'));
const loggingOutOwner = client();
await login(loggingOutOwner,ownerCredentials,true);
const logoutToken = loggingOutOwner.cookies.get('calendar_owner_remember');
await ok(loggingOutOwner,'logout',{});
const revokedOwner = client();
revokedOwner.cookies.set('calendar_owner_remember',logoutToken);
assert.equal((await revokedOwner.request('session')).data.authenticated,false);
await ok(owner,'companion-create',guestCredentials);
assert.equal((await owner.request('companion-create',guestCredentials)).status,409);
const switching = client();
await login(switching,ownerCredentials,true);
const switchOwnerToken = switching.cookies.get('calendar_owner_remember');
await login(switching,guestCredentials,true);
assert.ok(!switching.cookies.has('calendar_owner_remember'));
assert.ok(switching.cookies.has('calendar_remember'));
assert.equal((await switching.request('offline-snapshot')).status,403);
const oldOwner = client();
oldOwner.cookies.set('calendar_owner_remember',switchOwnerToken);
assert.equal((await oldOwner.request('session')).data.authenticated,false);
const switchGuestToken = switching.cookies.get('calendar_remember');
await login(switching,ownerCredentials,true);
assert.ok(!switching.cookies.has('calendar_remember'));
assert.ok(switching.cookies.has('calendar_owner_remember'));
const oldGuest = client();
oldGuest.cookies.set('calendar_remember',switchGuestToken);
assert.equal((await oldGuest.request('session')).data.authenticated,false);
const otherGuest = client();
await login(otherGuest,guestCredentials,true);
const ambiguous = client();
ambiguous.cookies.set('calendar_owner_remember',switching.cookies.get('calendar_owner_remember'));
ambiguous.cookies.set('calendar_remember',otherGuest.cookies.get('calendar_remember'));
assert.equal((await ambiguous.request('session')).data.authenticated,false);
assert.ok(!ambiguous.cookies.has('calendar_owner_remember'));
assert.ok(!ambiguous.cookies.has('calendar_remember'));

fixture('reset-limits');
const event={id:'private-event',title:'private',date:'2026-12-08',endDate:'2026-12-08',time:'',endTime:'',color:'#00bdd2',note:'private note',links:[]};
const todo={id:'private-todo',date:event.date,title:'private todo',done:false,version:0};
await ok(owner,'save',{event,version:0});
await ok(owner,'save',{event:{...event,id:'shared-event',title:'shared'},version:0});
await ok(owner,'todo-save',todo);
await ok(owner,'todo-save',{...todo,id:'shared-todo',title:'shared todo'});
await ok(owner,'share',{kind:'event',id:'shared-event',shared:true});
await ok(owner,'share',{kind:'todo',id:'shared-todo',shared:true});
const signed=await login(guest,guestCredentials,true);
assert.equal(signed.status,200);
assert.equal(signed.data.role,'companion');
const cookieHeaders=signed.headers['set-cookie'];
for(const key of ['calendar_session=','calendar_remember=']) {
  const cookie=cookieHeaders.find(value=>value.startsWith(key));
  assert.ok(cookie && /; secure/i.test(cookie) && /; HttpOnly/i.test(cookie) && /; SameSite=Strict/i.test(cookie));
}
const firstToken=guest.cookies.get('calendar_remember');
const firstSession=guest.cookies.get('calendar_session');
const selector=firstToken.split('.')[0];
const stored=fixture('token',{selector});
assert.ok(stored.token_hash === createHash('sha256').update(firstToken.split('.')[1]).digest('hex'));
assert.ok(stored.expires_at > Date.now()/1000+2591990 && stored.expires_at <= Date.now()/1000+2592000);
fixture('expire-session',{session:firstSession});
assert.equal((await guest.request('session')).data.authenticated,true);
assert.ok(guest.cookies.get('calendar_session') !== firstSession);
assert.ok(guest.cookies.get('calendar_remember') !== firstToken);
assert.equal(fixture('token',{selector}).expires_at,stored.expires_at);
console.log('PASS: HTTPS cookie attributes, hashed random token, expired-session restoration, rotation, fixed 30-day expiry');
const listed=await ok(guest,'events&user_id=1&id=private-event');
assert.deepEqual(listed.data.events.map(x=>x.id),['shared-event']);
assert.deepEqual((await ok(guest,'todos&date=2026-12-08&user_id=1&id=private-todo')).data.todos.map(x=>x.id),['shared-todo']);
for(const action of ['delete','todo-delete','import','password','share','companion-create','companion-revoke','companion-enable','companion-password','export','sharing','companion-status']) {
  assert.equal((await guest.request(action,{})).status,403,action);
  assert.equal((await guest.request(action)).status,403,action+' GET');
}
for(const id of ['private-event','shared-event']) {
  for(const version of [0,1]) assert.equal((await guest.request('save',{event:{...event,id},version})).status,403);
}
for(const id of ['private-todo','shared-todo']) {
  for(const version of [0,1]) assert.equal((await guest.request('todo-save',{...todo,id,version})).status,403);
}
assert.equal((await guest.request('save',{event:{...event,id:'csrf-bad'},version:0},{'X-CSRF-Token':'bad'})).status,403);
assert.equal((await guest.request('save',{event,version:1},{'Content-Type':'application/x-www-form-urlencoded'})).status,415);
assert.equal((await guest.request('save')).status,403);
assert.equal((await guest.request('todo-save',{...todo,id:'origin-bad'},{Origin:'https://example.com'})).status,403);
await ok(guest,'save',{event:{...event,id:'guest-event',title:'added by companion',created_by:1,shared:false,user_id:2},version:0});
await ok(guest,'todo-save',{...todo,id:'guest-todo',title:'added by companion',created_by:1,shared:false,user_id:2});
const sharing=(await ok(owner,'sharing')).data;
for(const key of ['events','todos']) {
  const row=sharing[key].find(x=>x.id.startsWith('guest-'));
  assert.equal(Number(row.creatorId),2);assert.equal(Number(row.shared),1);
}
await ok(owner,'share',{kind:'event',id:'shared-event',shared:false});
assert.equal((await ok(guest,'events')).data.events.some(x=>x.id==='shared-event'),false);
await ok(owner,'share',{kind:'todo',id:'shared-todo',shared:false});
assert.equal((await ok(guest,'todos&date=2026-12-08')).data.todos.some(x=>x.id==='shared-todo'),false);
await ok(owner,'export');
await ok(owner,'save',{event:{...event,title:'owner edit'},version:1});
await ok(owner,'todo-save',{...todo,done:true,version:1});
console.log('PASS: shared-only reads, unsharing, create-only writes, forged IDs/creator/owner, direct GET/POST denial, CSRF, owner CRUD/export');

const workMonth='2030-01';
const workList='companion-shifts&month='+workMonth;
const workLegacy={...event,id:'shift-legacy',date:workMonth+'-02',endDate:workMonth+'-02',title:'',color:'#9333ea',
  note:'元のカレンダー：バイト\r\nowner-only note',links:[{label:'owner-only URL',url:'https://example.com/private'}]};
const workPrivateOther={...workLegacy,id:'shift-private-other',date:workMonth+'-03',endDate:workMonth+'-03',title:'個人予定'};
const workColorOther={...workLegacy,id:'shift-color-other',date:workMonth+'-04',endDate:workMonth+'-04',title:'バイト',color:'#ef321e'};
const workNoMarker={...workLegacy,id:'shift-no-marker',date:workMonth+'-05',endDate:workMonth+'-05',note:'owner only\n元のカレンダー：バイト'};
const workAmbiguous={...workLegacy,id:'shift-ambiguous-a',date:workMonth+'-06',endDate:workMonth+'-06',title:'バイト（早い）',color:'#4520dc'};
const workRange={...workLegacy,id:'shift-range',date:workMonth+'-07',endDate:workMonth+'-08',title:'バイト'};
for (const item of [workLegacy,workPrivateOther,workColorOther,workNoMarker,workAmbiguous,{...workAmbiguous,id:'shift-ambiguous-b'},workRange]) {
  await ok(owner,'save',{event:item,version:0});
}
assert.equal((await guest.request(workList)).status,403);
assert.equal((await guest.request('companion-shifts-permission',{enabled:true})).status,403);
assert.equal((await guest.request('companion-shifts-save',{month:workMonth,version:'none',shifts:[]})).status,403);
assert.equal((await owner.request(workList)).status,403);
await ok(owner,'companion-shifts-permission',{enabled:true});
assert.equal((await guest.request('companion-shifts&month=2030-13')).status,422);
const workView=(await ok(guest,workList)).data;
assert.deepEqual(workView.days.map(day=>day.date),[2,6,7,8].map(day=>workMonth+'-0'+day));
assert.deepEqual(workView.days[0].entries,[{shift:'unknown',time:'',endTime:'',multiDay:false}]);
assert.deepEqual(workView.days[1].entries.map(row=>row.shift),['early','early']);
assert.ok(workView.days[2].entries[0].multiDay);
assert.doesNotMatch(JSON.stringify(workView),/owner-only|shift-legacy|個人予定|カレンダー/);
assert.equal((await ok(guest,'events')).data.events.some(item=>item.id.startsWith('shift-')),false);
const workSave={month:workMonth,version:workView.version,shifts:[
  {date:workMonth+'-02',shift:'late',time:'12:10',endTime:'19:10'},{date:workMonth+'-06',shift:'early',time:'07:30',endTime:'16:30'},
  {date:workMonth+'-08',shift:'early',time:'07:30',endTime:'16:30'},{date:workMonth+'-09',shift:'early',time:'07:30',endTime:'16:30'},
]};
assert.equal((await guest.request('companion-shifts-save',{...workSave,shifts:[{...workSave.shifts[0],title:'unrelated'}]})).status,422);
assert.equal((await guest.request('companion-shifts-save',{...workSave,shifts:[...workSave.shifts,workSave.shifts[0]]})).status,422);
assert.equal((await guest.request('companion-shifts-save',{...workSave,shifts:[{date:'2030-02-02',shift:'late',time:'12:10',endTime:'19:10'}]})).status,422);
assert.equal((await guest.request('companion-shifts-save',{...workSave,shifts:[{...workSave.shifts[0],time:'24:10'}]})).status,422);
assert.equal((await guest.request('companion-shifts-save',{...workSave,shifts:[{...workSave.shifts[0],endTime:'07:00'}]})).status,422);
assert.equal((await guest.request('companion-shifts-save',workSave,{'X-CSRF-Token':'bad'})).status,403);
await ok(owner,'save',{event:{...workLegacy,note:workLegacy.note+' updated'},version:1});
assert.equal((await guest.request('companion-shifts-save',workSave)).status,409);
const currentWorkView=(await ok(guest,workList)).data;
const currentSave={...workSave,version:currentWorkView.version};
const workResult=(await ok(guest,'companion-shifts-save',currentSave)).data;
assert.deepEqual(workResult.changes.map(change=>change.status),['updated','ambiguous','ambiguous','added']);
assert.equal((await guest.request('companion-shifts-save',currentSave)).status,409);
const verifiedWorkView=(await ok(guest,workList)).data;
assert.deepEqual(verifiedWorkView.days.find(day=>day.date===workMonth+'-09').entries,[{shift:'early',time:'07:30',endTime:'16:30',multiDay:false}]);
assert.deepEqual((await ok(guest,'companion-shifts-save',{...workSave,version:verifiedWorkView.version})).data.changes.map(change=>change.status),['unchanged','ambiguous','ambiguous','unchanged']);
const verifiedWorkExport=(await ok(owner,'export')).data.events;
const workUpdated=verifiedWorkExport.find(item=>item.id===workLegacy.id);
assert.deepEqual([workUpdated.title,workUpdated.time,workUpdated.endTime,workUpdated.color,workUpdated.note,workUpdated.links,workUpdated.version],
  ['バイト 遅','12:10','19:10',workLegacy.color,workLegacy.note+' updated',workLegacy.links,3]);
assert.equal(verifiedWorkExport.filter(item=>item.date===workMonth+'-09').length,1);
assert.equal(verifiedWorkExport.find(item=>item.id===workAmbiguous.id).title,workAmbiguous.title);
assert.equal(verifiedWorkExport.find(item=>item.id===workRange.id).endDate,workRange.endDate);
assert.equal((await ok(guest,'events')).data.events.some(item=>item.date.startsWith(workMonth)),false);
assert.equal((await guest.request('export')).status,403);
await ok(owner,'companion-shifts-permission',{enabled:false});
assert.equal((await guest.request(workList)).status,403);
assert.equal((await guest.request('companion-shifts-save',{...workSave,version:verifiedWorkView.version})).status,403);
assert.equal((await ok(guest,'session')).data.authenticated,true);
console.log('PASS: owner opt-in/revocation, minimal private shift fields, imported blank match, transactional update/add, stale version and replay, ordinary access unchanged');

const recoveryEvent = {event:{...event,id:'after-restore'},version:0};
fixture('expire-session',{session:guest.cookies.get('calendar_session')});
const expired = await guest.request('save',recoveryEvent);
assert.equal(expired.status,403);
assert.equal(expired.data.code,'companion_session_restored');
assert.equal((await guest.request('save',recoveryEvent,{'X-CSRF-Token':'bad'})).data.code,undefined);
assert.equal((await guest.request('save',recoveryEvent,{Origin:'https://example.com'})).data.code,undefined);
assert.equal((await ok(guest,'companion-result&requestId=after-restore')).data.saved,false);
await ok(guest,'session');
await ok(guest,'save',recoveryEvent);
assert.equal((await ok(guest,'save',recoveryEvent)).data.replayed,true);
assert.equal((await ok(guest,'events')).data.events.filter(x=>x.id==='after-restore').length,1);
const batch = {requestId:'job42',events:[{title:'研修',date:event.date},{title:'研修',date:event.date}],todos:[{title:'private todo',date:event.date},{title:'added by companion',date:event.date},{title:'動画',date:event.date}]};
assert.equal((await owner.request('companion-preview',batch)).status,403);
assert.equal((await owner.request('companion-result&requestId=job42')).status,403);
assert.equal((await guest.request('companion-preview',{...batch,todos:[{title:'動画',date:event.date,done:true}]})).status,422);
assert.equal((await guest.request('companion-add',{...batch,todos:[{title:'動画',date:'2026-02-30'}]})).status,422);
assert.equal((await guest.request('companion-add',batch)).status,409);
const draft = (await ok(guest,'companion-preview',batch)).data;
assert.deepEqual(draft.entries.map(x=>x.skip),['','入力内で重複','','共有済み','']);
assert.equal((await ok(guest,'companion-result&requestId=job42')).data.saved,false);
assert.equal((await ok(owner,'sharing')).data.events.some(x=>x.title==='研修'),false);
assert.equal((await guest.request('companion-add',{...batch,preview:draft.preview,todos:[]})).status,409);
const submit = {...batch,preview:draft.preview};
const receipt = (await ok(guest,'companion-add',submit)).data;
assert.deepEqual(receipt,{requestId:'job42',saved:true,events:1,todos:2,skipped:2});
assert.deepEqual((await ok(guest,'companion-result&requestId=job42')).data,receipt);
assert.equal((await ok(guest,'companion-add',submit)).data.replayed,true);
assert.equal((await guest.request('companion-add',{...submit,todos:[]})).status,409);
assert.equal((await ok(guest,'events')).data.events.filter(x=>x.title==='研修').length,1);
assert.equal((await ok(guest,'todos&date='+event.date)).data.todos.filter(x=>x.title==='動画').length,1);
const duplicates = (await ok(guest,'companion-preview',{...batch,requestId:'job43'})).data;
assert.ok(duplicates.entries.every(x=>x.skip));
const stale = {requestId:'job44',events:[{date:event.date,title:'cancel me'}],todos:[{date:event.date,title:'race'}]};
const stalePreview = (await ok(guest,'companion-preview',stale)).data;
await ok(guest,'todo-save',{...todo,id:'other-tab',title:'race'});
assert.equal((await guest.request('companion-add',{...stale,preview:stalePreview.preview})).status,409);
assert.equal((await ok(owner,'sharing')).data.events.some(x=>x.title==='cancel me'),false);
const conflict = {requestId:'job45',events:[{date:event.date,title:'rollback me'}],todos:[{date:event.date,title:'cancel me'}]};
const conflictPreview = (await ok(guest,'companion-preview',conflict)).data;
await ok(owner,'todo-save',{...todo,id:conflictPreview.entries[1].item.id,title:'other'});
assert.equal((await guest.request('companion-add',{...conflict,preview:conflictPreview.preview})).status,403);
assert.equal((await ok(owner,'sharing')).data.events.some(x=>x.title==='rollback me'),false);
assert.equal((await ok(guest,'companion-result&requestId=job45')).data.saved,false);
console.log('PASS: restore signal only for prior CSRF + same origin, idempotency, shared-only preview, deduplication, stale preview, atomic rollback on late conflict');
const without=client();
assert.equal((await without.request('session')).data.authenticated,false);
assert.equal((await without.request('events')).status,401);
const noRemember=client();await login(noRemember,guestCredentials);
assert.ok(!noRemember.cookies.has('calendar_remember'));
const cancel = (requestId,account=guest) => ok(account,'companion-cancel',{requestId});
const lookup = async id => (await ok(guest,'companion-result&requestId='+id)).data;
assert.equal((await without.request('companion-cancel',{requestId:'unused'})).status,401);
assert.equal((await owner.request('companion-cancel',{requestId:'unused'})).status,403);
assert.equal((await guest.request('companion-cancel',{requestId:'unused'},{'X-CSRF-Token':'bad'})).status,403);
assert.equal((await guest.request('companion-cancel')).status,403);
assert.equal((await guest.request('companion-cancel',{requestId:'unused',title:'not allowed'})).status,422);
assert.deepEqual(await lookup('unused'),{requestId:'unused',saved:false});
assert.deepEqual((await cancel('job42')).data,receipt);
assert.deepEqual(await lookup('job42'),receipt);
const pendingBatch = {requestId:'late-batch',events:[{date:event.date,title:'delayed batch'}],todos:[{date:event.date,title:'delayed todo'}]};
const pendingPreview = (await ok(guest,'companion-preview',pendingBatch)).data;
const beforeCancel = (await ok(owner,'sharing')).data;
for (const [id,action,data] of [
  ['late-event','save',{event:{...event,id:'late-event'},version:0}],
  ['late-todo','todo-save',{...todo,id:'late-todo'}],
  ['late-batch','companion-add',{...pendingBatch,preview:pendingPreview.preview}]
]) {
  const cancelled = {requestId:id,saved:false,cancelled:true};
  assert.deepEqual((await cancel(id)).data,cancelled);
  assert.deepEqual((await cancel(id,noRemember)).data,cancelled);
  assert.deepEqual(await lookup(id),cancelled);
  const delayed = await noRemember.request(action,data);
  assert.equal(delayed.status,409);
  assert.equal(delayed.data.code,'companion_cancelled');
  assert.equal(delayed.data.requestId,id);
  assert.deepEqual(await lookup(id),cancelled);
}
assert.equal((await guest.request('companion-preview',pendingBatch)).status,409);
assert.deepEqual((await ok(owner,'sharing')).data,beforeCancel);
const raceId = 'race-request';
const [write,stop] = await Promise.all([
  guest.request('todo-save',{...todo,id:raceId,title:'race request'}),
  cancel(raceId,noRemember)
]);
const finalReceipt = await lookup(raceId);
assert.deepEqual(stop.data,finalReceipt);
assert.ok(finalReceipt.saved || finalReceipt.cancelled);
assert.equal(write.status,finalReceipt.saved ? 200 : 409);
assert.equal((await ok(owner,'sharing')).data.todos.filter(t=>t.id===raceId).length,finalReceipt.saved ? 1 : 0);
console.log('PASS: terminal cancellation, saved receipt preserved, delayed events/Todos/batches rejected, two-session save/cancel');
fixture('expire-session',{session:noRemember.cookies.get('calendar_session')});
assert.equal((await noRemember.request('session')).data.authenticated,false);
const erased=client();await login(erased,guestCredentials,true);
erased.cookies.delete('calendar_remember');
assert.equal((await erased.request('session')).data.authenticated,false);
const expiry=client();await login(expiry,guestCredentials,true);
fixture('expire-token',{selector:expiry.cookies.get('calendar_remember').split('.')[0]});
assert.equal((await expiry.request('session')).data.authenticated,false);
const expiryRestore=client();await login(expiryRestore,guestCredentials,true);
fixture('expire-token',{selector:expiryRestore.cookies.get('calendar_remember').split('.')[0]});
expiryRestore.cookies.delete('calendar_session');
assert.equal((await expiryRestore.request('session')).data.authenticated,false);
const replayLogout=client();
replayLogout.cookies.set('calendar_remember',guest.cookies.get('calendar_remember'));
await ok(guest,'logout',{});
assert.equal((await guest.request('events')).status,401);
assert.equal((await replayLogout.request('session')).data.authenticated,false);
const replay=client(),rotated=client();await login(rotated,guestCredentials,true);
replay.cookies.set('calendar_remember',rotated.cookies.get('calendar_remember'));
rotated.cookies.delete('calendar_session');await ok(rotated,'session');
assert.equal((await replay.request('session')).data.authenticated,false);
assert.equal((await rotated.request('session')).data.authenticated,false);
console.log('PASS: no cookie, opt-out, erased cookie, active/restoring expiry, logout revocation, old-token replay denied');
const active=client(),persistent=client(),regular=client();
await login(active,guestCredentials,true);await login(persistent,guestCredentials,true);await login(regular,guestCredentials);
persistent.cookies.delete('calendar_session');
const untouched=client();
await login(untouched,guestCredentials,true);
await ok(owner,'companion-revoke',{});
for(const c of [active,persistent,regular]) assert.equal((await c.request('events')).status,401);
assert.equal((await login(client(),guestCredentials,true)).status,401);
assert.equal((await owner.request('session')).data.authenticated,true);
await ok(owner,'delete',{id:'private-event',version:2});
await ok(owner,'todo-delete',{id:'private-todo',version:2});
console.log('PASS: administrator revokes persistent and ordinary active sessions; owner session remains valid');

await ok(owner,'companion-enable',{});
assert.equal((await untouched.request('events')).status,401);
for(const c of [active,persistent,regular]) assert.equal((await c.request('events')).status,401);
const resumed=client();
assert.equal((await login(resumed,guestCredentials,true)).status,200);
const changed={...guestCredentials,password:randomBytes(24).toString('base64url')};
await ok(owner,'companion-password',{password:changed.password});
assert.equal((await resumed.request('events')).status,401);
assert.equal((await login(client(),guestCredentials)).status,401);
assert.equal((await login(client(),changed)).status,200);
await ok(owner,'companion-revoke',{});
await ok(owner,'companion-password',{password:guestCredentials.password});
assert.equal((await login(client(),guestCredentials)).status,401);
assert.equal((await owner.request('session')).data.authenticated,true);
console.log('PASS: re-enable requires fresh login, password reset revokes active sessions and does not reactivate a disabled account');
