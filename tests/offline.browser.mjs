import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const engine = process.env.PLAYWRIGHT_ENGINE || 'chromium';
const browserType = require(process.env.PLAYWRIGHT_PATH || 'playwright')[engine];
const fixture = (mode,input={}) => {
  const r = spawnSync(process.env.PHP_BINARY,['tests/companion-fixture.php',mode],{input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
};
const username = 'offline_owner', password = randomBytes(24).toString('base64url');
async function until(read,accept) {
  const end = Date.now() + 10000;
  do {
    if (accept(await read())) return;
    await sleep(30);
  } while (Date.now() < end);
  assert.fail('Timed out waiting for saved copy: ' + accept);
}
fixture('prepare');
fixture('seed-owner',{username,password});
const browser = await browserType.launch(engine === 'chromium' ? {channel:'chrome',args:['--ignore-certificate-errors']} : {});
const ctx = await browser.newContext({ignoreHTTPSErrors:true,timezoneId:'Asia/Tokyo',hasTouch:true,viewport:{width:390,height:844}});
try {
  const errors = [];
  ctx.on('page',p => p.on('pageerror',error => errors.push(error.message)));
  const page = await ctx.newPage();
  const root = 'https://localhost:8443/';
  const match = response => response.url().includes('action=offline-snapshot') && response.ok();
  const saved = async () => page.evaluate(() => CalendarOffline.snapshot());
  const synced = async () => page.waitForFunction(() => !document.querySelector('#offline-save').disabled);
  const off = () => until(saved,data => !data);
  const sync = async () => {
    const response = page.waitForEvent('response',match);
    await page.click('#offline-save');
    const result = await (await response).json();
    await synced();
    return result;
  };
  page.setDefaultTimeout(12000);
  for (const [path,expire] of [['',false],['offline.html',false],['',true]]) {
    const pair = await browser.newContext({ignoreHTTPSErrors:true,timezoneId:'Asia/Tokyo'});
    const active = await pair.newPage();
    await active.goto(root);
    await active.waitForSelector('#auth-submit:enabled');
    const waiting = await pair.newPage();
    await waiting.addInitScript(() => {
      const original = window.fetch.bind(window);
      const gate = new Promise(resolve => { window.releaseSession = resolve; });
      window.sessionChecks = [];
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (new URL(response.url).searchParams.get('action') === 'session') {
          window.sessionChecks.push((await response.clone().json()).authenticated);
          if (window.sessionChecks.length === 1) await gate;
        }
        return response;
      };
    });
    await waiting.goto(root + path);
    await waiting.waitForFunction(() => window.sessionChecks.length === 1);
    await active.fill('#auth-user',username);
    await active.fill('#auth-password',password);
    await active.click('#auth-submit');
    await active.click('#account');
    await active.click('#offline-save');
    const optIn = () => active.evaluate(async () => [CalendarOffline.enabled(),Boolean(await CalendarOffline.snapshot())]);
    await until(optIn,flags => flags.every(Boolean));
    if (expire) {
      const cookie = (await pair.cookies(root)).find(item => item.name === 'calendar_session');
      fixture('expire-session',{session:cookie.value});
    }
    await waiting.evaluate(() => window.releaseSession());
    await waiting.waitForFunction(() => window.sessionChecks.length >= 2,null,{timeout:5000});
    assert.deepEqual(await waiting.evaluate(() => window.sessionChecks),[false,!expire]);
    if (!path) await waiting.waitForSelector(expire ? '#auth-submit:enabled' : '#account');
    await until(optIn,flags => flags.every(flag => flag === !expire));
    assert.equal(await active.evaluate(async () => (await (await fetch('api.php?action=session')).json()).authenticated),!expire);
    await pair.close();
  }

  const cases = [['events','owner'],['todos&date=2026-01-01','owner'],['todo-save','owner'],['events','expired'],['events','companion']];
  for (const [action,account] of cases) {
    const pair = await browser.newContext({ignoreHTTPSErrors:true,timezoneId:'Asia/Tokyo'});
    const waiting = await pair.newPage();
    if (action.startsWith('todos')) await waiting.addInitScript(() => Object.defineProperty(window,'BroadcastChannel',{value:undefined}));
    await waiting.goto(root);
    await waiting.waitForSelector('#auth-submit:enabled');
    await waiting.evaluate(action => {
      const original = window.fetch.bind(window);
      const gate = new Promise(resolve => { window.releaseReply = resolve; });
      window.attempts = 0;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (new URL(response.url).searchParams.get('action') === action.split('&')[0]) {
          window.attempts++;
          await gate;
        }
        return response;
      };
      const data = action === 'todo-save' ? {id:'do-not-retry',date:'2026-01-01',title:'再送しない',done:false,version:0} : undefined;
      window.denied = CalendarStore.request(action,data).then(() => 200,error => error.status);
    },action);
    await waiting.waitForFunction(() => window.attempts === 1);
    const active = await pair.newPage();
    await active.goto(root);
    await active.waitForSelector('#auth-submit:enabled');
    const signIn = async name => {
      await active.fill('#auth-user',name);
      await active.fill('#auth-password',password);
      await active.click('#auth-submit');
      await active.waitForSelector('#account');
    };
    await signIn(username);
    if (account === 'companion') await active.evaluate(async password => {
      await CalendarStore.request('companion-create',{username:'viewer',password});
      const {start:date} = await CalendarStore.request('offline-snapshot');
      await CalendarStore.request('todo-save',{id:'private-todo',date,title:'本人の非公開項目',done:false,version:0});
    },password);
    await active.click('#account');
    await active.click('#offline-save');
    const flags = () => active.evaluate(async () => [CalendarOffline.enabled(),Boolean(await CalendarOffline.snapshot())]);
    await until(flags,values => values.every(Boolean));
    if (account === 'expired') {
      const cookie = (await pair.cookies(root)).find(item => item.name === 'calendar_session');
      fixture('expire-session',{session:cookie.value});
    }
    let reader;
    if (account === 'companion') {
      reader = await pair.newPage();
      await reader.goto(root + 'offline.html');
      await reader.waitForFunction(() => document.querySelector('#offline-todos').textContent.includes('本人の非公開項目'));
      await active.click('#logout');
      await active.waitForSelector('#auth-submit:enabled');
      await signIn('viewer');
    }
    assert.deepEqual(await waiting.evaluate(async () => {
      window.releaseReply();
      return [await window.denied,window.attempts];
    }),[401,1]);
    await until(flags,values => values.every(value => value === (account === 'owner')));
    if (reader) {
      await reader.waitForSelector('#offline-empty');
      assert.equal(await reader.locator('#offline-todos').textContent(),'');
      assert.equal(await active.locator('#offline-preview').isVisible(),false);
    }
    await pair.close();
  }
  fixture('prepare');
  fixture('seed-owner',{username,password});

  await page.goto(root);
  await page.waitForSelector('#auth-submit:enabled');
  assert.equal(await page.evaluate(async () => (await fetch('api.php?action=offline-snapshot')).status),401);
  await page.fill('#auth-user',username);
  await page.fill('#auth-password',password);
  await page.click('#auth-submit');
  await page.waitForSelector('#account',{state:'visible'});
  await page.evaluate(async () => {
    const entry = await CalendarStore.request('offline-snapshot');
    const event = {id:'offline-event',title:'テスト用の予定',date:entry.start,endDate:entry.start,time:'',endTime:'',color:'#00bdd2',note:'保存しないメモ',links:[]};
    await CalendarStore.request('save',{event,version:0});
    await CalendarStore.request('todo-save',{id:'offline-todo',title:'テスト用のTodo',date:entry.start,done:false,version:0});
    await CalendarStore.request('todo-save',{id:'day30',title:'30日先は範囲内',date:entry.end,done:false,version:0});
    const nextDay = new Date(entry.end + 'T00:00:00Z');
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    await CalendarStore.request('todo-save',{id:'day31',title:'31日先は範囲外',date:nextDay.toISOString().slice(0,10),done:false,version:0});
  });
  await page.click('#account');
  assert.equal(await saved(),null);
  const initial = await sync();
  assert.ok(!JSON.stringify(initial).includes('保存しないメモ'));
  assert.deepEqual(Object.keys(initial.events[0]).sort(),['date','endDate','endTime','time','title']);
  const unchanged = await sync();
  assert.equal(unchanged.unchanged,true);
  assert.equal(unchanged.events,undefined);
  assert.equal(unchanged.todos,undefined);
  await page.getByText('この端末に保存しました。',{exact:false}).waitFor();
  const cache = await page.evaluate(async () => {
    const shells = (await caches.keys()).filter(key => key.startsWith('calendar-offline:' + location.origin + '/:'));
    if (shells.length !== 1) throw new Error('Expected one active shell');
    const cache = await caches.open(shells[0]);
    return (await cache.keys()).map(k => new URL(k.url).pathname).sort();
  });
  assert.deepEqual(cache,['/calendar-core.js','/offline-month.css','/offline-month.js','/offline.html','/offline.js','/style.css']);
  assert.equal(JSON.stringify(await saved()).includes('保存しないメモ'),false);
  const boundary = await page.evaluate(async () => {
    const {start,end,todos} = await CalendarOffline.snapshot();
    return {days:(Date.parse(end)-Date.parse(start))/86400000,included:todos.some(t => t.title === '30日先は範囲内'),excluded:!todos.some(t => t.title === '31日先は範囲外')};
  });
  assert.deepEqual(boundary,{days:30,included:true,excluded:true});
  let snapshots = 0;
  page.on('request',request => { if (request.url().includes('action=offline-snapshot')) snapshots++; });
  const foreground = page.waitForEvent('response',match);
  await page.evaluate(() => {
    dispatchEvent(new Event('focus'));
    dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await foreground;
  await synced();
  assert.equal(snapshots,1);
  const cold = await ctx.newPage();
  const coldResponse = cold.waitForEvent('response',response => response.url().includes('action=offline-snapshot') && response.ok());
  await cold.goto('https://localhost:8443/');
  await coldResponse;
  await cold.close();
  await page.evaluate(async () => {
    await CalendarStore.request('todo-save',{id:'auto-todo',title:'自動更新のTodo',date:(await CalendarOffline.snapshot()).start,done:false,version:0});
  });
  await until(saved,data => data?.todos.some(t => t.title === '自動更新のTodo'));
  await synced();
  const holdSnapshot = tab => tab.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (...args) => {
      if (!String(args[0]).includes('action=offline-snapshot')) return real(...args);
      window.fetch = real;
      const response = await real(...args);
      await new Promise(resolve => { window.releaseSnapshot = resolve; });
      return response;
    };
  });
  const releaseSnapshot = tab => tab.evaluate(() => {
    window.releaseSnapshot();
    delete window.releaseSnapshot;
  });
  const waitForHold = tab => tab.waitForFunction(() => typeof window.releaseSnapshot === 'function');
  const add = (tab,id) => tab.evaluate(async id => {
    await CalendarStore.request('todo-save',{id,title:id,done:false,version:0,date:(await CalendarOffline.snapshot()).start});
  },id);
  const waitForTodo = id => until(saved,data => data?.todos.some(t => t.title === id));
  const other = await ctx.newPage();
  const first = other.waitForEvent('response',match);
  await other.goto(root);
  await first;
  await other.waitForFunction(() => !document.querySelector('#offline-save').disabled);
  await holdSnapshot(other);
  await other.evaluate(() => CalendarOffline.schedule());
  await waitForHold(other);
  await add(page,'newer-tab');
  await waitForTodo('newer-tab');
  await releaseSnapshot(other);
  await other.waitForFunction(() => !document.querySelector('#offline-save').disabled);
  assert.ok((await saved()).todos.some(t => t.title === 'newer-tab'));
  await other.close();
  await synced();
  await holdSnapshot(page);
  await page.click('#offline-save');
  await waitForHold(page);
  const beforeChanges = snapshots;
  await add(page,'queued-one');
  await add(page,'queued-two');
  await releaseSnapshot(page);
  await waitForTodo('queued-two');
  await synced();
  assert.equal(snapshots - beforeChanges,1);

  const beforeFailure = await saved();
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (...args) => {
      if (!String(args[0]).includes('action=offline-snapshot')) return real(...args);
      window.fetch = real;
      return new Response('unavailable',{status:503});
    };
  });
  await page.click('#offline-save');
  await page.getByText('同期できませんでした。',{exact:false}).waitFor();
  assert.deepEqual(await saved(),beforeFailure);
  await holdSnapshot(page);
  await page.click('#offline-save');
  await waitForHold(page);
  await page.click('#offline-delete');
  await off();
  await releaseSnapshot(page);
  await synced();
  assert.equal(await saved(),null);
  await holdSnapshot(page);
  await page.click('#offline-save');
  await waitForHold(page);
  await page.click('#offline-delete');
  await page.getByText('保存をオフにし、',{exact:false}).waitFor();
  await releaseSnapshot(page);
  await synced();
  assert.equal(await saved(),null);
  await sync();
  await holdSnapshot(page);
  await page.click('#offline-save');
  await waitForHold(page);
  await page.evaluate(() => CalendarStore.request('logout',{}));
  await releaseSnapshot(page);
  await synced();
  assert.equal(await saved(),null);
  await page.evaluate(async credentials => {
    await CalendarStore.request('login',credentials);
    await CalendarStore.request('companion-create',{username:'offline_guest',password:credentials.password});
  },{username,password});
  await sync();
  await page.evaluate(credentials => CalendarStore.request('login',credentials),{username:'offline_guest',password});
  await page.waitForSelector('#offline-controls',{state:'hidden'});
  assert.equal(await saved(),null);
  assert.equal(await page.evaluate(async () => (await fetch('api.php?action=offline-snapshot')).status),403);
  await page.evaluate(credentials => CalendarStore.request('login',credentials),{username,password});
  await sync();
  console.log('PASS: overlapping requests, queued mutations, outage, disable and logout races, companion isolation');
  const unavailable = await ctx.newPage();
  await unavailable.addInitScript(() => {
    const real = window.fetch;
    window.fetch = (input,...options) => String(input).includes('action=session')
      ? Promise.resolve(new Response('not available',{status:503}))
      : real(input,...options);
  });
  await unavailable.goto(root);
  await unavailable.waitForSelector('#offline-page');
  await unavailable.locator('#weeks .event-bar').getByText('テスト用の予定',{exact:true}).waitFor();
  await unavailable.close();

  const blocked = await ctx.newPage();
  await blocked.addInitScript(() => Object.defineProperty(window,'indexedDB',{get() { throw new Error('storage unavailable'); }}));
  await blocked.goto(root);
  await blocked.waitForSelector('#account',{state:'visible'});
  assert.equal(await blocked.locator('#offline-controls').isVisible(),false);
  assert.equal(await blocked.evaluate(async start => (await CalendarStore.request('todo-save',{id:'blocked',title:'blocked-storage',date:start,done:false,version:0})).ok,initial.start),true);
  await blocked.close();

  const oldSyncJst = await page.evaluate(() => new Promise((resolve,reject) => {
    const open = indexedDB.open('calendar-offline-v1');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('copies','readwrite');
      const store = tx.objectStore('copies');
      const read = store.get('/api.php');
      read.onsuccess = () => {
        read.result.data.savedAt -= 72 * 3600000;
        store.put(read.result,'/api.php');
      };
      tx.oncomplete = () => resolve(new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'}).format(read.result.data.savedAt));
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  }));

  const frame = () => {
    const bounds = selector => {
      const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
      return [x,y,width,height].map(Math.round);
    };
    return ['.calendar-toolbar','#pick-month','.toolbar-actions','.weekdays','#weeks'].map(bounds);
  };
  const onlineFrame = await page.evaluate(frame);
  assert.equal(await page.locator('#offline-toast').count(),0);
  await page.close();
  await ctx.setOffline(true);
  const newPage = await ctx.newPage();
  const unexpected = [];
  newPage.on('request',request => {
    const url = new URL(request.url());
    if (request.method() !== 'GET' || (url.pathname.endsWith('/api.php') && url.searchParams.get('action') !== 'session')) {
      unexpected.push(request.method() + ' ' + url.pathname);
    }
  });
  await newPage.addInitScript(() => {
    window.notices = 0;
    new MutationObserver(records => {
      for (const record of records) {
        if (record.target.id === 'offline-toast' && record.oldValue !== null && !record.target.hidden) window.notices++;
      }
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['hidden'],attributeOldValue:true});
  });

  await newPage.goto('https://localhost:8443/');
  await newPage.locator('#offline-toast').waitFor();
  assert.ok((await newPage.locator('#offline-toast').innerText()).includes(oldSyncJst + '（日本時間）'));
  assert.deepEqual(await newPage.evaluate(frame),onlineFrame);
  const title = () => newPage.locator('#month-title').innerText();
  const toMonth = async (year,month) => {
    await newPage.click('#pick-month');
    await newPage.fill('#pick-year',String(year));
    await newPage.selectOption('#pick-month-number',String(month));
    await newPage.click('#month-picker [type=submit]');
    assert.equal(await title(),year + '年 ' + month + '月');
  };
  await toMonth(2028,2);
  if (engine === 'chromium') {
    const client = await ctx.newCDPSession(newPage);
    for (const [from,to,expected] of [[310,80,3],[80,310,2]]) {
      const {y} = await newPage.locator('#weeks').boundingBox();
      for (const [type,x] of [['touchStart',from],['touchMove',(from+to)/2],['touchMove',to],['touchEnd',to]]) {
        await client.send('Input.dispatchTouchEvent',{type,touchPoints:type === 'touchEnd' ? [] : [{x,y:y+60}]});
      }
      assert.equal(await title(),'2028年 ' + expected + '月');
    }
    await client.detach();
  }
  await newPage.click('#next');
  assert.equal(await title(),'2028年 3月');
  await newPage.click('#prev');
  assert.equal(await title(),'2028年 2月');
  await newPage.locator('#offline-toast').waitFor({state:'hidden',timeout:6000});
  await newPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await newPage.setViewportSize({width:1280,height:844});
  const focusedDay = await newPage.locator('.date-cell.selected').elementHandle();
  await focusedDay.focus();
  await newPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await focusedDay.waitForElementState('hidden');
  assert.equal(await newPage.locator('.date-cell.selected:focus').count(),1);
  await toMonth(1900,1);
  assert.equal(await newPage.locator('#prev').isDisabled(),true);
  await toMonth(2100,12);
  assert.equal(await newPage.locator('#next').isDisabled(),true);
  assert.equal(await newPage.evaluate(() => window.notices),1);
  assert.equal(await newPage.locator('#offline-toast').isVisible(),false);
  await newPage.setViewportSize({width:390,height:844});

  await newPage.click('#today');
  await newPage.locator('#offline-events').getByText('テスト用の予定',{exact:true}).waitFor();
  await newPage.click('#toggle-day-todo');
  await newPage.getByText('未完了：テスト用のTodo',{exact:true}).waitFor();
  assert.equal(await newPage.locator('#add:disabled,#add-day:disabled,#todo-input:disabled,#todo-form button:disabled').count(),4);
  assert.equal(await newPage.locator('#editor,[contenteditable=true]').count(),0);
  assert.equal(await newPage.evaluate(() => typeof CalendarStore),'undefined');
  await newPage.click('#account');
  assert.ok((await newPage.locator('#offline-info').innerText()).includes(oldSyncJst + '（日本時間）'));
  await newPage.click('#close-offline-details');
  const futureDay = await newPage.evaluate(async () => {
    const end = new Date((await CalendarOffline.snapshot()).end + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate()+1);
    return end.toISOString().slice(0,10);
  });
  await newPage.clock.setFixedTime(new Date(futureDay + 'T12:00:00+09:00'));
  await newPage.reload();
  await newPage.getByText('今日は保存範囲外のため未同期です。',{exact:false}).waitFor();
  await newPage.click('#today');
  await newPage.locator('#offline-day-status').waitFor();
  assert.equal(await newPage.getByText('予定なし',{exact:true}).count(),0);
  await newPage.clock.setFixedTime(new Date());

  await newPage.reload();
  await newPage.click('#today');
  await newPage.locator('#offline-events').getByText('テスト用の予定',{exact:true}).waitFor();
  assert.deepEqual(unexpected,[]);
  assert.equal(await newPage.evaluate(() => window.notices),1);
  const restored = newPage.waitForEvent('response',match);
  await ctx.setOffline(false);
  await restored;
  await until(() => newPage.evaluate(() => CalendarOffline.snapshot()),data => data?.savedAt > Date.now() - 60000);
  assert.ok((await newPage.evaluate(() => CalendarOffline.snapshot())).todos.some(todo => todo.title === 'blocked-storage'));
  await newPage.evaluate(() => CalendarStore.request('logout',{}));
  await ctx.setOffline(true);
  await newPage.reload();
  await newPage.getByText('オフラインで表示できる保存データがありません。',{exact:false}).waitFor();
  assert.equal(await newPage.locator('.workspace').isVisible(),false);
  assert.equal(await newPage.evaluate(() => window.notices),0);
  assert.deepEqual(errors,[]);
  console.log('offline view: owner setup, static cache only, private field exclusion, automatic update after saving, cold navigation/reload, and cross-tab logout clearing passed');
} finally {
  await browser.close();
}
