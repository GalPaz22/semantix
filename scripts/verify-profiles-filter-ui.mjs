import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const base = process.env.PROFILES_QA_URL || 'http://127.0.0.1:3112';
const output = '/tmp/profiles-filter-qa';
await mkdir(output, { recursive: true });
const browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage(), errors = [], requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluateOnNewDocument(() => localStorage.setItem('cookieConsent', JSON.stringify({ necessary: true, analytics: false, marketing: false })));
  const profile = { key: 'fixture', email: 'dana@example.test', firstName: 'דנה', phone: null, sources: ['order'], sessions: 1,
    activity: { searches: 1, clicks: 1, cart: 1, orders: 1, conversations: 0 }, revenue: 1699,
    lastSearches: ['שעון ריצה'], orders: [{ id: '500', total: 1699, at: null, items: ['Forerunner 265'] }], conversations: [] };
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url()); let data;
    if (url.pathname === '/api/auth/session') data = { user: { email: 'fixture@example.test', onboardingComplete: true }, expires: '2099-01-01T00:00:00Z' };
    else if (url.pathname.startsWith('/api/customer-dashboard/')) {
      if (url.pathname.endsWith('/dashboard')) data = { store: { name: 'חנות בדיקה', profiles: true }, report: null };
      else if (url.pathname.endsWith('/dashboard/profiles')) {
        const params = Object.fromEntries(url.searchParams);
        requests.push(params);
        const filtered = !!params.purchasedProduct;
        const missing = params.purchasedProduct === 'missing';
        data = { profiles: missing ? [] : [profile], total: missing ? 0 : filtered ? 1 : 26, page: Number(params.page), totalPages: filtered ? 1 : 2 };
      } else data = [];
    }
    if (data !== undefined) return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    return request.continue();
  });
  const clickText = async (label) => {
    for (const button of await page.$$('button')) if (await button.evaluate((el, text) => el.textContent.trim() === text && !!el.getClientRects().length, label)) { await button.click(); return; }
    throw Error('Missing button: ' + label);
  };
  const submit = async () => {
    const response = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/dashboard/profiles'));
    await clickText('חפש');
    await response;
    await page.waitForFunction(() => !document.body.innerText.includes('טוען נתונים…'));
  };
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(base + '/dashboard/client?panel=profiles', { waitUntil: 'networkidle0' });
  try { await page.waitForSelector('[aria-label="מוצר שנרכש"]'); }
  catch (error) {
    console.error(JSON.stringify({ errors, requests, page: await page.evaluate(() => document.body.innerText) }));
    throw error;
  }
  await page.waitForFunction(() => document.body.innerText.includes('עמוד 1 מתוך 2'));
  await clickText('הבא');
  await page.waitForFunction(() => document.body.innerText.includes('עמוד 2 מתוך 2'));
  await page.type('[aria-label="מוצר שנרכש"]', 'Forerunner');
  await page.type('[aria-label="חיפוש לקוח"]', 'דנה');
  await submit();
  assert.equal(requests.at(-1).page, '1');
  assert.equal(requests.at(-1).query, 'דנה');
  assert.equal(requests.at(-1).purchasedProduct, 'Forerunner');
  await page.waitForFunction(() => document.body.innerText.includes('בהזמנה שהושלמה'));
  await page.screenshot({ path: output + '/desktop.png' });
  await clickText('ניקוי סינון');
  await page.waitForFunction(() => document.body.innerText.includes('עמוד 1 מתוך 2'));
  assert.equal(requests.at(-1).purchasedProduct, undefined);
  assert.equal(requests.at(-1).query, undefined);
  assert.equal(await page.$eval('[aria-label="מוצר שנרכש"]', (el) => el.value), '');
  await page.setViewport({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().left >= innerWidth);
  await page.type('[aria-label="מוצר שנרכש"]', 'missing');
  await submit();
  await page.waitForFunction(() => document.body.innerText.includes('לא נמצאו לקוחות שרכשו מוצר תואם לסינון'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile fits without horizontal scrolling');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('input[aria-label]')].filter((el) => el.getClientRects().length).every((el) => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth;
  })), 'filter inputs remain inside the mobile viewport');
  await page.screenshot({ path: output + '/mobile-empty.png' });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, combinedFilters: true, resetsPage: true, clearsFilters: true, mobileEmptyState: true, output }));
} finally { await browser.close(); }
