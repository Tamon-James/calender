import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = new URL('../demo-build/public_html/',import.meta.url);
const mime = {html:'text/html',css:'text/css',js:'text/javascript'};
const server = createServer(async (request,response) => {
  const url = new URL(request.url,'http://localhost');
  const file = url.pathname.slice(1) || 'index.html';
  if (!/^[a-z0-9.-]+\.(html|css|js)$/.test(file)) { response.writeHead(404).end(); return; }
  try {
    const data = await readFile(new URL(file,root),'utf8');
    response.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]+'; charset=utf-8'});
    response.end(file === 'store.js' && url.searchParams.has('companion')
      ? data.replace('authenticated:true,username','authenticated:true,role:"companion",username')
      : file === 'index.html' && url.searchParams.has('companion')
        ? data.replace(/src="store\.js(?:\?[^"]*)?"/,'src="store.js?companion"')
        : data);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const seed = async page => {
  await page.addInitScript(() => {
    if (localStorage.getItem('calendar-pages-demo-v1')) return;
    const key = offset => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n => String(n).padStart(2,'0')).join('-');
    };
    const item = (id,title,time,endTime = '',offset = 0) => ({
      id,title,time,endTime,date:key(offset),endDate:key(0),note:'',color:'#00bdd2',links:[],version:1
    });
    localStorage.setItem('calendar-pages-demo-v1',JSON.stringify({revision:1,todos:[],events:[
      item('late','遅めの予定','16:00'), item('early','時刻テスト','08:30'),
      item('overnight','前日から継続','22:00','07:15',-1), item('all-day','終日の予定','')
    ]}));
  });
};
const row = (page, id) => page.locator(`#agenda-list [data-event-id="${id}"]`);
const openToday = page => page.locator('.date-cell.is-today').click({position:{x:7,y:7}});
try {
  browser = await chromium.launch({channel:'chrome',headless:true});
  const narrow = await browser.newPage({viewport:{width:600,height:810}});
  await seed(narrow);
  await narrow.goto(origin);
  await narrow.locator('.workspace').waitFor();
  assert.equal(await narrow.locator('#show-keyboard-help').isVisible(),true);
  await narrow.locator('.date-cell.selected').focus();
  const todayKey = await narrow.locator('.date-cell.selected').getAttribute('data-date');
  await narrow.keyboard.press('ArrowRight');
  assert.notEqual(await narrow.locator('.date-cell.selected').getAttribute('data-date'),todayKey);
  assert.equal(await narrow.locator('.agenda').isVisible(),false);
  await narrow.keyboard.press('ArrowLeft');
  assert.equal(await narrow.locator('.date-cell.selected').getAttribute('data-date'),todayKey);
  let monthTitle = await narrow.locator('#month-title').innerText();
  await narrow.keyboard.press('Shift+ArrowRight');
  assert.notEqual(await narrow.locator('#month-title').innerText(),monthTitle);
  await narrow.keyboard.press('Shift+ArrowLeft');
  assert.equal(await narrow.locator('#month-title').innerText(),monthTitle);
  await narrow.keyboard.press('t');
  await narrow.keyboard.press('Space');
  await narrow.locator('.agenda .event-open:focus').waitFor();
  await narrow.keyboard.press('Escape');
  assert.equal(await narrow.locator('.agenda').isVisible(),false);
  await narrow.keyboard.press('Enter');
  await narrow.locator('.agenda').waitFor({state:'visible'});
  assert.equal(await narrow.evaluate(()=>document.activeElement.matches('.agenda .event-open')),true);
  await narrow.keyboard.press('Escape');
  assert.equal(await narrow.locator('.agenda').isVisible(),false);
  assert.equal(await narrow.evaluate(()=>document.activeElement.matches('.date-cell.selected')),true);
  await narrow.keyboard.press('F6');
  await narrow.locator('.agenda').waitFor({state:'visible'});
  await narrow.keyboard.press('F6');
  assert.equal(await narrow.locator('.agenda').isVisible(),false);
  await narrow.keyboard.press('n');
  await narrow.locator('#editor').waitFor();
  const dateField = narrow.locator('#event-date');
  assert.equal(await dateField.inputValue(),todayKey);
  const titleField = narrow.locator('.title-field input');
  await titleField.fill('abc');
  await titleField.press('ArrowLeft');
  await titleField.press('t');
  assert.equal(await titleField.inputValue(),'abtc');
  assert.equal(await dateField.inputValue(),todayKey);
  await narrow.locator('#event-note').focus();
  await narrow.keyboard.press('Tab');
  assert.notEqual(await narrow.locator('#event-note').inputValue(),'');
  assert.equal(await narrow.evaluate(()=>document.activeElement.id),'event-note');
  assert.equal(await narrow.locator('#indent-toggle').isVisible(),true);
  await narrow.keyboard.press('Control+m');
  await narrow.keyboard.press('Tab');
  assert.notEqual(await narrow.evaluate(()=>document.activeElement.id),'event-note');
  console.log('PASS narrow keyboard: matching arrows, month, Enter/Esc/F6, edit typing, Tab note');
  const mobile = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  mobile.setDefaultTimeout(5000);
  const errors = [];
  mobile.on('pageerror', error => errors.push(error.message));
  await seed(mobile);
  await mobile.goto(origin);
  await mobile.locator('.workspace').waitFor();
  await openToday(mobile);
  await row(mobile,'early').tap();
  const editor = mobile.locator('#editor');
  await editor.waitFor();
  assert.equal(await mobile.locator('#details').isVisible(), false);
  assert.equal(await mobile.locator('#timed-event').isChecked(),true);
  assert.equal(await mobile.locator('#event-time').inputValue(),'08:30');
  assert.equal(await mobile.locator('.event-bar time, #agenda-list .event-open time').count(), 0);
  assert.equal(await mobile.locator('#event-end-time').inputValue(),'');
  const originalDate = await mobile.locator('#event-date').inputValue();
  await mobile.locator('#event-time').fill('13:40');
  await mobile.locator('#event-end-time').fill('12:30');
  await mobile.locator('#event-form button[type=submit]').click();
  await mobile.locator('#form-error').waitFor();
  assert.equal(await editor.isVisible(),true);
  await mobile.locator('#event-end-time').fill('14:25');
  await mobile.locator('#event-form button[type=submit]').click();
  await editor.waitFor({state:'hidden'});
  await mobile.reload();
  await mobile.locator('.workspace').waitFor();
  await openToday(mobile);
  await row(mobile,'early').tap();
  assert.equal(await mobile.locator('#event-date').inputValue(),originalDate);
  assert.equal(await mobile.locator('#event-end-date').inputValue(),originalDate);
  assert.equal(await mobile.locator('#event-time').inputValue(),'13:40');
  assert.equal(await mobile.locator('#event-end-time').inputValue(),'14:25');
  await mobile.locator('#cancel').click();
  await mobile.locator('#close-agenda').click();
  await mobile.locator('.event-bar').filter({hasText:'前日から継続'}).first().tap();
  await editor.waitFor();
  assert.equal(await mobile.locator('#event-title').inputValue(),'前日から継続');
  const originalEnd = await mobile.locator('#event-end-date').inputValue();
  const laterEnd = `${originalEnd.slice(0,7)}-${originalEnd.endsWith('-01') ? '02' : '01'}`;
  const movingToLater = laterEnd > originalEnd;
  await mobile.locator(movingToLater ? '#event-end-date' : '#event-date').fill(laterEnd);
  await mobile.locator('#event-form button[type=submit]').click();
  await editor.waitFor({state:'hidden'});
  await openToday(mobile);
  await row(mobile,'overnight').tap();
  assert.equal(await mobile.locator(movingToLater ? '#event-end-date' : '#event-date').inputValue(),laterEnd);
  assert.equal(await mobile.locator('#event-end-time').inputValue(),'07:15');
  await mobile.locator('#cancel').click();
  await mobile.locator('#add').tap();
  assert.equal(await mobile.locator('#all-day').isChecked(),true);
  assert.equal(await mobile.locator('#event-time').isVisible(),false);
  await mobile.locator('#event-note').focus();
  await mobile.keyboard.press('Tab');
  assert.notEqual(await mobile.evaluate(()=>document.activeElement.id),'event-note');
  await mobile.getByText('時刻を指定',{exact:true}).tap();
  assert.equal(await mobile.locator('#event-time').isVisible(),true);
  assert.equal(await mobile.locator('#event-end-time').isVisible(),true);
  await mobile.getByText('終日',{exact:true}).filter({visible:true}).last().tap();
  assert.equal(await mobile.locator('#event-time').isVisible(),false);
  await mobile.locator('#event-title').fill('バイト 早');
  await mobile.locator('#event-color').fill('#9333ea');
  await mobile.locator('#event-form button[type=submit]').click();
  await editor.waitFor({state:'hidden'});
  const allDay = mobile.locator('#agenda-list .event-open').filter({hasText:'バイト 早'});
  await allDay.tap();
  assert.equal(await mobile.locator('#all-day').isChecked(),true);
  assert.equal(await mobile.locator('#event-time').isVisible(),false);
  assert.equal(await mobile.locator('#event-title').inputValue(),'バイト 早');
  assert.equal(await mobile.locator('#event-color').inputValue(),'#9333ea');

  const desktop = await browser.newPage({viewport:{width:1280,height:844}});
  await seed(desktop);
  await desktop.goto(origin);
  await desktop.locator('.workspace').waitFor();
  await openToday(desktop);
  assert.equal(await desktop.locator('.event-bar time, #agenda-list .event-open time').count(), 0);
  assert.deepEqual(await desktop.locator('#agenda-list .event-open').evaluateAll(items => items.map(item => item.dataset.eventId)),
    ['all-day','overnight','early','late']);

  const companion = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await seed(companion);
  await companion.goto(`${origin}/?companion`);
  await companion.locator('.workspace').waitFor();
  await openToday(companion);
  await row(companion,'early').tap();
  await companion.locator('#details').waitFor();
  assert.equal(await companion.locator('#edit-details').isVisible(),false);
  assert.equal(await companion.locator('#editor').isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS: mobile tap, owner/companion, native inputs, round-trip and desktop chronology');
} finally {
  await browser?.close();
  server.close();
}
