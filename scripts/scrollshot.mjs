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
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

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
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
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
  check(Math.abs(wtTop) < 90 && steps.every(Boolean) && counts[0] === '1 of 4 · Spot an issue' && /^4 of 4/.test(counts[3]) && /Nothing overdue\./.test(quiet) && /Closed 12 Dec/.test(quiet),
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

  const m = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  check(m <= 0 && errors.length === 0, `${tag} after all interactions: ${Math.max(0, m)}px horizontal overflow, ${errors.length} errors ${errors.splice(0).join(' | ')}`);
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
      if (Math.max(m.sw, m.bw) > m.iw + 1) problems.push(`horizontal overflow ${Math.max(m.sw, m.bw)} > ${m.iw}`);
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
console.log(failed ? `=== SCROLLSHOT: ${failed} FAIL of ${results.length}` : `=== SCROLLSHOT: ALL PASS (${results.length} checks, 10 checkpoints + interactive states)`);
process.exit(failed ? 1 : 0);
