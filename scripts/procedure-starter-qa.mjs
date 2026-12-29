#!/usr/bin/env node
// Checks for the procedure starter (/procedure-starter/): phone and desktop, every answer that changes the draft, copy,
// print, and that nothing leaves the page.
//   npm run qa:procedure-starter          (SHOTS=dir also saves screenshots and an A4 PDF)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright not found. Run `npm ci` first.'); process.exit(1); }
const T = { '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))); if (f.endsWith(path.sep)) f += 'index.html'; if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`; const url = origin + '/procedure-starter/';

let fails = 0; let n = 0;
const ok = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`); };
const SHOTS = process.env.SHOTS; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name, opts = {}) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png'), ...opts }); };
const FULL = { pharmacy: 'Wattle Grove Pharmacy', lead: 'Jordan Lee', deputy: 'Sam Patel', alarm: 'the owner’s mobile', place: 'consultation room', records: 'red folder beside the fridge' };

const b = await chromium.launch();
for (const w of [390, 1280]) {
  const ctx = await b.newContext({ viewport: { width: w, height: w === 390 ? 844 : 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage(); const errs = []; const reqs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('request', (r) => reqs.push(r.method() + ' ' + r.url()));
  const fill = async (o) => { for (const [k, v] of Object.entries(o)) await p.locator('#f-' + k).fill(v); };
  const pick = async (o) => { for (const [k, v] of Object.entries(o)) await p.locator(`label[for="${k}-${v}"]`).click(); };
  const text = () => p.locator('#sheet').innerText();
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const draft = () => p.locator('#btn-draft').click();

  await p.goto(url, { waitUntil: 'load' }); await shot(p, `1-top-${w}`);
  ok(`${w}: one h1 and no sideways scroll`, await p.locator('h1').count() === 1 && await wide() <= 0);
  const loaded = reqs.length;

  // Choices are needed; typed answers aren't.
  await draft();
  ok(`${w}: the three choices hold the draft back`, await p.locator('#report-section').isHidden() && await p.locator('.q-err:visible').count() === 3, await p.locator('#form-status').innerText());
  ok(`${w}: focus goes to the first question to answer`, await p.evaluate(() => document.activeElement.id) === 'fridge-yes');

  await pick({ fridge: 'yes', stock: 'both', backup: 'fridge' }); await fill({ ...FULL, backupAt: 'our Harbour View store, call the shop first' });
  ok(`${w}: errors clear as they are answered`, await p.locator('.q-err:visible').count() === 0 && await p.locator('#form-status').isHidden());
  await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); await p.waitForTimeout(150); await shot(p, `2-questions-${w}`, { fullPage: true });
  await draft(); let t = await text();
  ok(`${w}: every typed answer is in the draft`, [...Object.values(FULL), 'our Harbour View store, call the shop first'].every((v) => t.includes(v)));
  ok(`${w}: nothing left to fill in, so no "sort out first" box`, !/Sort out before/.test(t) && await p.locator('#sheet .blank').count() === 0);
  ok(`${w}: it says it is a draft the owner adopts, and that the sources are unchecked`, /Not in use until the pharmacy owner has reviewed and adopted it/.test(t) && /No pharmacist or lawyer has checked/.test(t));
  ok(`${w}: the report steps cover funded and private stock`, t.includes('1300 066 055') && /For private vaccines, and any other medicines/.test(t) && t.includes('1300 656 132'));
  ok(`${w}: focus moves to the draft`, await p.evaluate(() => document.activeElement.id) === 'doc-title');
  const steps = await p.evaluate(() => [...document.querySelectorAll('#sheet .doc-list li')].map((li) => li.querySelector('.ref')?.textContent || ''));
  ok(`${w}: every step has a source or says it is your practice`, steps.length > 20 && steps.every((s) => /^(\[[1-5](, [1-5])*\]|\(your practice\))$/.test(s)), steps.join('|'));
  ok(`${w}: no step is called law, and there is no score`, !/\blaw\b|legally|by law|\bscore\b|\d+\s?%/i.test(await p.evaluate(() => [...document.querySelectorAll('#sheet .doc-list')].map((e) => e.innerText).join(' '))));
  ok(`${w}: the words the app never uses are absent`, !/pharmacist in charge|responsible person|\bPIC\b/i.test(await p.evaluate(() => document.body.innerText)));
  ok(`${w}: no sideways scroll with the draft open`, await wide() <= 0);
  await p.locator('#report-section').scrollIntoViewIfNeeded(); await p.evaluate(() => document.getElementById('report-section').scrollIntoView()); await shot(p, `3-draft-top-${w}`);
  if (SHOTS) await p.locator('.stage').screenshot({ path: path.join(SHOTS, `4-draft-full-${w}.png`) });

  await p.locator('#btn-copy').click(); await p.waitForFunction(() => document.getElementById('copy-status').textContent);
  const copied = await p.evaluate(() => navigator.clipboard.readText());
  const sheetSteps = await p.evaluate(() => [...document.querySelectorAll('#sheet .doc-list li')].map((li) => li.textContent.trim()));
  ok(`${w}: the copied text holds every step word for word`, sheetSteps.every((s) => copied.includes(s)) && /^COLD CHAIN BREACH PROCEDURE/.test(copied) && !/[\u0000<>]/.test(copied));

  // Changing an answer changes the open draft.
  await pick({ stock: 'funded', backup: 'cooler' }); t = await text();
  ok(`${w}: funded only, with a cooler`, !/For private vaccines/.test(t) && /monitored vaccine cooler/.test(t) && /Vaccine cooler temperature chart/.test(t));
  await pick({ stock: 'private' }); t = await text();
  ok(`${w}: private only asks the manufacturer first and still reports`, /Ask the manufacturer of each vaccine/.test(t) && /Report the breach to the public health unit too/.test(t) && !t.includes('1300 656 132'));
  await pick({ fridge: 'no', backup: 'none' }); t = await text();
  ok(`${w}: no logger and no backup are flagged`, /isn’t purpose-built with a data logger/.test(t) && /No backup is arranged/.test(t) && await p.locator('#backup-sub').isHidden());
  ok(`${w}: with every line filled in, no blank is flagged`, !/Fill in the blank lines/.test(t));
  await p.locator('#f-pharmacy').fill(''); await p.locator('#f-pharmacy').blur();
  ok(`${w}: a missing pharmacy name alone is flagged`, /Fill in the blank lines/.test(await text()));

  // Blank and awkward answers.
  await p.locator('#btn-reset').click();
  ok(`${w}: Start over clears it`, await p.locator('#report-section').isHidden() && await p.locator('#f-pharmacy').inputValue() === '' && await p.locator('input:checked').count() === 0);
  await pick({ fridge: 'unsure', stock: 'both', backup: 'fridge' }); await draft(); t = await text();
  ok(`${w}: blanks become lines to fill in`, await p.locator('#sheet .blank').count() === 7 && /Fill in the blank lines/.test(t), String(await p.locator('#sheet .blank').count()));
  await fill({ pharmacy: '<img src=x onerror=alert(1)>', lead: 'W'.repeat(80), place: 'out the back & "left"' }); await p.locator('#f-place').blur(); t = await text();
  ok(`${w}: typed code stays text and long words wrap`, t.includes('<img src=x onerror=alert(1)>') && t.includes('out the back & "left"') && await p.locator('#sheet img').count() === 0 && await wide() <= 0);

  // Sizes: 13 px text and 44 px targets.
  const small = await p.evaluate(() => { const bad = []; const vis = (e) => e.getClientRects().length && !e.closest('.sr-only, .skip');
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const e = walk.currentNode.parentElement; if (walk.currentNode.textContent.trim() && vis(e) && !/SCRIPT|STYLE|NOSCRIPT/.test(e.tagName) && parseFloat(getComputedStyle(e).fontSize) < 13) bad.push('text ' + e.className); }
    document.querySelectorAll('button, .opt label, .field input, .header-back').forEach((e) => { if (vis(e) && e.getBoundingClientRect().height < 44) bad.push('target ' + (e.id || e.className) + ' ' + e.getBoundingClientRect().height); }); return bad; });
  ok(`${w}: text is 13 px or more and buttons are 44 px or more`, !small.length, small.join(', '));

  ok(`${w}: nothing is sent and nothing is stored`, reqs.slice(loaded).every((r) => /^GET .*\.woff2$/.test(r)) && reqs.every((r) => r.startsWith('GET ' + origin)) && await p.evaluate(() => !document.cookie && !localStorage.length && !sessionStorage.length), reqs.slice(loaded).join(' '));
  ok(`${w}: answers never reach the address bar`, p.url() === url, p.url());
  ok(`${w}: no script errors`, !errs.length, errs.join(' | '));

  if (w === 1280) {
    await p.locator('#btn-reset').click(); await fill({ ...FULL }); await pick({ fridge: 'yes', stock: 'both', backup: 'fridge' }); await fill({ backupAt: 'our Harbour View store, call the shop first' }); await draft();
    const pdf = await p.pdf({ format: 'A4', preferCSSPageSize: true, ...(SHOTS ? { path: path.join(SHOTS, 'procedure-A4.pdf') } : {}) });
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    ok(`print: two A4 pages at most`, pages > 0 && pages <= 2, String(pages));
    await p.emulateMedia({ media: 'print' });
    ok(`print: the procedure only`, await p.locator('header.site-header').isHidden() && await p.locator('#starter-form').isHidden() && await p.locator('.after').isHidden() && await p.locator('#sheet').isVisible());
  }
  await ctx.close();
}
// Sideways scroll across widths, with 150% root text, and browser zoom as a narrower page (as in overflow-sweep.mjs).
let bad = 0; const cases = [320, 344, 360, 412, 430, 640, 768, 1440].flatMap((w) => [[w, ''], [w, '150%']]).concat([[Math.round(412 / 1.25), ''], [768 / 2, ''], [1280 / 4, '']]);
for (const [w, z] of cases) { const p = await b.newPage({ viewport: { width: w, height: 800 } }); await p.goto(url); if (z) await p.evaluate((z) => { document.documentElement.style.fontSize = z; }, z);
  for (const id of ['fridge-no', 'stock-both', 'backup-none']) await p.locator(`label[for="${id}"]`).click(); await p.locator('#btn-draft').click();
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (over > 0) { bad++; console.log(`  ${w}px ${z}: ${over}px over`); } await p.close(); }
ok(`no sideways scroll in ${cases.length} width and zoom cases`, !bad, String(bad));
await b.close(); srv.close();
console.log(fails ? `${fails} of ${n} FAILED` : `ALL PASS (${n})`);
process.exit(fails ? 1 : 0);
