import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
function fixture(mode,input = {}) {
  const result = spawnSync(process.env.PHP_BINARY || 'C:/xampp/php/php.exe',['tests/companion-fixture.php',mode],{input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(result.status,0,'fixture failed: ' + mode);
}
const makeUser = username => ({username,password:randomBytes(24).toString('base64url')});
const owner = makeUser('palette_owner');
const companion = makeUser('palette_companion');
fixture('prepare');
fixture('seed-owner',owner);

const browser = await chromium.launch({channel:'chrome',headless:true});
const pageErrors = [];
async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',error => pageErrors.push(error.message));
  await page.goto('https://localhost:8443');
  return page;
}
async function login(page,user) {
  await page.locator('#auth-user').fill(user.username);
  await page.locator('#auth-password').fill(user.password);
  await page.locator('#auth-submit').click();
  await page.locator('.workspace').waitFor({state:'visible'});
  await page.locator('#auth-dialog').waitFor({state:'hidden'});
}
async function logout(page) {
  await page.locator('#account').click();
  await page.locator('#logout').click();
  await page.locator('#auth-dialog').waitFor();
}
const customColor = (page,color) => page.getByRole('button',{name:'カスタム色 ' + color,exact:true});
const status = (page,text) => page.locator('#palette-status').filter({hasText:text});
const setColor = (page,color) => page.locator('#event-color').fill(color);
const goToEditor = page => page.locator('#add').click();
const chosen = page => page.locator('#event-color').inputValue();
try {
  const context = await browser.newContext({ignoreHTTPSErrors:true});
  const page = await open(context);
  await login(page,owner);
  await page.locator('#account').click();
  await page.locator('#companion-name').fill(companion.username);
  await page.locator('#companion-password').fill(companion.password);
  await page.locator('#companion-form button').click();
  await page.locator('#companion-form').waitFor({state:'hidden'});
  await page.locator('#close-account').click();

  const actions = [];
  page.on('request',request => { if (request.method() === 'POST') actions.push(request.url()); });
  await goToEditor(page);
  assert.equal(await page.locator('#colors .swatch').count(),7);
  assert.equal(await page.locator('#palette-add').isDisabled(),true,'プリセットは重複追加しない');
  await setColor(page,'#385799');
  await page.locator('#palette-add').focus();
  await page.keyboard.press('Enter');
  await status(page,'追加しました').waitFor();
  await customColor(page,'#385799').waitFor();
  assert.equal(await customColor(page,'#385799').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#palette-add').isDisabled(),true);
  assert.equal(actions.length,0,'パレットの追加は予定を送信しない');
  await page.locator('#event-title').fill('パレットの色を保存');
  await page.locator('#event-form button[type=submit]').click();
  await page.locator('#editor').waitFor({state:'hidden'});
  const saved = page.locator('#weeks .event-bar').filter({hasText:'パレットの色を保存'}).first();
  await saved.waitFor();
  assert.equal(await saved.evaluate(button => button.style.backgroundColor),'rgb(56, 87, 153)');

  await page.reload();
  await page.locator('.workspace').waitFor();
  await goToEditor(page);
  await customColor(page,'#385799').click();
  assert.equal(await chosen(page),'#385799');
  page.once('dialog',dialog => dialog.accept());
  await page.locator('#cancel').click();
  await page.locator('#editor').waitFor({state:'hidden'});
  await logout(page);
  await login(page,companion);
  await goToEditor(page);
  assert.equal(await customColor(page,'#385799').count(),0,'本人のパレットは専用アカウントへ引き継がない');
  assert.equal(await page.locator('#colors .swatch').count(),7);
  await page.locator('#cancel').click();
  await logout(page);
  await login(page,owner);
  await saved.click();
  await page.locator('#editor').waitFor();
  assert.equal(await chosen(page),'#385799');
  await customColor(page,'#385799').waitFor();
  await page.locator('#palette-remove').click();
  await status(page,'外しました').waitFor();
  assert.equal(await chosen(page),'#385799');
  assert.equal(await customColor(page,'#385799').count(),0);
  await page.locator('#cancel').click();
  await saved.waitFor();
  assert.equal(await saved.evaluate(button => button.style.backgroundColor),'rgb(56, 87, 153)');
  console.log('PASS: presets, keyboard add, repeated use after reload, isolation by account and palette removal without changing event');

  const mobileContext = await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:320,height:760},hasTouch:true,isMobile:true});
  const mobile = await open(mobileContext);
  await login(mobile,owner);
  await mobile.locator('#add').tap();
  assert.equal(await mobile.locator('#colors .swatch').count(),7,'別ブラウザプロファイルとは同期しない');
  await mobile.locator('#event-color').scrollIntoViewIfNeeded();
  const field = await mobile.locator('.color-field').evaluate(node => ({width:node.clientWidth,scroll:node.scrollWidth}));
  assert.ok(field.width >= field.scroll,'狭い画面に色のコントロールが収まる');
  await setColor(mobile,'#203040');
  await mobile.locator('#palette-add').tap();
  await status(mobile,'追加しました').waitFor();
  await customColor(mobile,'#203040').waitFor();
  const key = await mobile.evaluate(() => Object.keys(localStorage).find(name => name.startsWith('calendar-colors-v1:')));
  assert.ok(key);
  await mobile.evaluate(({key,value}) => localStorage.setItem(key,value),{key,value:'{破損'});
  await setColor(mobile,'#223344');
  assert.equal(await mobile.locator('#colors .swatch').count(),7);
  await mobile.locator('#palette-add').tap();
  await status(mobile,'追加しました').waitFor();
  await mobile.evaluate(key => localStorage.setItem(key,JSON.stringify([
    null, {}, 'red', '#000', '#aabbcc\n', '#00bdd2', '#005577', '#005577',
    ...Array.from({length:11},(_,i) => '#1133'+i.toString(16).padStart(2,'0'))
  ])),key);
  await setColor(mobile,'#334455');
  assert.equal(await mobile.locator('#colors .swatch').count(),19);
  await mobile.locator('#palette-add').tap();
  await status(mobile,'12色まで').waitFor();
  assert.equal(await customColor(mobile,'#334455').count(),0);
  const values = await mobile.locator('#colors .swatch').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
  assert.equal(values.filter(label => label === 'カスタム色 #005577').length,1);
  assert.equal(values.some(label => label.includes('#aabbcc')),false);
  await mobile.evaluate(() => {
    Storage.prototype.setItem = function() { throw new DOMException('storage full','QuotaExceededError'); };
  });
  await customColor(mobile,'#005577').tap();
  await mobile.locator('#palette-remove').tap();
  await status(mobile,'保存できません').waitFor();
  await customColor(mobile,'#005577').waitFor();
  assert.equal(await chosen(mobile),'#005577');
  assert.deepEqual(pageErrors,[]);
  console.log('PASS: small touch viewport, corrupt/invalid/duplicate storage, upper bound, failed storage retains color selection');
} finally { await browser.close(); }
