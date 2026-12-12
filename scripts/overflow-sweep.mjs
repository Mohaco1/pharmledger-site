#!/usr/bin/env node
// Horizontal overflow sweep for index.html.
// Overflow sweep: widths x {normal, root text 150%, page zoom (WCAG reflow)}, before and after the main interactions.
//   npm run qa:overflow          (SCROLLBARS=1 npm run qa:overflow shows classic 15px scrollbars)
// Widths 320-1440, normal text and 150% root text, and browser zoom emulated as a narrower CSS viewport at a higher pixel
// ratio (125% of 412/430, 200% of 768/1280, 400% of 1280). Each case also opens the menu, steps the walkthrough, switches
// the phone tabs and A4 tabs and signs the A4 (where the page has them), opens the answers and shows the form errors. No overflow-x: hidden anywhere is relied on.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright not found. Run `npm ci` first.'); process.exit(1); }
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.woff2':'font/woff2', '.ico':'image/x-icon', '.txt':'text/plain', '.xml':'application/xml' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(new URL(q.url,'http://x').pathname)); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}/`;
const b = await chromium.launch(process.env.SCROLLBARS ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {});
const cases = [];
for (const w of [320, 344, 360, 375, 390, 412, 430, 768, 1280, 1440]) { cases.push({ w, mode: 'normal' }); cases.push({ w, mode: 'text150' }); }
// Browser zoom shrinks the layout viewport in CSS px and raises the pixel ratio (media queries respond), so emulate it that way.
for (const [w, z] of [[412, 1.25], [430, 1.25], [768, 2], [1280, 2], [1280, 4]]) cases.push({ w: Math.round(w / z), dpr: z, mode: `zoom${z * 100} of ${w}px` });
let bad = 0;
const measure = (p) => p.evaluate(() => { const iw = document.documentElement.clientWidth; const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth); return { iw, sw }; });
for (const c of cases) {
  const ctx = await b.newContext({ viewport: { width: c.w, height: c.dpr ? Math.round(882 / c.dpr) : 882 }, deviceScaleFactor: c.dpr || 1 }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(base, { waitUntil: 'load' });
  await p.evaluate((c) => { if (c.mode === 'text150') document.documentElement.style.fontSize = '150%'; }, c);
  await p.waitForTimeout(100);
  const fails = [];
  if (process.env.SCROLLBARS) { const sb = await p.evaluate(() => innerWidth - document.documentElement.clientWidth); if (sb <= 0) fails.push('scrollbar not shown'); c.mode += ` scrollbar ${await p.evaluate(() => innerWidth - document.documentElement.clientWidth)}px`; }
  const at = async (label) => { const m = await measure(p); if (m.sw > m.iw) fails.push(`${label} ${m.sw}>${m.iw}`); };
  await at('load');
  const rev = p.locator('#phone-reveal'); if (await rev.isVisible()) { await rev.click(); await at('phone shown'); }
  const tog = p.locator('#nav-toggle'); if (await tog.isVisible()) { await tog.click(); await at('menu open'); await tog.click(); }
  for (let i = 0; i < 3; i++) { await p.evaluate(() => document.getElementById('wt-next').click()); await p.waitForTimeout(60); await at('walkthrough ' + (i + 2)); }
  for (const t of await p.locator('.p-dock button').all()) { await t.evaluate(e => e.click()); await p.waitForTimeout(40); }
  await at('phone tabs');
  // 12 Dec 2026 (landing candidates): the A4 tabs and sign-off toggle were removed from the home page; when they're absent
  // the answers are opened instead. The guards keep the sweep running against either page.
  if (await p.evaluate(() => !!document.querySelector('#paper [data-a4="locum"]'))) {
    await p.evaluate(() => document.querySelector('#paper [data-a4="locum"]').click()); await at('A4 locum');
    await p.evaluate(() => document.querySelector('#paper [data-a4="evidence"]').click()); await p.evaluate(() => document.getElementById('a4-signoff-btn').click()); await at('A4 signed');
  }
  if (await p.evaluate(() => document.querySelectorAll('details').length)) { await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await at('answers open'); }
  await p.evaluate(() => document.getElementById('demo-submit').click()); await at('form errors');
  if (errs.length) fails.push('errors: ' + errs.join(' | '));
  if (fails.length) bad++;
  console.log(`${fails.length ? 'FAIL' : 'PASS'} ${c.w}px ${c.mode}${fails.length ? ' :: ' + fails.join('; ') : ''}`);
  await ctx.close();
}
await b.close(); srv.close(); console.log(bad ? `${bad} of ${cases.length} overflow` : `no horizontal overflow in ${cases.length} cases`); process.exit(bad ? 1 : 0);
