#!/usr/bin/env node
// Visual QA for index.html: 2 viewports x 5 scroll checkpoints (0/25/50/75/100%).
//
//   npm ci && npm run qa          (or: node scripts/scrollshot.mjs)
//
// At every checkpoint it asserts: no horizontal overflow, no console.error or
// pageerror, web fonts loaded (document.fonts.ready + DM Sans / IBM Plex Mono),
// and saves a screenshot to qa-shots/ (git-ignored). On desktop it also checks
// that the 2px brass scroll hairline grows from 0% to 100% and that the
// segmented-track header is intact and unclipped. At both viewports it then
// taps through the interactive states: hero phone tabs, the 4-step fridge-seal
// walkthrough, the A4 sign-off toggle, and the demo form (topic pre-fill from
// the proprietor cards, inline errors, never overwriting typed words). It also
// checks the private-demo page carries no public self-serve links or QR code.
// Site checks (12 Dec 2026 website review): no third-party requests (fonts are self-hosted), favicon / robots / sitemap /
// share image served, JSON-LD parses, the fictional fridge-seal story agrees with itself everywhere (weekday of every
// "Ddd N Dec" date, A4 vs phone spot-check status, closed counts, service-gated rows), and the Terms/Privacy notice keeps
// Tab inside and gives focus back to the footer button that opened it.
//
// The page is served from the repo root by a tiny built-in static server.
// Exits 1 on any failure.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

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

  // Phones (<= 920px) see Today in the peek, so the full interactive phone waits behind "Try the interactive phone".
  if (vp.width <= 920) {
    const before = await page.evaluate(() => ({ stage: getComputedStyle(document.getElementById('phone-stage')).display, btn: document.getElementById('phone-reveal').getAttribute('aria-expanded') }));
    await page.click('#phone-reveal'); await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({ stage: getComputedStyle(document.getElementById('phone-stage')).display, btn: document.getElementById('phone-reveal').getAttribute('aria-expanded'), label: document.getElementById('phone-reveal').textContent }));
    check(before.stage === 'none' && before.btn === 'false' && after.stage !== 'none' && after.btn === 'true' && /Hide/.test(after.label),
      `${tag} hero phone: collapsed on phones until "Try the interactive phone" (${before.stage} -> ${after.stage}, aria-expanded ${before.btn} -> ${after.btn})`);
  } else {
    const d = await page.evaluate(() => ({ stage: getComputedStyle(document.getElementById('phone-stage')).display, btn: getComputedStyle(document.getElementById('phone-reveal')).display }));
    check(d.stage !== 'none' && d.btn === 'none', `${tag} hero phone: always shown on desktop, no expand button (${JSON.stringify(d)})`);
  }

  // Hero phone tabs
  const seen = [];
  for (const scr of ['reviews', 'actions', 'inspect', 'more', 'today']) {
    await page.click(`.p-dock button[data-screen="${scr}"]`);
    await frames(page);
    seen.push(await page.evaluate((s) => document.querySelector(`.p-dock button[data-screen="${s}"]`).getAttribute('aria-selected') === 'true' && document.getElementById('phone-body').innerText.trim().length > 20, scr));
  }
  check(seen.every(Boolean), `${tag} hero phone: 5 dock tabs switch screens ${JSON.stringify(seen)}`);

  // Hero (12 Dec design sprint): the compact Wattle Grove Today sits under the headline and is above the fold on phones.
  await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(200);
  const peek = await page.evaluate(() => {
    const el = document.getElementById('hero-peek'); const r = el.getBoundingClientRect(); const t = el.innerText.replace(/\s+/g, ' ');
    const line = el.querySelector('.hp-line'); const lr = line ? line.getBoundingClientRect() : { bottom: 1e9 };
    const rows = [...el.querySelectorAll('.hp-row')].map((b) => b.getBoundingClientRect().bottom);
    return { shown: r.height > 0, lineFold: lr.bottom <= innerHeight, rowFold: rows.length > 0 && rows[0] <= innerHeight, text: t };
  });
  if (vp.width <= 920) check(peek.shown && peek.lineFold && peek.rowFold && /Nothing overdue\. One follow-up due tomorrow\./.test(peek.text) && /Confirm fridge seal replacement · Tomorrow, 13 Dec/.test(peek.text) && /S8 stocktake · Fri 18 Dec/.test(peek.text),
    `${tag} hero: Wattle Grove Today above the fold ${JSON.stringify(peek)}`);
  const cta = await page.evaluate(() => [...document.querySelectorAll('.hero .cta-row a')].map((a) => a.textContent.trim() + (a.classList.contains('btn-primary') ? ' (primary)' : '')).join(' | '));
  check(cta === 'See how it works (primary) | Request a private demo', `${tag} hero CTAs: ${cta}`);

  // See how it works -> 4 sequential steps
  await page.click('.hero a[href="#walkthrough"]');
  await page.waitForTimeout(900);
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
  const quiet = await page.evaluate(() => document.getElementById('loop-panel-3').innerText.replace(/\s+/g, ' '));
  // Phones: heading, progress, the step, Previous/Next, Play, from top to bottom.
  if (vp.width <= 920) {
    const order = await page.evaluate(() => ['.sec-head h2', '#wt-count', '.wt-dots', '.loop-stage', '#wt-next', '#loop-play'].map((q) => Math.round(document.querySelector('#walkthrough ' + q).getBoundingClientRect().top)));
    check(order.every((t, i) => i === 0 || t > order[i - 1]), `${tag} walkthrough order on phones: heading, progress, step, Prev/Next, Play (tops ${order.join(' < ')})`);
  }
  check(Math.abs(wtTop) < 90 && steps.every(Boolean) && counts[0] === '1 of 4 · Spot an issue' && /^4 of 4/.test(counts[3]) && /Nothing overdue\./.test(quiet) && /\bclosed 12 Dec\b/i.test(quiet),
    `${tag} walkthrough: ${JSON.stringify(counts)}, "See how it works" lands (top ${wtTop}px), 4 steps each show one panel with loaded photos ${JSON.stringify(steps)}`);

  // A4 sign-off toggle + Locum tab
  await page.click('#paper [data-a4="evidence"]');
  const sealOf = () => page.evaluate(() => { const s = document.getElementById('a4-seal'); return s ? s.className : ''; });
  const s0 = await sealOf();
  await page.click('#a4-signoff-btn'); await page.waitForTimeout(250);
  const s1 = await sealOf();
  await page.screenshot({ path: path.join(OUT, `${tag}-a4-signed.png`) });
  await page.click('#a4-signoff-btn'); await page.waitForTimeout(250);
  const s2 = await sealOf();
  await page.click('#paper [data-a4="locum"]'); await page.waitForTimeout(150);
  const locum = await page.evaluate(() => /Locum/i.test(document.getElementById('a4-preview').innerText));
  await page.click('#paper [data-a4="evidence"]');
  check(/is-draft/.test(s0) && /is-signed/.test(s1) && /is-draft/.test(s2) && locum,
    `${tag} A4: sign-off toggles draft -> signed -> draft, Locum Day-1 Sheet tab renders`);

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
  const fonts = await page.evaluate(() => ({ sans: document.fonts.check('600 16px "DM Sans"'), mono: document.fonts.check('500 16px "IBM Plex Mono"') }));
  check(offsite.length === 0 && fonts.sans && fonts.mono && fontFiles.length >= 2 && fontFiles.every((f) => f.startsWith('/assets/fonts/')),
    `${tag}: no third-party requests (${offsite.length ? offsite.join(', ') : 'none'}); fonts load from this site ${JSON.stringify(fontFiles)}`);

  // Files a browser, a search engine or a share preview asks for
  const files = {};
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-48.png', 'apple-touch-icon.png', 'og-card.png', 'robots.txt', 'sitemap.xml', 'assets/fonts/OFL-DM-Sans.txt', 'assets/fonts/OFL-IBM-Plex-Mono.txt']) {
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
  const texts = [await page.evaluate(() => document.body.innerText)];
  const screen = async (s) => { await page.click(`.p-dock [data-screen="${s}"]`); await page.waitForTimeout(150); return page.evaluate(() => document.getElementById('phone-body').innerText); };
  const reviews = await screen('reviews');
  await page.click('#phone-agenda-btn'); await page.waitForTimeout(150);
  const agenda = await page.evaluate(() => document.getElementById('phone-body').innerText);
  const actionsOpen = await screen('actions');
  await page.click('[data-actions-tab="closed"]'); await page.waitForTimeout(150);
  const actionsClosed = await page.evaluate(() => document.getElementById('phone-body').innerText);
  const more = await screen('more'); const inspect = await screen('inspect'); await screen('today');
  await page.click('#phone-ask-btn'); await page.waitForTimeout(150);
  const ask = await page.evaluate(() => document.getElementById('phone-body').innerText);
  await page.click('#paper [data-a4="evidence"]'); await page.waitForTimeout(150);
  const a4 = await page.evaluate(() => document.getElementById('a4-preview').innerText);
  await page.click('#paper [data-a4="locum"]'); await page.waitForTimeout(150);
  const locum = await page.evaluate(() => document.getElementById('a4-preview').innerText);
  await page.click('#paper [data-a4="evidence"]');
  const walk = await page.evaluate(() => [0, 1, 2, 3].map((n) => document.getElementById('loop-panel-' + n).textContent.replace(/\s+/g, ' ')).join(' | '));
  texts.push(reviews, agenda, actionsOpen, actionsClosed, more, inspect, ask, a4, locum, walk);
  const all = texts.join('\n');
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wrongDays = [...all.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day|sday|nesday|rsday|urday)?\.?,?[ \t]+(\d{1,2})[ \t]+(Dec|Nov)\b/gi)]
    .filter((m) => WD[new Date(Date.UTC(2026, /dec/i.test(m[3]) ? 11 : 10, Number(m[2]))).getUTCDay()].toLowerCase() !== m[1].slice(0, 3).toLowerCase()).map((m) => m[0]);
  check(wrongDays.length === 0, `${tag} story: every "weekday date" in 2026 is the right weekday (${wrongDays.length ? 'wrong: ' + wrongDays.join(', ') : 'checked ' + [...all.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}\s+(Dec|Nov)\b/g)].length})`);
  const story = {
    seal: /3 Dec/.test(walk) && /7 Dec/.test(walk) && /closed 12 Dec/i.test(walk) && /14 Dec/.test(walk) && /spotted 3 Dec 2026/.test(a4) && /new seal 7 Dec 2026/.test(a4) && /closed 12 Dec 2026/.test(a4) && /replaced by the technician 7 Dec 2026, repair confirmed 12 Dec 2026/.test(locum),
    openUntilClosed: /confirm by 13 Dec/.test(actionsOpen) && /13 Dec/.test(ask) && /Tomorrow, 13 Dec/.test(texts[0]),
    s8: /Fri 18 Dec/.test(texts[0]) && /Due Fri 18 Dec 2026/.test(reviews),
    pharmacy: /Wattle Grove Pharmacy/.test(a4) && !/Sample NSW Community Pharmacy/.test(all),
    // The phone shows December's spot-check not done yet, so the A4 can only list an earlier month's results.
    spotMonth: /Dec 2026 · Script & OTP review/.test(reviews) && /0 of \d+ checked/.test(reviews) && !/\b\d{1,2} Dec 2026 · [^\n]*(scripts|recon|meetings)[^\n]*Satisfactory/i.test(a4) && /30 Nov 2026 · Random S8/.test(a4),
    // Rows for services the pharmacy doesn't offer (medicinal cannabis here) don't appear, as in the app.
    gated: /Enabled services: S8 · DAA · OTP · Vaccination/.test(locum) && !/cannabis/i.test(a4),
    closedCount: (() => { const n = Number((actionsOpen.match(/Closed \((\d+)\)/) || [])[1]); const a = Number((agenda.match(/(\d+) actions? closed in last 30 days/) || [])[1]); return n > 0 && n === a; })(),
    briefed: /3 of 4/.test(more) && /Briefed: 3 of 4/.test(a4),
  };
  check(Object.values(story).every(Boolean), `${tag} story: fridge seal 3 -> 7 -> 12 -> 14 Dec, S8 18 Dec, one pharmacy name, spot-check month, service-gated rows, closed counts and briefings agree ${JSON.stringify(story)}`);
  const nsw = await page.evaluate(() => [...document.querySelectorAll('#nsw .nsw-row')].map((r) => r.querySelector('.nsw-badge').textContent.trim() + ' | ' + r.querySelector('h3').textContent.trim()));
  check(nsw.some((r) => /^RECOMMENDED \| Monthly script/.test(r)), `${tag}: NSW rules section labels the monthly spot-check as recommended, not law ${JSON.stringify(nsw)}`);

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
          sans: document.fonts.check('16px "DM Sans"'), mono: document.fonts.check('16px "IBM Plex Mono"'),
        };
      });
      const problems = [];
      if (Math.max(m.sw, m.bw) > m.iw) problems.push(`horizontal overflow ${Math.max(m.sw, m.bw)} > ${m.iw}`);
      if (errors.length) problems.push(errors.splice(0).join(' | '));
      if (m.fontsStatus !== 'loaded' || !m.sans || !m.mono) problems.push(`fonts not loaded (status=${m.fontsStatus}, DM Sans=${m.sans}, Plex Mono=${m.mono})`);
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
