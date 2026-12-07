import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

// Local browser fixture: all session/dashboard requests are intercepted.
const base = process.env.CONCIERGE_REVIEW_QA_URL || 'http://127.0.0.1:3111';
const output = process.env.CONCIERGE_REVIEW_QA_OUTPUT || '/tmp/concierge-review-qa';
await mkdir(output, { recursive: true });
const browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage(), errors = [], writes = [];
  await page.evaluateOnNewDocument(() => localStorage.setItem('cookieConsent', JSON.stringify({ necessary: true, analytics: false, marketing: false })));
  let correction = null, rejectSave = true;
  const outcome = { status: 'ok', counts: { click: 2, cart: 1, purchase: 1 }, recommendedCounts: { click: 1, cart: 0, purchase: 1 }, directClicks: null, events: [
    { kind: 'click', relation: 'shown_product', at: '2026-12-01T10:04:00Z', product: 'שעון לריצה' },
    { kind: 'cart', relation: 'other_product', at: '2026-12-01T10:05:00Z', product: 'צמיד בריאות' },
    { kind: 'purchase', relation: 'shown_product', at: '2026-12-01T10:06:00Z', orderId: '12345' },
  ] };
  const conversation = { id: 'fixture-a', query: 'שעון לריצה', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:03:00Z', turns: 2, hasTranscript: true, reason: 'consultative', outcome, contextRevision: 'fixture-context',
    transcript: [{ message: 'אני רוצה שעון לריצה עד 1,500 ש״ח', reply: 'מה מרחק הריצה השבועי שלך?', products: [], at: '2026-12-01T10:00:00Z' },
      { message: 'כשלושים קילומטר בשבוע', reply: 'השעון הזה מתאים לאימוני הריצה שלך.', products: [{ id: 'p-1', name: 'שעון לריצה', price: 1490 }], at: '2026-12-01T10:03:00Z' }], legacy: [] };
  const old = { id: 'fixture-old', query: 'שיחה ישנה', hasTranscript: false, turns: 1, transcript: [], legacy: [], contextRevision: 'old-context', outcome: { status: 'unavailable', reason: 'missing_identity', events: [] } };
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url()); let data, status = 200;
    if (url.pathname === '/api/auth/session') data = { user: { email: 'fixture@example.test', name: 'חנות בדיקה', onboardingComplete: true }, expires: '2099-01-01T00:00:00Z' };
    else if (url.pathname.startsWith('/api/customer-dashboard/')) {
      const path = url.pathname.slice('/api/customer-dashboard/'.length);
      if (path === 'dashboard') data = { store: { name: 'חנות בדיקה', platform: 'woocommerce' }, report: null };
      else if (path === 'concierge/conversations') data = { conversations: [{ ...conversation, correction }, old], total: 2, withTranscript: 1, totalPages: 1 };
      else if (path === 'concierge/conversations/fixture-a') data = { ...conversation, correction };
      else if (path === 'concierge/conversations/fixture-old') data = old;
      else if (path === 'concierge/conversations/fixture-a/correction') {
        writes.push(JSON.parse(request.postData()));
        if (rejectSave) { status = 503; data = { error: 'שמירה נכשלה, נסו שוב' }; rejectSave = false; }
        else { correction = { ...JSON.parse(request.postData()), revision: 'saved-revision', updatedAt: '2026-12-07T10:00:00Z' }; data = { saved: true, correction }; }
      } else data = [];
    }
    if (data !== undefined) return request.respond({ status, contentType: 'application/json', body: JSON.stringify(data) });
    return request.continue();
  });
  const clickText = async text => {
    await page.waitForFunction(label => [...document.querySelectorAll('button')].some(el => el.textContent.trim() === label && el.getClientRects().length > 0 && !el.disabled), {}, text);
    for (const button of await page.$$('button')) if (await button.evaluate((el, label) => el.textContent.trim() === label && el.getClientRects().length > 0, text)) { await button.click(); return; }
    throw Error('Button missing: ' + text);
  };
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(base + '/dashboard/client?panel=agent&chat=conversations', { waitUntil: 'networkidle0' });
  await page.waitForSelector('[aria-label="מה קרה בהמשך השיחה"]');
  assert.ok(await page.evaluate(() => document.body.innerText.includes('הזמנה 12345')));
  assert.ok(await page.$eval('section[aria-label="מה קרה בהמשך השיחה"]', el => el.innerText.includes('0 הוספות לסל') && el.innerText.includes('אין תיעוד ישיר של קליק')));
  assert.ok(await page.$eval('section[aria-label="מה קרה בהמשך השיחה"] details', el => !el.open));
  await page.click('section[aria-label="מה קרה בהמשך השיחה"] details summary');
  assert.ok(await page.$eval('section[aria-label="מה קרה בהמשך השיחה"] details', el => el.innerText.includes('צמיד בריאות') && el.innerText.includes('מוצר שלא הוצג בשיחה')));
  await page.click('section[aria-label="מה קרה בהמשך השיחה"] details summary');
  await page.screenshot({ path: output + '/desktop.png', fullPage: true });
  const correctionButtons = await page.$$('button');
  for (const button of correctionButtons) if ((await button.evaluate(el => el.textContent)).trim() === 'תיקון התשובה הזו') { await button.click(); break; }
  await page.waitForSelector('dialog[open]');
  assert.equal(await page.$eval('#correction-turn', el => el.value), '0');
  assert.ok(await page.$eval('dialog', el => el.innerText.includes('כשלושים קילומטר בשבוע')));
  await page.select('#correction-turn', '1');
  await page.type('#correction-note', 'יש לבדוק את התקציב לפני ההמלצה ולהסביר את ההבדלים.');
  await page.screenshot({ path: output + '/desktop-dialog.png', fullPage: true });
  await clickText('שמירת תיקון');
  await page.waitForSelector('dialog [role="alert"]');
  assert.ok(await page.$eval('#correction-note', el => el.value.includes('לבדוק את התקציב')));
  await clickText('שמירת תיקון');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(writes.length, 2);
  assert.equal(writes[1].turnIndex, 1);
  assert.equal(writes[1].contextRevision, 'fixture-context');
  assert.equal(writes[1].revision, null);
  assert.equal(writes[1].context, undefined);
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/customer-dashboard/concierge/conversations/fixture-a');
  await clickText('רענון');
  await refreshed;
  await page.waitForFunction(() => document.body.innerText.includes('תיקון שמור'));
  await clickText('עריכת תיקון');
  await page.waitForSelector('dialog[open]');
  assert.equal(await page.$eval('#correction-turn', el => el.value), '1');
  assert.ok(await page.$eval('#correction-note', el => el.value.includes('לבדוק את התקציב')));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.setViewport({ width: 390, height: 844 });
  await clickText('עריכת תיקון');
  await page.waitForSelector('dialog[open]');
  assert.ok(await page.evaluate(() => {
    const dialog = document.querySelector('dialog');
    const rect = dialog.getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && rect.width <= innerWidth && dialog.scrollWidth <= dialog.clientWidth;
  }), 'mobile dialog fits the viewport without horizontal scrolling');
  await page.screenshot({ path: output + '/mobile-dialog.png', fullPage: true });
  await page.type('#correction-note', ' תיקון נוסף מהמובייל.');
  await page.$eval('dialog', el => { el.scrollTop = el.scrollHeight; });
  await page.screenshot({ path: output + '/mobile-dialog-form.png', fullPage: true });
  await clickText('שמירת תיקון');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(writes.length, 3);
  assert.equal(writes[2].revision, 'saved-revision');
  for (const button of await page.$$('button[aria-pressed]')) if (await button.evaluate(el => el.textContent.includes('שיחה ישנה'))) { await button.click(); break; }
  await page.waitForFunction(() => document.body.innerText.includes('לשיחה הזו נשמרו נתוני פעילות בלבד'));
  assert.ok(await page.evaluate(() => document.querySelector('[aria-label="מה קרה בהמשך השיחה"]').innerText.includes('אין מזהה ביקור')));
  await page.screenshot({ path: output + '/mobile-unavailable.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, writes: writes.length, distinguishesOtherProducts: true, directClickUnknown: true, failedSaveRetainsDraft: true, persistedAfterRefresh: true, mobileDialog: true, mobileSave: true, output }));
} finally { await browser.close(); }
