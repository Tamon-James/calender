import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
const base = 'http://127.0.0.1:8015/api.php';
function client() {
  let cookie = '';
  let csrf = '';
  return async (action,data,headers = {}) => {
    const response = await fetch(`${base}?action=${action}`,{method:data === undefined ? 'GET':'POST',headers:{Cookie:cookie,...(data === undefined ? {} : {'Content-Type':'application/json','X-CSRF-Token':csrf,Origin:'http://127.0.0.1:8015'}),...headers},body:data === undefined ? undefined : JSON.stringify(data)});
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const result = await response.json();
    if (result.csrf) csrf = result.csrf;
    return {status:response.status,data:result,cookie:setCookie};
  };
}
const a = client();
const b = client();
const anonymous = client();
const credentials = {username:'calendar_test',password:'Calendar-test-only-2026!'};
assert.equal((await anonymous('events')).status,401);
const session = await a('session');
assert.equal(session.data.accountRequired,true);
assert.match(session.cookie,/HttpOnly/i);
assert.match(session.cookie,/SameSite=Strict/i);
assert.equal((await a('setup',credentials)).status,401);
const create = (username,password) => spawnSync(process.env.PHP_BINARY || 'C:/xampp/php/php.exe',['database/create-user.php',username],{input:password,encoding:'utf8',env:{...process.env,CALENDAR_CONFIG:resolve('.test-runtime/test-config.php')}});
assert.equal(create('invalid user',credentials.password).status,1);
assert.equal(create(credentials.username,'short').status,1);
assert.equal(create(credentials.username,credentials.password).status,0);
assert.equal(create(credentials.username,'Replacement-password-2026!').status,1);
assert.equal((await a('session')).data.accountRequired,false);
assert.equal((await a('login',credentials,{'X-CSRF-Token':''})).status,403);
assert.equal((await a('login',credentials)).status,200);
assert.equal((await a('setup',credentials)).status,404);
console.log('PASS: CLI account creation, duplicate rejection, removed web setup, CSRF, cookie flags');
await b('session');
assert.equal((await b('login',{...credentials,password:'wrong'})).status,401);
assert.equal((await b('login',credentials)).status,200);
const padded = client();
await padded('session');
for (const username of [
  credentials.username + '  ',
  '  ' + credentials.username,
  '\u3000' + credentials.username + '\u3000',
  ' \u3000' + credentials.username + ' \u3000',
]) {
  const result = await padded('login',{...credentials,username});
  assert.equal(result.status,200);
  assert.equal(result.data.username,credentials.username);
}
for (const invalid of [
  {...credentials,username:'calendar_ test  '},
  {...credentials,username:'CALENDAR_TEST  '},
  {...credentials,username:'  '},
  {...credentials,username:credentials.username + '\u3000'.repeat(22)},
  {...credentials,username:credentials.username + '  ',password:credentials.password + '  '},
  {...credentials,username:credentials.username + '  ',password:'wrong'},
]) {
  assert.equal((await padded('login',invalid)).status,401);
}
console.log('PASS: username edge-space autofill, exact stored name, length and password preservation');
const todo = {id:'todo-test',date:'2026-12-06',title:'買い物 😀',done:false,version:0};
assert.equal((await anonymous('todos&date=2026-12-06')).status,401);
assert.equal((await a('todo-save',todo,{'X-CSRF-Token':'wrong'})).status,403);
assert.equal((await a('todo-save',{...todo,title:'  '})).status,422);
assert.equal((await a('todo-save',{...todo,date:'2026-02-30'})).status,422);
assert.equal((await a('todo-save',todo)).status,200);
assert.deepEqual((await b('todos&date=2026-12-06')).data.todos,[{...todo,version:1}]);
assert.deepEqual((await b('todos&date=2026-12-07')).data.todos,[]);
assert.equal((await a('todo-save',{...todo,done:true,version:1})).status,200);
assert.equal((await b('todo-save',{...todo,version:1})).status,409);
assert.equal((await b('todo-delete',{id:todo.id,version:1})).status,409);
assert.equal((await b('todos&date=2026-12-06')).data.todos[0].done,true);
assert.equal((await a('todo-save',{...todo,done:false,version:2})).status,200);
assert.equal((await a('todo-delete',{id:todo.id,version:3})).status,200);
assert.deepEqual((await a('todos&date=2026-12-06')).data.todos,[]);
console.log('PASS: daily Todo CRUD, completion, date isolation, validation, CSRF and conflicts');
const item = {id:'integration-event',title:'',date:'2026-12-01',endDate:'2026-12-08',time:'09:00',endTime:'12:00',color:'#ef321e',note:'  テストメモ\n    2行目 😀',links:[{label:'資料',url:'https://example.com/'}]};
let saved = await a('save',{event:item,version:0});
assert.equal(saved.status,200);
assert.equal(saved.data.event.version,1);
let listed = await b('events');
assert.deepEqual(listed.data.events[0],{...item,version:1});
assert.equal((await b(`events&revision=${listed.data.revision}`)).data.unchanged,true);
assert.equal((await a('save',{event:{...item,note:'変更後'},version:1})).status,200);
assert.equal((await b('save',{event:{...item,note:'古い内容'},version:1})).status,409);
assert.equal((await b('delete',{id:item.id,version:1})).status,409);
assert.equal((await a('save',{event:{...item,id:'bad-date',endDate:'2026-02-30'},version:0})).status,422);
assert.equal((await a('save',{event:{...item,id:'bad-link',links:[{label:'x',url:'javascript:alert(1)'}]},version:0})).status,422);
assert.equal((await a('save',{event:item,version:2},{Origin:'https://evil.example'})).status,403);
assert.equal((await a('save',{event:item,version:2},{'X-CSRF-Token':'wrong'})).status,403);
console.log('PASS: MySQL round trip, Japanese/emoji, blank title, revision, conflicts, validation');
const imported = await a('import',{events:[item,{...item,id:'imported-event'}]});
assert.deepEqual(imported.data,{added:1,skipped:1});
assert.deepEqual((await a('import',{events:[item,{...item,id:'imported-event'}]})).data,{added:0,skipped:2});
assert.equal((await a('import',{events:[{...item,id:'rollback-import'},{...item,id:'invalid-import',color:'x'}]})).status,422);
assert.equal((await a('events')).data.events.some(event => event.id === 'rollback-import'),false);
assert.equal((await a('delete',{id:item.id,version:2})).status,200);
assert.equal((await a('delete',{id:'imported-event',version:1})).status,200);
assert.equal((await a('events')).data.events.length,0);
console.log('PASS: import deduplication, transaction rollback, versioned deletion');
const nextPassword = 'Calendar-test-changed-2026!  ';
assert.equal((await a('password',{current:'wrong',password:nextPassword})).status,422);
assert.equal((await a('password',{current:credentials.password,password:nextPassword})).status,200);
assert.equal((await b('events')).status,401);
assert.equal((await a('logout',{})).status,200);
assert.equal((await a('events')).status,401);
await a('session');
assert.equal((await a('login',{...credentials,password:nextPassword.trimEnd()})).status,401);
assert.equal((await a('login',{...credentials,username:credentials.username + '  ',password:nextPassword})).status,200);
assert.equal((await a('password',{current:nextPassword,password:credentials.password})).status,200);
assert.equal((await a('logout',{})).status,200);
console.log('PASS: password change, session invalidation, logout and re-login');
const attacker = client();
await attacker('session');
let limited = false;
for (let index = 0; index < 25; index++) {
  const attempt = await attacker('login',{username:'unknown',password:'wrong'});
  if (attempt.status === 429) { limited = true; break; }
}
assert.equal(limited,true);
console.log('PASS: persistent login attempt limit');
