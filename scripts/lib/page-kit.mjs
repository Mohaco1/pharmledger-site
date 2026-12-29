// Shared by the page checks: a small static server (with GitHub Pages' 404.html behaviour), Playwright and a pass/fail count.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let pw; try { pw = createRequire(path.join(ROOT, 'package.json'))('playwright'); } catch { console.error('Playwright not found. Run `npm ci` first.'); process.exit(1); }
export const { chromium } = pw;
const T = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' };
export async function serve() {
  const srv = http.createServer((q, r) => { let f = path.join(ROOT, path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))); if (f.endsWith(path.sep)) f += 'index.html';
    const found = f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile(); if (!found) f = path.join(ROOT, '404.html');
    r.writeHead(found ? 200 : 404, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}
export function reporter() {
  let n = 0; let fails = 0;
  return { ok: (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`); },
    done: () => { console.log(fails ? `${fails} of ${n} FAILED` : `ALL PASS (${n})`); process.exit(fails ? 1 : 0); } };
}
