#!/usr/bin/env node
// Visual QA for index.html: 2 viewports x 5 scroll checkpoints (0/25/50/75/100%).
//
//   npm ci && npm run qa          (or: node scripts/scrollshot.mjs)
//
// At every checkpoint it asserts: no horizontal overflow, no console.error or
// pageerror, web fonts loaded (document.fonts.ready + DM Sans / IBM Plex Mono),
// and saves a screenshot to qa-shots/ (git-ignored). On desktop it also checks
// that the 2px brass scroll hairline grows from 0% to 100% and that the
// segmented-track header is intact and unclipped. The Install step path is
// checked to draw itself, and to render in full under reduced motion.
//
// The page is served from the repo root by a tiny built-in static server.
// If node_modules/qrcode-generator is present, the jsdelivr QR script is
// served from it so the run works offline and behind strict proxies.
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

let qrLocal = null;
try { qrLocal = fs.readFileSync(require.resolve('qrcode-generator/qrcode.js'), 'utf8'); } catch {}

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
  if (qrLocal) {
    await page.route(/cdn\.jsdelivr\.net\/npm\/qrcode-generator/, (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: qrLocal }));
  }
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

const stepPath = (page) => page.evaluate(() => {
  const p = document.getElementById('step-path-line');
  if (!p) return null;
  const r = p.getBoundingClientRect();
  return { offset: parseFloat(getComputedStyle(p).strokeDashoffset), len: r.height, stroke: getComputedStyle(p).stroke, width: getComputedStyle(p).strokeWidth };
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

// ---- run -----------------------------------------------------------------
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const vp of VIEWPORTS) {
    const { context, page, errors } = await openPage(browser, vp);
    const bars = {}; const paths = {};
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
      paths[pct] = await stepPath(page);
      const shot = path.join(OUT, `${vp.name}-${String(pct).padStart(3, '0')}.png`);
      await page.screenshot({ path: shot });
      check(problems.length === 0, `${tag}  overflow ${Math.max(m.sw, m.bw)}<=${m.iw}  fonts ok  0 errors  -> qa-shots/${path.basename(shot)}${problems.length ? '  :: ' + problems.join('; ') : ''}`);
    }
    if (vp.name === 'desktop') {
      const a = bars[0], b = bars[100];
      check(a && b && b.scale > a.scale + 0.5 && b.scale > 0.98 && Math.round(b.height) === 2,
        `desktop scroll hairline grows 2px brass: scaleX ${a && a.scale.toFixed(3)} @0% -> ${b && b.scale.toFixed(3)} @100% (height ${b && b.height}px)`);
    }
    const p0 = paths[0], p100 = paths[100];
    check(p0 && p100 && p0.offset > 0.95 && p100.offset < 0.01 && p100.len > 40 && p100.width === '1.5px',
      `${vp.name} step path draws itself: dashoffset ${p0 && p0.offset} @0% -> ${p100 && p100.offset} @100%, ${p100 && Math.round(p100.len)}px long, ${p100 && p100.width} ${p100 && p100.stroke}`);
    await context.close();
  }

  // Reduced motion: the full step path shows at once, with no drawing.
  const { context, page, errors } = await openPage(browser, VIEWPORTS[1], { reducedMotion: 'reduce' });
  const rm = await stepPath(page);
  check(rm && rm.offset === 0 && errors.length === 0, `reduced motion shows the full step path at 0% (dashoffset ${rm && rm.offset})`);
  await context.close();
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `=== SCROLLSHOT: ${failed} FAIL of ${results.length}` : `=== SCROLLSHOT: ALL PASS (${results.length} checks, 10 checkpoints)`);
process.exit(failed ? 1 : 0);
