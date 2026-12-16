import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  for (const width of [390,1280]) {
    const mobile = width === 390;
    const page = await browser.newPage({viewport:{width,height:844},hasTouch:true,isMobile:mobile});
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    await page.goto(new URL('../demo-build/public_html/index.html',import.meta.url).href);
    if (!mobile) await page.addStyleTag({content:'html,body{overscroll-behavior-x:none}'});
    await page.click('#pick-month');
    await page.fill('#pick-year','2028');
    await page.selectOption('#pick-month-number','2');
    await page.click('#month-picker [type=submit]');
    const title = () => page.locator('#month-title').innerText();
    assert.equal(await title(),'2028年 2月');
    const client = await page.context().newCDPSession(page);
    async function swipe(from,to) {
      const box = await page.locator('#weeks').boundingBox();
      const y = box.y + 60;
      for (const [type,x] of [['touchStart',from],['touchMove',(from+to)/2],['touchMove',to],['touchEnd',to]]) {
        await client.send('Input.dispatchTouchEvent',{type,touchPoints:type === 'touchEnd' ? [] : [{x,y}]});
      }
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.locator('dialog[open]').count(),0);
    }
    await swipe(310,80);
    assert.equal(await title(),mobile ? '2028年 3月' : '2028年 2月');
    await swipe(80,310);
    assert.equal(await title(),'2028年 2月');
    await page.click('#prev');
    assert.equal(await title(),'2028年 1月');
    await page.click('.date-cell:not(.outside)');
    assert.equal(await page.isVisible('#todo-input'),!mobile);
    if (mobile) {
      await page.click('#toggle-day-todo');
      await page.fill('#todo-input','draft');
      await page.click('#toggle-day-todo');
      assert.equal(await page.isVisible('#todo-input'),false);
      await page.setViewportSize({width:667,height:375});
      await page.waitForFunction(() => [...document.querySelectorAll('.week')].every(week =>
        week.style.getPropertyValue('--mobile-tracks') === '0px' && week.clientHeight >= 34));
      await page.locator('.date-cell:not(.outside)').last().click();
      await page.setViewportSize({width:1280,height:844});
      await page.waitForSelector('#todo-input');
      assert.equal(await page.isVisible('#toggle-day-todo'),false);
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS: month navigation',width);
  }
} finally {
  await browser.close();
}
