#!/usr/bin/env node
// Scripted landing-page measurements and screenshots (12 Dec 2026). Not a human result.
//
//   node scripts/landing-metrics.mjs OUT_DIR prefix=path [prefix=path ...]
//   e.g. node scripts/landing-metrics.mjs /tmp/screens main=index.html a=candidates/a-weekly-question.html
//
// For each page at 390x844, 344x882 and 1280x800: first-screen and full-page PNGs (<prefix>-<w>x<h>-first.png / -full.png)
// and the first-screen measurement from lib/first-screen.mjs. Also total bytes the page loads (every local response body,
// after scrolling to the bottom so lazy images load) and the HTML size. Writes OUT_DIR/metrics.json and prints it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { firstScreen } from './lib/first-screen.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { chromium } = require('playwright');
const [OUT, ...pairs] = process.argv.slice(2);
if (!OUT || !pairs.length) { console.error('usage: landing-metrics.mjs OUT_DIR prefix=path ...'); process.exit(2); }
const TYPES = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(ROOT, url === '/' ? 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
fs.mkdirSync(OUT, { recursive: true });
const VPS = [{ width: 390, height: 844 }, { width: 344, height: 882 }, { width: 1280, height: 800 }];
const browser = await chromium.launch();
const out = {};
for (const pair of pairs) {
  const [prefix, file] = pair.split('=');
  out[prefix] = { file, htmlBytes: fs.statSync(path.join(ROOT, file)).size, viewports: {} };
  for (const vp of VPS) {
    const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const sizes = new Map();
    page.on('response', async (r) => { if (r.url().startsWith(BASE)) { try { sizes.set(r.url(), (await r.body()).length); } catch {} } });
    await page.goto(BASE + file, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1200); // let any entrance reveal finish
    const fsm = await page.evaluate(firstScreen);
    const tag = `${prefix}-${vp.width}x${vp.height}`;
    await page.screenshot({ path: path.join(OUT, `${tag}-first.png`) });
    // Walk down the page so lazy images and scroll reveals run, then back to the top for the full-page picture.
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < h; y += vp.height / 2) { await page.evaluate((t) => scrollTo({ top: t, behavior: 'instant' }), y); await page.waitForTimeout(120); }
    await page.waitForTimeout(800);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${tag}-full.png`), fullPage: true });
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    out[prefix].viewports[`${vp.width}x${vp.height}`] = { ...fsm, totalBytes: total, requests: sizes.size };
    await context.close();
  }
}
await browser.close(); server.close();
fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
