#!/usr/bin/env node
// Visual QA for index.html: 2 viewports x 5 scroll checkpoints (0/25/50/75/100%).
//
//   npm ci && npm run qa          (or: node scripts/scrollshot.mjs)
//
// At every checkpoint it asserts: no horizontal overflow, no console.error or
// pageerror, web fonts loaded (document.fonts.ready + DM Sans),
// and saves a screenshot to qa-shots/ (git-ignored). On desktop it also checks
// that the 2px brass scroll hairline grows from 0% to 100% and that the
// segmented-track header is intact and unclipped. At every viewport it then checks the hero's first screen (audience,
// job, benefit and the private-demo step, via lib/first-screen.mjs), the quiet week beside one exception, the 8 straight
// answers, the hero CTAs, the 4-screen walkthrough, the static signed A4 record, and the demo form (topic pre-fill from
// the proprietor cards, inline errors, never overwriting typed words, mocked endpoints). It also checks the
// private-demo page carries no public self-serve links or QR code.
// 12 Dec 2026 (landing candidates): the home page is now candidate A. Checks tied to removed content (interactive hero
// phone, dock tabs, Today peek, autoplay, A4 sign-off toggle and Locum tab, phone-screen story sources) were replaced;
// each replacement is marked in place and listed in the pilot folder's site/COMPARISON.md.
// 15 Dec 2026: the founder asked for the interactive hero phone back. It sits beside the copy on desktop and under the
// hero on phones, rebuilt to match the current app; the phone check is marked [Added 15 Dec 2026] in interactions().
// Site checks (12 Dec 2026 website review): no third-party requests (fonts are self-hosted), favicon / robots / sitemap /
// share image served, JSON-LD parses, the fictional fridge-seal story agrees with itself everywhere (weekday of every
// "Ddd N Dec" date, due date, waiting line, one action, signed record, no ungated services), and the Terms/Privacy notice keeps
// Tab inside and gives focus back to the footer button that opened it.
//
// The page is served from the repo root by a tiny built-in static server.
// Exits 1 on any failure.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { firstScreen } from './lib/first-screen.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'qa-shots');
const require = createRequire(path.join(ROOT, 'package.json'));

let chromium;
try { ({ chromium } = require('playwright')); } catch {
  try { ({ chromium } = await import('playwright')); } catch {
    console.error('Playwright not found. Run `npm ci` first.');
    process.exit(1);
  }
}

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'narrow', width: 344, height: 882 },
];
const STOPS = [0, 25, 50, 75, 100];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };

// ---- static server -------------------------------------------------------
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(ROOT, url === '/' ? 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

// ---- helpers -------------------------------------------------------------
const results = [];
const pass = (msg) => { results.push(true); console.log('PASS ' + msg); };
const fail = (msg) => { results.push(false); console.log('FAIL ' + msg); };
const check = (ok, msg) => (ok ? pass(msg) : fail(msg));
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function openPage(browser, vp, opts = {}) {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, reducedMotion: opts.reducedMotion || 'no-preference' });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text() + (m.location() && m.location().url ? ' @ ' + m.location().url : '')); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(BASE, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { context, page, errors };
}

