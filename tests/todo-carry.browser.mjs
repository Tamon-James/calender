import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const {shiftDate} = require('../public_html/calendar-core.js');
function fixture(mode,input = {}) {
  const result = spawnSync(process.env.PHP_BINARY || 'C:/xampp/php/php.exe',['tests/companion-fixture.php',mode],{input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(result.status,0,'fixture failed: ' + mode);
}
const user = username => ({username,password:randomBytes(24).toString('base64url')});
const primary = user('carry_owner');
const companion = user('carry_guest');
fixture('prepare');
fixture('seed-owner',primary);

const browser = await chromium.launch({channel:'chrome',headless:true});
const errors = [];
async function login(credentials) {
  const page = await browser.newPage({ignoreHTTPSErrors:true,timezoneId:'Asia/Tokyo'});
  page.setDefaultTimeout(8000);
  page.on('pageerror',error => errors.push(error.message));
  await page.goto('https://localhost:8443');
  await page.fill('#auth-user',credentials.username);
  await page.fill('#auth-password',credentials.password);
  await page.click('#auth-submit');
  await page.waitForSelector('#auth-dialog',{state:'hidden'});
  await page.waitForSelector('#todo-list .empty');
  return page;
}
function api(page,action,data) {
  return page.evaluate(async ([action,data]) => {
    try { return await CalendarStore.request(action,data); }
    catch (error) { return {status:error.status,message:error.message}; }
  },[action,data]);
}
try {
  const owner = await login(primary);
  const today = await owner.evaluate(() => CalendarCore.dateKey(new Date()));
  const day = offset => shiftDate(today,offset);
  const list = (page,offset) => api(page,'todos&date='+day(offset));
  const add = async (page,id,offset,done=false) => {
    const item = {id,date:day(offset),title:id,done,version:0};
    assert.equal((await api(page,'todo-save',item)).ok,true);
  };
  assert.equal((await list(owner,0)).carryEnabled,false);
  assert.equal((await api(owner,'todo-carry',{enabled:'yes'})).status,422);
  await add(owner,'before',-4);
  await add(owner,'active',-3);
  await add(owner,'closed',-2,true);
  await add(owner,'future',1);
  assert.equal((await api(owner,'todo-roll',{})).moved,0);
  assert.equal((await api(owner,'companion-create',companion)).ok,true);
  const guest = await login(companion);
  const sharedBatch = {todos:[{date:day(-1),title:'shared'}]};
  const preview = await api(guest,'companion-preview',sharedBatch);
  const confirmBatch = {...sharedBatch,requestId:preview.requestId,preview:preview.preview};
  assert.equal((await api(guest,'companion-add',confirmBatch)).todos,1);
  const sharedId = (await list(guest,-1)).todos[0].id;
  assert.ok(sharedId);
  await guest.click('#account');
  assert.equal(await guest.isVisible('#todo-carry'),false);
  assert.equal((await api(guest,'todo-carry',{enabled:true})).status,403);
  assert.equal((await api(guest,'todo-roll',{})).status,403);

  await owner.setViewportSize({width:390,height:844});
  await owner.click('#account');
  assert.equal(await owner.isChecked('#todo-carry'),false);
  await owner.check('#todo-carry');
  await owner.getByText('持ち越しをオンにしました。').waitFor();
  assert.equal((await api(owner,'todo-roll',{})).moved,0);
  fixture('simulate-carry');
  const pending = await list(owner,-3);
  assert.equal(pending.carryPending,true);
  assert.equal(pending.todos[0].id,'active');
  assert.equal((await list(guest,-1)).todos[0].id,sharedId);
  await owner.setViewportSize({width:1280,height:900});
  await owner.reload();
  await owner.locator('[data-todo-id="active"]').waitFor();
  await owner.getByText('shared（ちょうちん）').waitFor();
  assert.equal((await api(owner,'todo-roll',{})).moved,0);
  const current = await list(owner,0);
  assert.equal(current.carryPending,false);
  assert.deepEqual(current.todos.map(t => [t.id,t.version,t.creatorId]),[['active',2,1],[sharedId,2,2]]);
  assert.deepEqual((await list(guest,0)).todos.map(t => t.id),[sharedId]);
  const replay = await api(guest,'companion-add',confirmBatch);
  assert.equal(replay.replayed,true);
  assert.deepEqual((await list(guest,0)).todos.map(t => t.id),[sharedId]);
  assert.equal((await list(owner,-3)).todos.length,0);
  assert.equal((await list(owner,-1)).todos.length,0);
  assert.equal((await list(owner,-4)).todos[0].id,'before');
  assert.equal((await list(owner,-2)).todos[0].id,'closed');
  assert.equal((await list(owner,1)).todos[0].id,'future');
  assert.equal((await api(owner,'todo-delete',{id:'active',version:1})).status,409);
  await owner.click('#account');
  assert.equal(await owner.isChecked('#todo-carry'),true);
  await owner.uncheck('#todo-carry');
  await owner.getByText(/持ち越しをオフにしました/).waitFor();
  assert.equal((await list(owner,0)).carryEnabled,false);
  assert.equal((await list(owner,0)).todos.length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS: owner opt-in/out, companion restrictions, missed days, retained identity/creator/sharing, batch receipt replay after carry, completed/old/future exclusions, stale write rejection and idempotence');
} finally { await browser.close(); }
