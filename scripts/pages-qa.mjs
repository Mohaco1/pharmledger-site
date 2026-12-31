#!/usr/bin/env node
// What a search engine or a share preview reads on every public page, plus the links between the pages, the not-found page
// and the printable checklist.      npm run qa:pages
import fs from 'node:fs'; import path from 'node:path';
import { chromium, serve, reporter, ROOT } from './lib/page-kit.mjs';
const { origin, close } = await serve(); const { ok, done } = reporter(); const SITE = 'https://pharmledger.com.au';
const PAGES = ['/', '/self-check/', '/s8-stocktake/', '/procedure-starter/', '/locum-handover/']; const FREE = PAGES.slice(1);
const locs = [...fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
ok('sitemap lists exactly the public pages', locs.sort().join() === PAGES.map((p) => SITE + p).sort().join(), locs.join());
const b = await chromium.launch(); const seen = { title: new Set(), desc: new Set(), og: new Set() };
for (const pg of PAGES) {
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); await p.goto(origin + pg);
  const h = await p.evaluate(() => { const q = (s, a = 'content') => document.querySelector(s)?.getAttribute(a) || ''; let ld = null; try { ld = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)['@graph']; } catch {}
    return { title: document.title, desc: q('meta[name=description]'), canon: q('link[rel=canonical]', 'href'), url: q('meta[property="og:url"]'), ogT: q('meta[property="og:title"]'), ogD: q('meta[property="og:description"]'), og: q('meta[property="og:image"]'), alt: q('meta[property="og:image:alt"]'), tw: q('meta[name="twitter:image"]'), robots: q('meta[name=robots]'),
      h1: document.querySelectorAll('h1').length, ld, links: [...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href')), foot: [...document.querySelectorAll('footer a[href^="/"]')].map((a) => a.getAttribute('href')) }; });
  const png = path.join(ROOT, new URL(h.og).pathname); const buf = fs.existsSync(png) ? fs.readFileSync(png) : Buffer.alloc(24);
  ok(`${pg} title ${h.title.length} and description ${h.desc.length} characters, both its own`, h.title.length >= 30 && h.title.length <= 65 && h.desc.length >= 110 && h.desc.length <= 160 && !seen.title.has(h.title) && !seen.desc.has(h.desc), h.title + ' | ' + h.desc);
  ok(`${pg} one h1, indexable, canonical and share address agree`, h.h1 === 1 && !/noindex/.test(h.robots) && h.canon === SITE + pg && h.url === SITE + pg);
  ok(`${pg} its own share picture, 1200 x 630, with title, words and alt text`, buf.readUInt32BE(16) === 1200 && buf.readUInt32BE(20) === 630 && h.tw === h.og && !seen.og.has(h.og) && !!h.ogT && !!h.ogD && h.alt.length > 20, h.og);
  ok(`${pg} structured data names the page's own address`, !!h.ld && JSON.stringify(h.ld).includes(SITE + pg) && (pg === '/' || h.ld.some((x) => x['@type'] === 'BreadcrumbList')));
  ok(`${pg} footer links to every free page, once each`, FREE.every((f) => h.foot.filter((x) => x === f).length === 1), h.foot.join());
  const dead = []; for (const l of new Set(h.links)) { const r = await p.request.get(origin + l); if (r.status() !== 200) dead.push(l); }
  ok(`${pg} every link inside the site works`, !dead.length, dead.join());
  seen.title.add(h.title); seen.desc.add(h.desc); seen.og.add(h.og); await p.close();
}
{ const p = await b.newPage({ viewport: { width: 390, height: 844 } }); const r = await p.goto(origin + '/no/such/page');
  ok('not-found page: 404, kept out of search, styled, links home and to the free pages', r.status() === 404 && await p.locator('meta[name=robots][content=noindex]').count() === 1 && await p.evaluate(() => document.fonts.ready.then(() => document.fonts.check('600 16px "DM Sans"'))) && await p.locator('.go a').count() === PAGES.length && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.close(); }
{ // The printed checklist: one A4 page, only the list, and the screen goes back to normal after.
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); await p.goto(origin + '/self-check/'); await p.evaluate(() => { window.print = () => {}; }); await p.click('#btn-print-list');
  await p.emulateMedia({ media: 'print' }); const only = await p.evaluate(() => { const v = (s) => !!document.querySelector(s)?.getClientRects().length; return v('#checklist') && !v('#questions-section') && !v('#report-section') && !v('footer') && !v('.hero'); });
  const pdf = (await p.pdf({ format: 'A4', preferCSSPageSize: true })).toString('latin1'); const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) || []).length;
  await p.evaluate(() => window.dispatchEvent(new Event('afterprint'))); const plain = await p.evaluate(() => !document.body.classList.contains('print-list'));
  ok('checklist prints alone on one A4 page, and the page goes back to normal after', pages === 1 && only && plain, JSON.stringify({ pages, only, plain })); await p.close(); }
{ const wide = []; for (const pg of [...FREE, '/no-such']) for (const w of [320, 344, 360, 414, 600, 640, 768, 920, 1024, 1440]) {
    const p = await b.newPage({ viewport: { width: w, height: 800 } }); await p.goto(origin + pg);
    const o = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (o > 0) wide.push(`${pg} ${w}: ${o}px`); await p.close(); }
  ok('no sideways scroll on the free pages from 320 px (400% zoom of 1280) to 1440 px', !wide.length, wide.join('; ')); }
await b.close(); close(); done();