const hairline = (page) => page.evaluate(() => {
  const el = document.getElementById('scroll-progress-bar');
  if (!el) return null;
  const t = getComputedStyle(el).transform;
  const m = t && t !== 'none' ? t.match(/matrix\(([^,]+)/) : null;
  return { scale: m ? parseFloat(m[1]) : (t === 'none' ? 1 : 0), height: el.getBoundingClientRect().height };
});

const headerState = (page) => page.evaluate(() => {
  const h = document.getElementById('site-header');
  const track = document.getElementById('seg-track');
  if (!h) return { ok: false, why: 'no header' };
  const hb = h.getBoundingClientRect();
  const out = { top: Math.round(hb.top), height: Math.round(hb.height), headerFits: h.scrollWidth <= h.clientWidth + 1 && hb.right <= innerWidth + 1 };
  if (track && getComputedStyle(track).display !== 'none') {
    const tb = track.getBoundingClientRect();
    out.trackVisible = tb.width > 0 && tb.height > 0;
    out.trackFits = track.scrollWidth <= track.clientWidth + 1 && tb.left >= -1 && tb.right <= innerWidth + 1;
    out.linksFit = [...track.querySelectorAll('a')].every((a) => {
      const b = a.getBoundingClientRect();
      return b.width > 0 && b.left >= tb.left - 1 && b.right <= tb.right + 1 && a.scrollWidth <= a.clientWidth + 1;
    });
    out.links = track.querySelectorAll('a').length;
  }
  const cta = h.querySelector('.header-cta');
  if (cta) { const cb = cta.getBoundingClientRect(); out.ctaFits = cb.width > 0 && cb.right <= innerWidth + 1; }
  return out;
});

// ---- interactive states ----------------------------------------------------
async function interactions(page, vp, errors) {
  const tag = vp.name;
  const vis = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el || el.hidden) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }, sel);

  // Private-demo funnel: no public self-serve links, QR or install guide.
  const pub = await page.evaluate(() => {
    const txt = document.body.innerText;
    const banned = ['Open app', 'Open PharmLedger', 'Try an example pharmacy', 'Try example', 'Set up multiple pharmacies', 'Add to your home screen', 'Scan on phone'];
    return {
      words: banned.filter((w) => txt.includes(w)),
      appLinks: [...document.querySelectorAll('a[href*="app.pharmledger"]')].length,
      qr: !!document.querySelector('#qr-box, #install, script[src*="qrcode"]'),
      demoLinks: [...document.querySelectorAll('a[href="#demo"]')].map((a) => a.textContent.trim()),
    };
  });
  check(!pub.words.length && !pub.appLinks && !pub.qr && pub.demoLinks.includes('Request demo') && pub.demoLinks.includes('Request a private demo'),
    `${tag} private-demo only: 0 self-serve words ${JSON.stringify(pub.words)}, ${pub.appLinks} app links, QR/install ${pub.qr}; demo links: ${pub.demoLinks.join(' · ')}`);

  // [Changed 12 Dec 2026, landing candidates: the interactive hero phone, its 5 dock tabs and the Today peek were removed.]
  // Hero first screen (scripted, lib/first-screen.mjs): audience, job, benefit and the private-demo step all fully inside
  // the first viewport, at every viewport size this script runs.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await page.waitForTimeout(200);
  const fs1 = await page.evaluate(firstScreen);
  check(fs1.allFour && fs1.headerDemo, `${tag} hero first screen: audience ${fs1.audience}, job ${fs1.job} ("${fs1.h1}"), benefit ${fs1.benefit}, private-demo step ${fs1.nextStep}, header demo ${fs1.headerDemo} (${fs1.words} words)`);

  // Hero: a quiet week beside one exception (fictional Wattle Grove), both above the fold on phones.
  const wk = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.hero .wk')];
    return { n: cards.length, text: cards.map((c) => c.innerText.replace(/\s+/g, ' ')), fold: cards.every((c) => { const r = c.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }) };
  });
  check(wk.n === 2 && (vp.width > 920 || wk.fold) && /MON 7 DEC · ONE EXCEPTION/i.test(wk.text[0]) && /Vaccine fridge door seal worn/.test(wk.text[0]) && /Due Sun 13 Dec/.test(wk.text[0]) && /Waiting on: Seal technician · visit booked 7 Dec/.test(wk.text[0])
    && /MON 14 DEC · A QUIET WEEK/i.test(wk.text[1]) && /Nothing overdue\. One check due on Fri 18 Dec\./.test(wk.text[1]),
    `${tag} hero: one exception (Mon 7 Dec) beside a quiet week (Mon 14 Dec)${vp.width <= 920 ? ', both above the fold' : ''} ${JSON.stringify(wk.text)}`);

  // [Replaces the 5 dock tabs check] Straight answers: 8 questions, each opens and closes from the keyboard.
  const qa = [];
  for (const d of await page.locator('#questions summary').all()) {
    await d.focus(); await page.keyboard.press('Enter');
    const open = await d.evaluate((s) => s.parentElement.open && s.parentElement.querySelector('p').getBoundingClientRect().height > 0);
    await page.keyboard.press('Enter');
    qa.push(open && !(await d.evaluate((s) => s.parentElement.open)));
  }
  const topics = await page.evaluate(() => [...document.querySelectorAll('#questions details')].map((d) => d.dataset.topic).join(','));
  check(qa.length === 8 && qa.every(Boolean), `${tag} straight answers: ${qa.length} questions open and close with Enter (${topics})`);

  const cta = await page.evaluate(() => [...document.querySelectorAll('.hero .cta-row a')].map((a) => a.textContent.trim() + (a.classList.contains('btn-primary') ? ' (primary)' : '')).join(' | '));
  check(cta === 'Request a private demo (primary) | See how a week works', `${tag} hero CTAs: ${cta}`);

  // [Added 15 Dec 2026, founder's request: the interactive hero phone is back, rebuilt to match the current app.]
  // 5 dock tabs switch the screen by click and by arrow keys; the day switch moves between the two Mondays; + Log refuses
  // an empty title and keeps a new action on the page only; Ask finds the fridge seal; the phone never overflows.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  const ph = { tabs: [], keys: [], day: '', log: '', ask: '', overflow: [] };
  const phoneState = () => page.evaluate(() => {
    const sel = document.querySelector('#phone [role="tab"][aria-selected="true"]');
    const body = document.getElementById('p-body');
    const fr = document.getElementById('phone').getBoundingClientRect();
    const over = [...document.querySelectorAll('#phone *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > fr.right + 1 || r.left < fr.left - 1); }).length;
    return { tab: sel && sel.dataset.tab, focus: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.tab || '' : '', text: body.innerText.replace(/\s+/g, ' '), labelled: body.getAttribute('aria-labelledby'), over, stage: Math.round(document.getElementById('phone-stage').getBoundingClientRect().right) <= innerWidth };
  });
  const want = { today: /Nothing overdue/, reviews: /Required by law/i, actions: /Open \d/, inspect: /An inspector is here Opens Counter view \(read-only\)/, more: /Text size/i };
  for (const t of Object.keys(want)) {
    await page.click(`#phone [data-tab="${t}"]`);
    const st = await phoneState();
    ph.tabs.push(st.tab === t && want[t].test(st.text) && st.labelled === 'p-tab-' + t);
    if (st.over || !st.stage) ph.overflow.push(t);
  }
  await page.focus('#p-tab-today'); await page.click('#p-tab-today');
  for (const [key, t] of [['ArrowRight', 'reviews'], ['ArrowRight', 'actions'], ['End', 'more'], ['ArrowRight', 'today'], ['ArrowLeft', 'more'], ['Home', 'today']]) {
    await page.keyboard.press(key);
    const st = await phoneState();
    ph.keys.push(st.tab === t && st.focus === t);
  }
  await page.keyboard.press('3'); ph.keys.push((await phoneState()).tab === 'actions');
  await page.click('#p-tab-today');
  await page.click('.phone-day-b[data-day="7"]');
  const d7 = await phoneState();
  ph.day = /Mon 7 Dec/.test(d7.text) && /One action to check back today/.test(d7.text) && /Waiting · check back 7 Dec/.test(d7.text) ? 'ok' : d7.text.slice(0, 120);
  await page.click('.phone-day-b[data-day="14"]');
  await page.click('#p-log'); await page.click('#phone [data-go="save"]');
  const err = await page.evaluate(() => { const e = document.getElementById('p-log-e'); return e && e.textContent; });
  await page.fill('#p-log-t', 'Check fridge log'); await page.click('#phone [data-go="save"]');
  const logged = await phoneState();
  ph.log = err === 'The action needs a title.' && logged.tab === 'actions' && /Check fridge log/.test(logged.text) && /Open 1/.test(logged.text) ? 'ok' : `${err} / ${logged.text.slice(0, 80)}`;
  await page.click('#p-tab-today'); await page.click('#p-ask'); await page.fill('#p-q', 'fridge');
  const asked = await phoneState();
  ph.ask = /Vaccine fridge door seal worn/.test(asked.text) && /Nothing you type here is saved/.test(asked.text) ? 'ok' : asked.text.slice(0, 80);
  await page.click('#phone [data-go="back"]');
  await page.click('#p-tab-today');
  check(ph.tabs.length === 5 && ph.tabs.every(Boolean) && ph.keys.every(Boolean) && ph.day === 'ok' && ph.log === 'ok' && ph.ask === 'ok' && !ph.overflow.length,
    `${tag} hero phone: 5 tabs ${ph.tabs.map((b) => (b ? 'ok' : 'x')).join(' ')}, keys ${ph.keys.map((b) => (b ? 'ok' : 'x')).join(' ')}, Mon 7 Dec ${ph.day}, + Log ${ph.log}, Ask ${ph.ask}, overflow ${ph.overflow.join(',') || 'none'}`);

  // v1.1 phone checks: ledger date margins, S8 date & name first, navy inspector cover, expandable Counter view answers.
  const v11 = {};
  const dmCount = () => page.evaluate(() => ({
    dm: document.querySelectorAll('#p-body .p-row.has-dm > .p-dm').length,
    dated: document.querySelectorAll('#p-body .p-row.has-dm > .p-dm:not(.is-none)').length,
    over: (() => {
      const fr = document.getElementById('phone').getBoundingClientRect();
      return [...document.querySelectorAll('#phone *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > fr.right + 1 || r.left < fr.left - 1); }).length;
    })(),
  }));
  await page.click('.phone-day-b[data-day="14"]');
  const t14Dm = await dmCount();
  await page.click('.phone-day-b[data-day="7"]');
  const t7Dm = await dmCount();
  await page.click('#phone [data-go="view:all"]');
  const allDm = await dmCount();
  await page.click('#phone [data-go="back"]');
  await page.click('#p-tab-reviews');
  const revDm = await dmCount();
  await page.click('#p-tab-actions');
  const actOpenDm = await dmCount();
  await page.click('.phone-day-b[data-day="14"]');
  await page.click('#p-tab-actions');
  await page.click('#phone [data-go="list:closed"]');
  const actClosedDm = await dmCount();
  v11.margins = t14Dm.dated === 1 && t7Dm.dated === 2 && allDm.dated === 7 && revDm.dm === 4 && revDm.dated === 3 && actOpenDm.dated === 1 && actClosedDm.dated === 1
    && [t14Dm, t7Dm, allDm, revDm, actOpenDm, actClosedDm].every((x) => x.over === 0);

  // S8 stocktake: date and name asked first, nothing pre-selected, Choose date… shows date input.
  await page.click('#p-tab-reviews');
  await page.click('#phone [data-go="view:s8"]');
  const s8Init = await page.evaluate(() => {
    const facts = document.querySelector('#p-body .p-s8facts');
    const q1 = document.querySelector('#p-body .p-q');
    const dateBox = document.querySelector('#p-body .p-date-box');
    const pressed = [...document.querySelectorAll('#p-body .p-s8facts [aria-pressed="true"]')].length;
    const before = !!(facts && q1 && (facts.compareDocumentPosition(q1) & Node.DOCUMENT_POSITION_FOLLOWING));
    return { before, text: facts ? facts.innerText.replace(/\s+/g, ' ') : '', pressed, dateHidden: !!dateBox && dateBox.hidden };
  });
  await page.click('#phone [data-go="s8date:today"]');
  const s8Today = await page.getAttribute('#phone [data-go="s8date:today"]', 'aria-pressed');
  await page.click('#phone [data-go="s8date:choose"]');
  const s8ChooseVis = await page.isVisible('#p-s8-date');
  await page.click('#phone [data-go="s8by:Jordan Avery"]');
  const s8ByVal = await page.inputValue('#p-s8-by');
  const s8Over = (await dmCount()).over;
  v11.s8 = s8Init.before && /When was the stocktake done\?/.test(s8Init.text) && /Completed by/.test(s8Init.text)
    && s8Init.pressed === 0 && s8Init.dateHidden && s8Today === 'true' && s8ChooseVis && s8ByVal === 'Jordan Avery' && s8Over === 0;
  await page.click('#phone [data-go="back"]');

  // Inspect -> navy cover -> Counter view with answers opening in place -> Exit.
  await page.click('#p-tab-inspect');
  await page.click('#phone .p-inspector');
  const cover = await page.evaluate(() => {
    const c = document.querySelector('#p-body .p-cover');
    const fr = document.getElementById('phone').getBoundingClientRect();
    const over = [...document.querySelectorAll('#phone *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > fr.right + 1 || r.left < fr.left - 1); }).length;
    return c ? {
      bg: getComputedStyle(c).backgroundColor,
      text: c.innerText.replace(/\s+/g, ' '),
      dockHidden: getComputedStyle(document.querySelector('#phone .p-dock')).display === 'none',
      over,
    } : null;
  });
  await page.click('#phone [data-go="view:counter"]');
  const cvClosed = await page.evaluate(() => ({
    rows: document.querySelectorAll('#p-body details.p-ask-d').length,
    dm: document.querySelectorAll('#p-body details.p-ask-d > summary > .p-dm').length,
    dated: document.querySelectorAll('#p-body details.p-ask-d > summary > .p-dm:not(.is-none)').length,
    openBefore: document.querySelectorAll('#p-body details.p-ask-d[open]').length,
    dockHidden: getComputedStyle(document.querySelector('#phone .p-dock')).display === 'none',
  }));
  await page.click('#p-body li[data-ans="s8"] > details > summary');
  const cvOpen = await page.evaluate(() => {
    const d = document.querySelector('#p-body li[data-ans="s8"] > details');
    const fr = document.getElementById('phone').getBoundingClientRect();
    const over = [...document.querySelectorAll('#phone *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > fr.right + 1 || r.left < fr.left - 1); }).length;
    return { open: !!d?.open, text: d ? d.innerText.replace(/\s+/g, ' ') : '', over };
  });
  await page.click('#phone [data-go="back"]');
  const afterExit = await phoneState();
  v11.cover = !!cover && cover.bg === 'rgb(58, 90, 140)' && /Wattle Grove Pharmacy/.test(cover.text) && /Show the records/.test(cover.text) && /Only you see this\./.test(cover.text) && cover.dockHidden && cover.over === 0;
  v11.counter = cvClosed.rows === 4 && cvClosed.dm === 4 && cvClosed.dated === 2 && cvClosed.openBefore === 0 && cvClosed.dockHidden
    && cvOpen.open && /Stocktake done 18 Sep/.test(cvOpen.text) && cvOpen.over === 0 && afterExit.tab === 'inspect';
  await page.click('#p-tab-today');
  check(v11.margins && v11.s8 && v11.cover && v11.counter,
    `${tag} hero phone v1.1: margins ${v11.margins}, S8 facts first ${v11.s8}, navy cover ${v11.cover}, Counter view details ${v11.counter} ${JSON.stringify({ t14Dm, t7Dm, allDm, revDm, actOpenDm, actClosedDm, s8Init, cover: cover && { bg: cover.bg, dockHidden: cover.dockHidden, over: cover.over }, cvClosed, cvOpen: { open: cvOpen.open, over: cvOpen.over } })}`);

  // See how a week works -> 4 static screens, Previous / Next (no autoplay)
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.click('.hero a[href="#walkthrough"]');
  await page.waitForTimeout(1400);
  const wtTop = await page.evaluate(() => Math.round(document.getElementById('walkthrough').getBoundingClientRect().top));
  const steps = [];
  const counts = [];
  for (let i = 0; i < 4; i++) {
    if (i > 0) await page.click('#wt-next');
    await page.waitForTimeout(280);
    counts.push(await page.evaluate(() => document.getElementById('wt-count').textContent));
    steps.push(await page.evaluate((k) => {
      const panels = [0, 1, 2, 3].map((n) => document.getElementById('loop-panel-' + n));
      const p = panels[k];
      const r = p.getBoundingClientRect();
      const img = p.querySelector('img');
      return panels.every((q, n) => q.hidden === (n !== k)) && r.width > 0 && (!img || (img.complete && img.naturalWidth > 0)) && p.scrollWidth <= p.clientWidth + 1 ? p.innerText.replace(/\s+/g, ' ').slice(0, 40) : false;
    }, i));
    await page.screenshot({ path: path.join(OUT, `${tag}-walkthrough-${i + 1}.png`) });
  }
  const ends = await page.evaluate(() => ({ prev: document.getElementById('wt-prev').disabled, next: document.getElementById('wt-next').disabled }));
  const quiet = await page.evaluate(() => document.getElementById('loop-panel-3').innerText.replace(/\s+/g, ' '));
  // Phones: heading, progress, dots, Previous/Next, then the screen, from top to bottom (Next stays put as the screen changes).
  if (vp.width <= 920) {
    const order = await page.evaluate(() => ['.sec-head h2', '#wt-count', '.wt-dots', '#wt-next', '.loop-stage'].map((q) => Math.round(document.querySelector('#walkthrough ' + q).getBoundingClientRect().top)));
    check(order.every((t, i) => i === 0 || t > order[i - 1]), `${tag} walkthrough order on phones: heading, progress, dots, Prev/Next, screen (tops ${order.join(' < ')})`);
  }
  check(Math.abs(wtTop) < 90 && steps.every(Boolean) && counts[0] === '1 of 4 · Spotted at the site visit' && /^4 of 4 · A quiet week/.test(counts[3]) && ends.next && !ends.prev && /Nothing overdue\./.test(quiet) && /\bclosed 12 Dec\b/i.test(quiet),
    `${tag} walkthrough: ${JSON.stringify(counts)}, "See how a week works" lands (top ${wtTop}px), 4 screens each show alone with loaded photos, Next disabled on the last ${JSON.stringify(steps)}`);

  // [Replaces the A4 sign-off toggle and Locum tab] The record: a static, signed A4 excerpt with both photos loaded.
  const rec = await page.evaluate(() => {
    const a = document.querySelector('#record .a4'); const t = a.innerText.replace(/\s+/g, ' ');
    const imgs = [...a.querySelectorAll('img')];
    return { t: /Wattle Grove Pharmacy · Evidence pack/.test(t) && /Signed · proprietor/.test(t) && /Jordan Avery, proprietor/.test(t) && /Check notes for patient details before sharing · Photo location data removed/.test(t),
      imgs: imgs.length === 2 && imgs.every((i) => i.complete && i.naturalWidth > 0 && /grayscale/.test(getComputedStyle(i).filter)), fits: a.scrollWidth <= a.clientWidth + 1, buttons: a.querySelectorAll('button, input').length };
  });
  check(rec.t && rec.imgs && rec.fits && rec.buttons === 0, `${tag} record: static signed A4 excerpt, Wattle Grove, patient-details reminder, both photos loaded in greyscale, fits the width ${JSON.stringify(rec)}`);
  // 13 Dec 2026 (sprint I, G4-08/G4-09, I1-02): the A4 mock used to say "Patient identifiers: 0", which the app can't
  // certify (it only asks owners to keep patient details out), so the assertion above now pins the app's own reminder.
  // The page must also not say the app "holds no" scripts or patient details, or name a "person responsible" for an
  // action: the app has no such field (the technician is recorded as who you're waiting on).
  const over = await page.evaluate(() => { const t = document.body.textContent.replace(/\s+/g, ' ');
    return ['Patient identifiers: 0', 'holds no scripts', 'person responsible'].filter((w) => t.toLowerCase().includes(w.toLowerCase())); });
  check(!over.length, `${tag} claims: no "Patient identifiers: 0", "holds no scripts" or "person responsible" ${JSON.stringify(over)}`);
  await page.screenshot({ path: path.join(OUT, `${tag}-record.png`) });
  // Demo form: pre-fill, inline errors, typed words kept
  await page.click('#proprietors [data-demo-topic="single"]');
  await page.waitForTimeout(900);
  const f1 = await page.evaluate(() => ({ topic: document.getElementById('demo-topic').value, top: Math.round(document.getElementById(innerWidth > 920 ? 'demo' : 'demo-form').getBoundingClientRect().top), focus: document.activeElement && document.activeElement.id }));
  await page.click('#proprietors [data-demo-topic="multi"]');
  await page.waitForTimeout(900);
  const f2 = await page.evaluate(() => document.getElementById('demo-topic').value);
  await page.fill('#demo-topic', 'Show me the S8 stocktake');
  await page.click('#proprietors [data-demo-topic="single"]');
  await page.waitForTimeout(900);
  const f3 = await page.evaluate(() => document.getElementById('demo-topic').value);
  await page.click('#demo-submit');
  const e1 = await page.evaluate(() => ({ name: !document.getElementById('demo-name-err').hidden, email: !document.getElementById('demo-email-err').hidden, focus: document.activeElement.id }));
  await page.screenshot({ path: path.join(OUT, `${tag}-form-errors.png`) });
  await page.fill('#demo-name', 'Sam Example');
  await page.fill('#demo-email', 'sam@example.com');
  const e2 = await page.evaluate(() => ({ name: !document.getElementById('demo-name-err').hidden, email: !document.getElementById('demo-email-err').hidden }));
  const vis1 = await vis('#demo-status');
  await page.click('#demo-submit'); await page.waitForTimeout(200);
  const fallback = await page.evaluate(() => document.getElementById('demo-status').textContent);
  check(/nothing was sent|email app should open|Ali will email you/.test(fallback), `${tag} demo form: submit answers honestly ("${fallback}")`);
  check(/^Single-site demo/.test(f1.topic) && Math.abs(f1.top) < 90 && f1.focus === 'demo-name' && /^Multi-site demo/.test(f2) && f3 === 'Show me the S8 stocktake'
    && e1.name && e1.email && e1.focus === 'demo-name' && !e2.name && !e2.email && !vis1,
    `${tag} demo form: single/multi pre-fill (${f1.topic.slice(0, 16)}… / ${f2.slice(0, 15)}…), lands at ${f1.top}px focused, typed words kept, both inline errors then cleared`);
  await page.screenshot({ path: path.join(OUT, `${tag}-form-filled.png`) });
  if (vp.name === 'mobile') await demoFormMocked(page, tag, errors);

  const m = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  check(m <= 0 && errors.length === 0, `${tag} after all interactions: ${Math.max(0, m)}px horizontal overflow, ${errors.length} errors ${errors.splice(0).join(' | ')}`);
}


// ---- site checks (12 Dec 2026 website review) ------------------------------
async function siteChecks(browser) {
  const tag = 'site';
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = []; const offsite = []; const fontFiles = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !/^(data|blob):/.test(u)) offsite.push(u); if (/\.woff2$/.test(u)) fontFiles.push(u.replace(BASE, '/')); });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await page.waitForTimeout(600);
  const fonts = await page.evaluate(() => ({ sans: document.fonts.check('600 16px "DM Sans"') }));
  check(offsite.length === 0 && fonts.sans && fontFiles.length === 1 && fontFiles.every((f) => f.startsWith('/assets/fonts/')),
    `${tag}: no third-party requests (${offsite.length ? offsite.join(', ') : 'none'}); fonts load from this site ${JSON.stringify(fontFiles)}`);

  // Files a browser, a search engine or a share preview asks for
  const files = {};
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-48.png', 'apple-touch-icon.png', 'og-card.png', 'robots.txt', 'sitemap.xml', 'assets/fonts/OFL-DM-Sans.txt']) {
    const r = await page.request.get(BASE + f); files[f] = r.status() + ' ' + (await r.body()).length;
  }
  const head = await page.evaluate(() => {
    const q = (sel, a = 'content') => document.querySelector(sel)?.getAttribute(a) || '';
    let ld = null; try { ld = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent); } catch {}
    return { title: document.title, desc: q('meta[name="description"]'), canon: q('link[rel="canonical"]', 'href'), og: q('meta[property="og:image"]'), tw: q('meta[name="twitter:card"]'),
      icons: [...document.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute('href')), ld: !!(ld && ld['@graph'] && ld['@graph'].some((g) => g['@type'] === 'Organization')) };
  });
  const robots = await (await page.request.get(BASE + 'robots.txt')).text();
  check(Object.values(files).every((v) => /^200 [1-9]/.test(v)) && head.icons.includes('/favicon.ico') && head.icons.every((h) => !h.startsWith('data:')) && head.ld &&
    head.canon === 'https://pharmledger.com.au/' && /^https:\/\/pharmledger\.com\.au\/og-card\.png$/.test(head.og) && head.tw === 'summary_large_image' &&
    head.desc.length >= 70 && head.desc.length <= 170 && head.title.length <= 70 && /Sitemap: https:\/\/pharmledger\.com\.au\/sitemap\.xml/.test(robots) && !/Disallow: \//.test(robots),
    `${tag}: favicon, share image, robots, sitemap, font licences served ${JSON.stringify(files)}; head ok (title ${head.title.length}, description ${head.desc.length} chars, JSON-LD ${head.ld})`);

  // The fictional fridge-seal story, read from every place that tells it.
  // [Changed 12 Dec 2026, landing candidates: the phone screens and the interactive A4 that used to tell it were removed.
  //  It is now told by the hero's two Mondays, the 4 walkthrough screens, the static A4 record and the answers.]
  const texts = [await page.evaluate(() => document.body.innerText)];
  const walk = await page.evaluate(() => [0, 1, 2, 3].map((n) => document.getElementById('loop-panel-' + n).textContent.replace(/\s+/g, ' ')).join(' | '));
  const hero = await page.evaluate(() => document.querySelector('.hero .week').innerText.replace(/\s+/g, ' '));
  const a4 = await page.evaluate(() => document.querySelector('#record').innerText.replace(/\s+/g, ' '));
  const answers = await page.evaluate(() => document.getElementById('questions').textContent.replace(/\s+/g, ' '));
  texts.push(walk, hero, a4, answers);
  const all = texts.join('\n');
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wrongDays = [...all.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day|sday|nesday|rsday|urday)?\.?,?[ \t]+(\d{1,2})[ \t]+(Dec|Nov)\b/gi)]
    .filter((m) => WD[new Date(Date.UTC(2026, /dec/i.test(m[3]) ? 11 : 10, Number(m[2]))).getUTCDay()].toLowerCase() !== m[1].slice(0, 3).toLowerCase()).map((m) => m[0]);
  check(wrongDays.length === 0, `${tag} story: every "weekday date" in 2026 is the right weekday (${wrongDays.length ? 'wrong: ' + wrongDays.join(', ') : 'checked ' + [...all.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}\s+(Dec|Nov)\b/g)].length})`);
  const story = {
    seal: /Thu 3 Dec/.test(walk) && /Vaccine fridge door seal worn at the lower corner\./.test(walk) && /visit booked 7 Dec/.test(walk) && /Replacement seal fitted 7 Dec; door closes firmly\./.test(walk) && /closed 12 Dec/i.test(walk) && /Mon 14 Dec/.test(walk)
      && /spotted 3 Dec 2026/.test(a4) && /new seal 7 Dec 2026/.test(a4) && /closed 12 Dec 2026/.test(a4) && /Before · 3 Dec 2026/.test(a4) && /After · 12 Dec 2026/.test(a4),
    // Replaces openUntilClosed: the action is due Sun 13 Dec everywhere it shows a due date, and waits on the technician.
    dueAndWaiting: [...all.matchAll(/\bDue (?:Sun )?(\d+) Dec/g)].every((m) => m[1] === '13') && /Due Sun 13 Dec/.test(hero) && /Waiting on: Seal technician · visit booked 7 Dec/.test(hero) && /Waiting on: Seal technician · visit booked 7 Dec/.test(walk),
    s8: /Fri 18 Dec/.test(texts[0]) && /S8 stocktake/.test(walk) && /every 3 months: last 18 Sep/i.test(walk),
    pharmacy: /Wattle Grove Pharmacy/.test(a4) && !/Sample NSW Community Pharmacy|Wattle Grove South/.test(all),
    // Replaces gated: the page never lists a service the sample pharmacy doesn't offer (S8 · DAA · OTP · Vaccination).
    gated: !/cannabis/i.test(all) && /only relevant checks show/.test(answers),
    // Replaces closedCount: the A4 shows one action raised at the visit, and the walkthrough follows exactly one action.
    oneAction: /Actions raised 1/.test(a4) && /1 open\. Only you close an action/.test(walk),
    // Replaces briefed: the visit is signed by the fictional proprietor, never by a real person.
    signed: /Signed off Jordan Avery, proprietor/.test(a4) && /Signed · proprietor/.test(a4),
    later: /12 Jun 2027/.test(a4),
  };
  check(Object.values(story).every(Boolean), `${tag} story: fridge seal 3 -> 7 -> 12 -> 14 Dec, due Sun 13 Dec, S8 Fri 18 Dec (last 18 Sep), one pharmacy name, one action, signed record, retrieved 12 Jun 2027 ${JSON.stringify(story)}`);
  const nsw = await page.evaluate(() => [...document.querySelectorAll('#nsw .nsw-row')].map((r) => r.querySelector('.nsw-badge').textContent.trim() + ' | ' + r.querySelector('h3').textContent.trim()));
  check(nsw.some((r) => /^Recommended \| Monthly script/.test(r)), `${tag}: NSW rules section labels the monthly spot-check as recommended, not law ${JSON.stringify(nsw)}`);

  // Terms & Privacy: focus moves in, Tab stays inside, Escape and Close give focus back to the button that opened it.
  await page.focus('[data-open-legal="privacy"]'); await page.keyboard.press('Enter'); await page.waitForTimeout(250);
  const inFocus = await page.evaluate(() => document.activeElement.id);
  const seen = new Set();
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); seen.add(await page.evaluate(() => !!document.activeElement.closest('#legal-modal'))); }
  await page.keyboard.press('Shift+Tab'); seen.add(await page.evaluate(() => !!document.activeElement.closest('#legal-modal')));
  const privText = await page.evaluate(() => document.getElementById('legal-modal-body').innerText);
  await page.keyboard.press('Escape'); await page.waitForTimeout(250);
  const back1 = await page.evaluate(() => document.activeElement.getAttribute('data-open-legal'));
  await page.click('[data-open-legal="terms"]'); await page.waitForTimeout(250); await page.click('#legal-modal-close'); await page.waitForTimeout(250);
  const back2 = await page.evaluate(() => document.activeElement.getAttribute('data-open-legal'));
  check(inFocus === 'legal-modal-close' && seen.size === 1 && seen.has(true) && back1 === 'privacy' && back2 === 'terms' && /Privacy Notice/.test(privText) && /fonts load from this site/.test(privText),
    `${tag}: Terms/Privacy notice traps Tab (${[...seen].join(',')}), Escape returns focus to ${back1}, Close returns focus to ${back2}`);
  check(errors.length === 0, `${tag}: 0 errors ${errors.join(' | ')}`);
  await context.close();
}


