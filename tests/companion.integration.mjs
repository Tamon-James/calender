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
await ok(owner,'companion-create',guestCredentials);
assert.equal((await owner.request('companion-create',guestCredentials)).status,409);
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
for(const action of ['delete','todo-delete','import','password','share','companion-create','companion-revoke','export','sharing','companion-status']) {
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
const without=client();
assert.equal((await without.request('session')).data.authenticated,false);
assert.equal((await without.request('events')).status,401);
const noRemember=client();await login(noRemember,guestCredentials);
assert.ok(!noRemember.cookies.has('calendar_remember'));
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
await ok(owner,'companion-revoke',{});
for(const c of [active,persistent,regular]) assert.equal((await c.request('events')).status,401);
assert.equal((await login(client(),guestCredentials,true)).status,401);
assert.equal((await owner.request('session')).data.authenticated,true);
await ok(owner,'delete',{id:'private-event',version:2});
await ok(owner,'todo-delete',{id:'private-todo',version:2});
console.log('PASS: administrator revokes persistent and ordinary active sessions; owner session remains valid');
