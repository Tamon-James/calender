import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const engine = process.env.PLAYWRIGHT_ENGINE || 'chromium';
const browserType = require(process.env.PLAYWRIGHT_PATH || 'playwright')[engine];
const fixture = (mode,input={}) => {
  const result = spawnSync(process.env.PHP_BINARY,['tests/companion-fixture.php',mode],{input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
};
fixture('prepare');
const username = 'cold_owner', password = randomBytes(24).toString('base64url');
fixture('seed-owner',{username,password});
const root = 'https://localhost:8443/';
const profile = await mkdtemp(join(tmpdir(),'calendar-owner-cold-'));
let context;
const start = async () => context = await browserType.launchPersistentContext(profile,{
  ...(engine === 'chromium' ? {channel:'chrome',args:['--ignore-certificate-errors']} : {}),
  ignoreHTTPSErrors:true,timezoneId:'Asia/Tokyo',hasTouch:true,viewport:{width:390,height:844}
});
const newPage = async () => {
  const page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(20000);
  return page;
};
try {
  await start();
  let page = await newPage();
  await page.goto(root);
  await page.waitForSelector('#auth-submit:enabled');
  await page.fill('#auth-user',username);
  await page.fill('#auth-password',password);
  await page.check('#auth-remember');
  await page.click('#auth-submit');
  await page.waitForSelector('#account',{state:'visible'});
  const persistent = (await context.cookies(root)).find(c => c.name === 'calendar_owner_remember');
  assert.ok(persistent?.secure && persistent?.httpOnly && persistent?.sameSite === 'Strict');
  assert.ok(persistent.expires > Date.now()/1000 + 2591900);
  await page.evaluate(async () => {
    const date = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Tokyo'});
    await CalendarStore.request('todo-save',{id:'cold-todo',title:'保存済みの本人項目',date,done:false,version:0});
  });
  await page.click('#account');
  await page.click('#offline-save');
  await page.waitForFunction(async () => (await CalendarOffline.snapshot())?.todos.some(t => t.title === '保存済みの本人項目'));
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForSelector('#offline-save:enabled');
  await page.goto('about:blank');

  await context.close();
  context = null;

  // Fully cold offline launch with the same browser profile and no session cookie.
  await start();
  page = await newPage();
  assert.ok(!(await context.cookies(root)).some(c=>c.name==='calendar_session'));
  await context.setOffline(true);
  await page.goto(root);
  await page.waitForSelector('#offline-page');
  await page.click('#today');
  await page.click('#toggle-day-todo');
  await page.locator('#offline-todos').getByText('保存済みの本人項目',{exact:false}).waitFor();
  await context.setOffline(false);
  await page.waitForFunction(() => document.body.id !== 'offline-page' && !document.querySelector('.workspace').hidden);
  assert.equal(await page.evaluate(async () => (await CalendarStore.request('session')).role),'owner');
  assert.equal((await context.cookies(root)).find(c => c.name === 'calendar_owner_remember').expires,persistent.expires);
  await context.close();
  context = null;

  // A second online restart must stay signed in with the same expiry.
  await start();
  page = await newPage();
  await page.goto(root);
  await page.waitForSelector('#account',{state:'visible'});
  assert.equal(await page.evaluate(async () => (await CalendarStore.request('session')).authenticated),true);
  await page.click('#account');
  await page.click('#logout');
  await page.waitForSelector('#auth-user');
  assert.ok(!(await context.cookies(root)).some(c => c.name === 'calendar_owner_remember'));
  assert.equal(await page.evaluate(() => CalendarOffline.snapshot()),null);
  await context.close();
  context = null;

  await start();
  page = await newPage();
  await context.setOffline(true);
  await page.goto(root);
  await page.waitForSelector('#offline-empty',{state:'visible'});
  assert.equal(await page.locator('#offline-todos').textContent(),'');
  console.log('PASS: persistent browser restart, offline cold navigation, reconnect, fixed expiry and logout cache removal');
} finally {
  if (context) await context.close();
  await rm(profile,{recursive:true,force:true});
}
