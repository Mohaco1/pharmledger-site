#!/usr/bin/env node
// Checks for the S8 stocktake page (/s8-stocktake/): the 3-month date, its edge cases, the calendar file, sources, and that
// nothing leaves the page.      npm run qa:s8-stocktake          (SHOTS=dir also saves screenshots)
import fs from 'node:fs'; import path from 'node:path';
import { chromium, serve, reporter, ROOT } from './lib/page-kit.mjs';
const { origin, close } = await serve(); const url = origin + '/s8-stocktake/';
const { ok, done } = reporter();
const SHOTS = process.env.SHOTS; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
await Promise.all([390, 1280].map(async (w) => {
  const ctx = await b.newContext({ viewport: { width: w, height: w === 390 ? 844 : 900 }, reducedMotion: 'reduce', timezoneId: 'Australia/Sydney', locale: 'en-AU', acceptDownloads: true });
  const p = await ctx.newPage(); const errs = []; const reqs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('request', (r) => reqs.push(r.url()));
  // 7:30 am on 29 December in Sydney is still 28 December in UTC, so a UTC slip would show here.
  await p.clock.setFixedTime(new Date('2026-12-28T20:30:00Z'));
  await p.goto(url, { waitUntil: 'load' });
  const loaded = reqs.length;
  const say = async (d) => { await p.fill('#last', d); return (await p.locator('#out-line').innerText()) + ' ' + (await p.locator('#out-sub').innerText()); };
  const cal = () => p.locator('#ics').isVisible();
  ok(`${w}: one h1, no calendar button before a date`, await p.locator('h1').count() === 1 && !(await cal()));
  const want = [
    ['2026-12-10', 'Count again by Wed 10 Mar 2027. That’s 71 days away.', true],
    ['2026-11-30', 'Count again by Sun 28 Feb 2027.', true],          // a shorter month ends on its last day
    ['2026-12-29', 'Count again by Mon 29 Mar 2027. That’s 90 days away.', true],
    ['2026-12-30', 'That date hasn’t happened yet.', false],
    ['2026-09-30', 'Count again by Wed 30 Dec 2026. That’s tomorrow.', true],
    ['2026-09-29', 'Your 3 months ends today.', false],
    ['2026-09-18', 'Your 3 months ended on Fri 18 Dec 2026.', false],
    ['0002-01-01', 'Enter a date to see when 3 months ends.', false]
  ];
  for (const [d, t, c] of want) { const got = await say(d); ok(`${w}: ${d} -> ${t}`, got.startsWith(t) && await cal() === c, got); }
  ok(`${w}: a count before 5 Nov 2026 says so, a later one doesn't`, /before the rule began on 5 November 2026/.test(await say('2026-10-20')) && !/before the rule began/.test(await say('2026-11-05')));
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `s8-stocktake-${w}.png`), fullPage: true });
  await say('2026-12-31'.replace('12-31', '12-10'));
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#ics')]);
  const ics = fs.readFileSync(await dl.path(), 'utf8');
  ok(`${w}: calendar file is an all-day entry on the date with a 7-day reminder`, dl.suggestedFilename() === 's8-stocktake-2027-03-10.ics' && /DTSTART;VALUE=DATE:20270310\r\n/.test(ics) && /DTEND;VALUE=DATE:20270311\r\n/.test(ics) && /TRIGGER:-P7D/.test(ics) && /DTSTAMP:\d{8}T\d{6}Z/.test(ics) && ics.split('\r\n').every((l) => l.length <= 75 || /^DESCRIPTION/.test(l)), ics);
  ok(`${w}: nothing but the calendar file is made after the page loads`, reqs.slice(loaded).every((r) => r.startsWith('blob:')) && reqs.slice(0, loaded).every((r) => r.startsWith(origin)), reqs.slice(loaded).join());
  ok(`${w}: nothing is stored`, await p.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length) === 0);
  const src = await p.evaluate(() => { const n = document.querySelectorAll('.src li').length; const used = [...document.querySelectorAll('.ref')].flatMap((r) => r.textContent.match(/\d+/g).map(Number)); return { n, bad: used.filter((x) => x < 1 || x > n), unused: [...Array(n)].map((_, i) => i + 1).filter((x) => !used.includes(x)) }; });
  ok(`${w}: every source number has a source and every source is used`, src.n === 4 && !src.bad.length && !src.unused.length, JSON.stringify(src));
  const loose = await p.evaluate(() => [...document.querySelectorAll('.doc section')].filter((s) => s.querySelector('.kind-law')).flatMap((s) => [...s.querySelectorAll('li, p:not(.kind)')]).filter((e) => !e.querySelector('.ref')).map((e) => e.textContent.slice(0, 50)));
  ok(`${w}: every line under "Required by law" carries a source`, !loose.length, loose.join(' | '));
  const small = await p.evaluate(() => [...document.querySelectorAll('button, input, .foot-tools a, .header-back')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 60)));
  ok(`${w}: buttons, fields and footer links are at least 44 px tall`, !small.length, small.join());
  ok(`${w}: no script errors`, !errs.length, errs.join()); await ctx.close();
}));
await b.close(); close(); done();