// Demo form against mocked endpoints only (nothing leaves this machine): every route below is fulfilled by Playwright.
async function demoFormMocked(page, tag, errors) {
  const MOCK = 'https://demo-endpoint.invalid/requests';
  const st = () => page.evaluate(() => { const s = document.getElementById('demo-status'); return { text: s.hidden ? '' : s.textContent, tone: s.dataset.tone || '' }; });
  const vals = () => page.evaluate(() => ['demo-name', 'demo-email', 'demo-topic'].map((id) => document.getElementById(id).value));
  const fillAll = async (n = 'Sam Example', e = 'sam@example.com', t = 'Show me the S8 stocktake') => { await page.fill('#demo-name', n); await page.fill('#demo-email', e); await page.fill('#demo-topic', t); };
  const setCfg = (endpoint, mailto = '') => page.evaluate(([a, b]) => { const f = document.getElementById('demo-form'); f.dataset.endpoint = a; f.dataset.mailto = b; }, [endpoint, mailto]);
  let hits = [];
  let reply = async (route) => route.fulfill({ status: 202, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"accepted":true}' });
  await page.route(MOCK, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type, accept' } });
    hits.push(JSON.parse(req.postData() || '{}'));
    return reply(route);
  });

  // 1. Not configured: honest, nothing sent, words kept.
  await setCfg(''); await fillAll(); await page.click('#demo-submit'); await page.waitForTimeout(100);
  const c1 = await st(), v1 = await vals();
  check(/nothing was sent/.test(c1.text) && c1.tone === 'bad' && v1[0] === 'Sam Example' && hits.length === 0, `${tag} demo form (mock): unconfigured says nothing was sent and keeps the words ("${c1.text}")`);

  // 2. Whitespace-only and malformed email rejected before any request.
  await setCfg(MOCK); await fillAll('   ', 'sam@example', '');
  await page.click('#demo-submit'); await page.waitForTimeout(100);
  const e = await page.evaluate(() => ({ n: !document.getElementById('demo-name-err').hidden, m: !document.getElementById('demo-email-err').hidden }));
  const bad = [];
  for (const addr of ['sam@@example.com', 'sam example@x.com', 'sam@example.c', '.sam@example.com', 'sam@-x.com']) { await page.fill('#demo-name', 'Sam'); await page.fill('#demo-email', addr); await page.click('#demo-submit'); await page.waitForTimeout(40); if (await page.evaluate(() => document.getElementById('demo-email-err').hidden)) bad.push(addr); }
  check(e.n && e.m && bad.length === 0 && hits.length === 0, `${tag} demo form (mock): whitespace-only name and 6 malformed emails refused, 0 requests${bad.length ? ' :: accepted ' + bad.join(', ') : ''}`);

  // 3. Genuine acceptance: one request, sending state while it waits, success only after 2xx, form cleared.
  let release; const gate = new Promise((r) => { release = r; });
  reply = async (route) => { await gate; return route.fulfill({ status: 202, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"accepted":true}' }); };
  await fillAll('Sam Example', 'Sam@Example.com.au', '  Show me the S8 stocktake  ');
  await page.click('#demo-submit');
  await page.evaluate(() => { const f = document.getElementById('demo-form'); f.requestSubmit(); f.requestSubmit(); }); // double submit while sending
  await page.waitForTimeout(150);
  const mid = await page.evaluate(() => ({ dis: document.getElementById('demo-submit').disabled, label: document.getElementById('demo-submit').textContent, busy: document.getElementById('demo-form').getAttribute('aria-busy'), text: document.getElementById('demo-status').textContent }));
  release(); await page.waitForTimeout(300);
  const c3 = await st(), v3 = await vals();
  check(hits.length === 1 && mid.dis && /Sending/.test(mid.label) && mid.busy === 'true' && !/Thanks/.test(mid.text) && /Thanks, Sam\. Your request has been received/.test(c3.text) && c3.tone === 'ok' && v3.join('') === ''
    && hits[0].name === 'Sam Example' && hits[0].email === 'Sam@Example.com.au' && hits[0].topic === 'Show me the S8 stocktake' && /^[0-9a-f-]{20,}$/i.test(hits[0].requestId),
    `${tag} demo form (mock): 1 request for 3 submits, "${mid.label}" while waiting, success only after 202, form cleared`);

  // 4. Server error, 4xx and 429: no success, words kept, retry works, same requestId on retry.
  hits = [];
  for (const [code, re] of [[500, /didn't send/], [400, /wasn't accepted/], [429, /Too many requests/]]) {
    reply = async (route) => route.fulfill({ status: code, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    await fillAll(); await page.click('#demo-submit'); await page.waitForTimeout(250);
    const c = await st(), v = await vals();
    check(re.test(c.text) && c.tone === 'bad' && v[0] === 'Sam Example' && v[2] === 'Show me the S8 stocktake' && !(await page.evaluate(() => document.getElementById('demo-submit').disabled)), `${tag} demo form (mock): HTTP ${code} shows "${c.text}" and keeps the words`);
  }
  reply = async (route) => route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '' });
  await page.click('#demo-submit'); await page.waitForTimeout(200);
  reply = async (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  await page.click('#demo-submit'); await page.waitForTimeout(250);
  const c4 = await st(); const last = hits.slice(-2);
  check(/received/.test(c4.text) && last.length === 2 && last[0].requestId === last[1].requestId, `${tag} demo form (mock): retry after a failure succeeds and reuses the request id`);

  // 5. Network failure and offline.
  reply = async (route) => route.abort('failed');
  await fillAll(); await page.click('#demo-submit'); await page.waitForTimeout(250);
  const c5 = await st();
  await page.context().setOffline(true);
  hits = [];
  await page.click('#demo-submit'); await page.waitForTimeout(150);
  const c6 = await st(), v6 = await vals();
  await page.context().setOffline(false);
  check(/didn't send/.test(c5.text) && /offline/.test(c6.text) && hits.length === 0 && v6[0] === 'Sam Example', `${tag} demo form (mock): network failure and offline both say nothing was sent and keep the words`);

  // 6. Spam trap: a filled hidden field sends nothing and claims nothing.
  reply = async (route) => route.fulfill({ status: 202, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  await page.evaluate(() => { document.getElementById('demo-fax').value = 'bot'; });
  await page.click('#demo-submit'); await page.waitForTimeout(150);
  const c7 = await st(); await page.evaluate(() => { document.getElementById('demo-fax').value = ''; });
  const trap = await page.evaluate(() => { const t = document.getElementById('demo-fax'); const r = t.getBoundingClientRect(); return { off: r.right < 0 || r.left > innerWidth, tab: t.tabIndex, hidden: t.closest('[aria-hidden="true"]') !== null }; });
  check(hits.length === 0 && !/received/.test(c7.text) && trap.off && trap.tab === -1 && trap.hidden, `${tag} demo form (mock): spam trap off-screen, unfocusable, hidden from screen readers; filled trap sends nothing`);

  // 7. Input limits and safe output: limits on the fields, markup in a name is shown as text, never parsed.
  const lim = await page.evaluate(() => ['demo-name', 'demo-email', 'demo-topic'].map((id) => document.getElementById(id).maxLength));
  await fillAll('<img src=x onerror="window.__xss=1">Sam', 'sam@example.com', 'x');
  await page.click('#demo-submit'); await page.waitForTimeout(250);
  const xss = await page.evaluate(() => ({ flag: window.__xss === 1, imgs: document.querySelectorAll('#demo-status img').length, text: document.getElementById('demo-status').textContent }));
  check(lim.join(',') === '100,254,1000' && !xss.flag && xss.imgs === 0 && /Thanks, <img/.test(xss.text), `${tag} demo form (mock): maxlength 100/254/1000, markup in a name stays plain text`);

  // 8. Mailto fallback is honest that the visitor must press Send.

  await setCfg('', 'requests@example.invalid');
  await fillAll();
  await page.click('#demo-submit'); await page.waitForTimeout(200);
  const c8 = await st();
  check(/isn't sent until you press Send/.test(c8.text) && c8.tone !== 'ok', `${tag} demo form (mock): mailto fallback says it isn't sent until the visitor presses Send ("${c8.text}")`);
  await setCfg('', '');
  await page.unroute(MOCK);
  // The browser logs each refused mock request (500/400/429/network) as a console error. Those are the failures this
  // block causes on purpose; drop exactly those, by their mock URL, and keep every other error for the final check.
  const mine = errors.filter((x) => x.includes(MOCK));
  for (const x of mine) errors.splice(errors.indexOf(x), 1);
  check(mine.length === 5, `${tag} demo form (mock): the 5 deliberate failures were the only resource errors logged (${mine.length})`);
  await page.fill('#demo-name', ''); await page.fill('#demo-email', ''); await page.fill('#demo-topic', '');
}

// ---- run -----------------------------------------------------------------
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const vp of VIEWPORTS) {
    const { context, page, errors } = await openPage(browser, vp);
    const bars = {};
    for (const pct of STOPS) {
      await page.evaluate((f) => {
        const max = document.documentElement.scrollHeight - innerHeight;
        window.scrollTo({ top: Math.round(max * f), behavior: 'instant' });
      }, pct / 100);
      await frames(page);
      await page.waitForTimeout(450); // let the 0.12s hairline and reveal transitions settle
      const tag = `${vp.name} ${vp.width}x${vp.height} @ ${String(pct).padStart(3)}%`;
      const m = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, iw: innerWidth,
          fontsStatus: document.fonts.status,
          sans: document.fonts.check('16px "DM Sans"'),
        };
      });
      const problems = [];
      if (Math.max(m.sw, m.bw) > m.iw) problems.push(`horizontal overflow ${Math.max(m.sw, m.bw)} > ${m.iw}`);
      if (errors.length) problems.push(errors.splice(0).join(' | '));
      if (m.fontsStatus !== 'loaded' || !m.sans) problems.push(`fonts not loaded (status=${m.fontsStatus}, DM Sans=${m.sans})`);
      if (vp.name === 'desktop' && (pct === 0 || pct === 100)) {
        const hs = await headerState(page);
        if (!(hs.top === 0 && hs.height >= 61 && hs.headerFits && hs.trackVisible && hs.trackFits && hs.linksFit && hs.ctaFits)) {
          problems.push('header clipped or broken ' + JSON.stringify(hs));
        }
      }
      bars[pct] = await hairline(page);
      const shot = path.join(OUT, `${vp.name}-${String(pct).padStart(3, '0')}.png`);
      await page.screenshot({ path: shot });
      check(problems.length === 0, `${tag}  overflow ${Math.max(m.sw, m.bw)}<=${m.iw}  fonts ok  0 errors  -> qa-shots/${path.basename(shot)}${problems.length ? '  :: ' + problems.join('; ') : ''}`);
    }
    if (vp.name === 'desktop') {
      const a = bars[0], b = bars[100];
      check(a && b && b.scale > a.scale + 0.5 && b.scale > 0.98 && Math.round(b.height) === 2,
        `desktop scroll hairline grows 2px brass: scaleX ${a && a.scale.toFixed(3)} @0% -> ${b && b.scale.toFixed(3)} @100% (height ${b && b.height}px)`);
    }
    await interactions(page, vp, errors);
    await context.close();
  }

  await siteChecks(browser);

  // Reduced motion: the demo links still land on the form and pre-fill it.
  const { context, page, errors } = await openPage(browser, VIEWPORTS[1], { reducedMotion: 'reduce' });
  await page.click('#proprietors [data-demo-topic="multi"]');
  await page.waitForTimeout(900);
  const rm = await page.evaluate(() => ({ topic: document.getElementById('demo-topic').value, top: Math.round(document.getElementById('demo-form').getBoundingClientRect().top) }));
  check(/^Multi-site demo/.test(rm.topic) && rm.top >= 0 && rm.top < 120 && errors.length === 0, `reduced motion: multi-site demo button jumps to the form (form top ${rm.top}px) and pre-fills "${rm.topic.slice(0, 24)}…"`);
  await context.close();
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `=== SCROLLSHOT: ${failed} FAIL of ${results.length}` : `=== SCROLLSHOT: ALL PASS (${results.length} checks, ${VIEWPORTS.length * STOPS.length} checkpoints + interactive states)`);
process.exit(failed ? 1 : 0);
