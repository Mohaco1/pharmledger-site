#!/usr/bin/env node
// QA for the landing candidates (12 Dec 2026), adapted from scrollshot.mjs.
//
//   node scripts/candidate-qa.mjs                         both candidates
//   node scripts/candidate-qa.mjs index.html              any page(s), path from the repo root
//   STORY_MD=/path/to/STORY.md node scripts/candidate-qa.mjs
//
// Per page: no horizontal overflow at 320/344/360/390/430/768/1280 (on load, menu open, every walkthrough screen, every
// answer open, form errors shown); no console errors or page errors; no third-party requests; every in-page link and
// CTA lands on its target (demo links focus the name field); every aria-controls / label[for] target exists; demo form
// inline errors, double submit ignored (mocked endpoint, nothing leaves the machine), unconfigured state honest before
// and after submit; keyboard focus visible on every Tab stop; reduced motion respected; basic accessibility (one h1,
// heading order, labels, alt text, names, unique ids, landmarks, image sizes); story dates agree with STORY.md;
// claims (no prices, trials, testimonials, user numbers, app links, QR, unverified section numbers); head tags; and the
// first phone screen (390x844, 344x882) shows audience, job, benefit and the private-demo step.
// Exits 1 on any failure.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { firstScreen } from './lib/first-screen.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { try { ({ chromium } = await import('playwright')); } catch { console.error('Playwright not found. Run `npm ci` first.'); process.exit(1); } }

const PAGES = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!PAGES.length) PAGES.push('candidates/a-weekly-question.html', 'candidates/b-fridge-seal.html');
const WIDTHS = [320, 344, 360, 390, 430, 768, 1280];
const STORY_MD = process.env.STORY_MD || '/mnt/project-files/pharmledger-pilot/STORY.md';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  // A folder address (/self-check/) serves its index.html, as GitHub Pages does.
  const file = path.join(ROOT, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const MOCK = 'https://demo-endpoint.invalid/requests';

const results = [];
const check = (ok, msg) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + msg); };
const tally = {};

async function open(browser, url, vp, opts = {}, sink) {
  const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, reducedMotion: opts.reducedMotion || 'no-preference' });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') sink.errors.push(`${vp.width}px console.error: ${m.text()}`); });
  page.on('pageerror', (e) => sink.errors.push(`${vp.width}px pageerror: ${e.message}`));
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !/^(data|blob):/.test(u) && u !== MOCK) sink.offsite.push(u); if (u.startsWith(BASE)) sink.local.add(u.replace(BASE, '/')); });
  page.on('response', (r) => { if (r.url().startsWith(BASE) && r.status() >= 400) sink.errors.push(`${vp.width}px HTTP ${r.status()} ${r.url().replace(BASE, '/')}`); });
  await page.goto(BASE + url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { context, page };
}
const overflow = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
// Smooth scrolling over a long page can take more than a second: wait until the scroll position stops moving (max 4s).
const settle = async (page) => { await page.waitForTimeout(150); let last = -1; for (let i = 0; i < 40; i++) { const y = await page.evaluate(() => scrollY); if (y === last) break; last = y; await page.waitForTimeout(100); } await page.waitForTimeout(500); };
const topOf = (page, sel) => page.evaluate((s) => Math.round(document.querySelector(s).getBoundingClientRect().top), sel);

async function runPage(browser, url) {
  const name = path.basename(url, '.html');
  const sink = { errors: [], offsite: [], local: new Set() };
  const isCandidate = url.startsWith('candidates/');

  // 1. Overflow sweep
  for (const w of WIDTHS) {
    const { context, page } = await open(browser, url, { width: w, height: 882 }, {}, sink);
    const bad = [];
    const at = async (label) => { const o = await overflow(page); if (o > 0) bad.push(`${label} +${o}px`); };
    await at('load');
    if (await page.locator('#nav-toggle').isVisible()) { await page.click('#nav-toggle'); await at('menu open'); await page.click('#nav-toggle'); }
    for (let i = 0; i < 3; i++) { if (await page.locator('#wt-next').isEnabled()) { await page.click('#wt-next'); await at('walkthrough ' + (i + 2)); } }
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await at('answers open');
    await page.evaluate(() => document.getElementById('demo-submit').click()); await at('form errors');
    await page.click('[data-open-legal="privacy"]'); await at('privacy open'); await page.keyboard.press('Escape');
    check(!bad.length, `${name} ${w}px: no horizontal overflow${bad.length ? ' :: ' + bad.join(', ') : ''}`);
    await context.close();
  }

  // 2. Phone first screen (scripted)
  for (const vp of [{ width: 390, height: 844 }, { width: 344, height: 882 }]) {
    const { context, page } = await open(browser, url, vp, {}, sink);
    await page.waitForTimeout(300);
    const fs1 = await page.evaluate(firstScreen);
    tally[name + ' ' + vp.width] = fs1;
    check(fs1.allFour, `${name} ${vp.width}x${vp.height} first screen: audience ${fs1.audience}, job ${fs1.job}, benefit ${fs1.benefit}, private-demo step ${fs1.nextStep} (${fs1.words} words, ${fs1.ctas} CTAs: ${fs1.ctaLabels.join(' | ')})`);
    await context.close();
  }

  // 3. Links, CTAs, form (390x844)
  {
    const vp = { width: 390, height: 844 };
    const { context, page } = await open(browser, url, vp, {}, sink);
    const links = await page.evaluate(() => {
      const ids = new Set([...document.querySelectorAll('[id]')].map((e) => e.id));
      const hash = [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href'));
      const other = [...document.querySelectorAll('a[href]:not([href^="#"]), link[href], img[src]')].map((e) => e.getAttribute('href') || e.getAttribute('src')).filter((h) => !/^https:\/\/pharmledger\.com\.au\//.test(h));
      const ctrl = [...document.querySelectorAll('[aria-controls]')].map((e) => e.getAttribute('aria-controls'));
      const fors = [...document.querySelectorAll('label[for]')].map((e) => e.getAttribute('for'));
      const described = [...document.querySelectorAll('[aria-describedby],[aria-labelledby]')].flatMap((e) => ((e.getAttribute('aria-describedby') || '') + ' ' + (e.getAttribute('aria-labelledby') || '')).split(/\s+/).filter(Boolean));
      const missing = [...hash.map((h) => h.slice(1)), ...ctrl, ...fors, ...described].filter((id) => id && !ids.has(id));
      return { hash: hash.length, other, missing, external: [...document.querySelectorAll('a[href^="http"]')].map((a) => a.href) };
    });
    const statuses = [];
    for (const h of links.other) { const r = await page.request.get(new URL(h, BASE + url).href); if (r.status() !== 200) statuses.push(h + ' ' + r.status()); }
    check(!links.missing.length && !statuses.length && !links.external.length, `${name}: ${links.hash} in-page links, aria-controls, label[for] and aria-describedby targets all exist; ${links.other.length} file references load 200; 0 off-site links${links.missing.length ? ' :: missing #' + links.missing.join(', #') : ''}${statuses.join(', ')}${links.external.join(', ')}`);

    // Every demo CTA lands on the form with the name field focused; every other in-page link lands on its section.
    const demoCount = await page.locator('a[data-demo-link]').count();
    const demoBad = [];
    for (let i = 0; i < demoCount; i++) {
      await page.evaluate(() => { scrollTo(0, 0); document.activeElement && document.activeElement.blur && document.activeElement.blur(); });
      const l = page.locator('a[data-demo-link]').nth(i);
      const label = (await l.textContent()).trim();
      await l.scrollIntoViewIfNeeded(); await l.click(); await settle(page);
      const r = await page.evaluate(() => ({ top: Math.round(document.getElementById('demo-form').getBoundingClientRect().top), focus: document.activeElement.id }));
      if (!(r.top > -5 && r.top < 130 && r.focus === 'demo-name')) demoBad.push(`${label} top ${r.top} focus ${r.focus}`);
    }
    const preset = await page.evaluate(() => document.getElementById('demo-topic').value);
    check(demoCount >= 3 && !demoBad.length, `${name}: all ${demoCount} demo CTAs land on the form and focus "Your name"${demoBad.length ? ' :: ' + demoBad.join('; ') : ''}`);
    const navBad = [];
    const hrefs = await page.evaluate(() => [...new Set([...document.querySelectorAll('main a[href^="#"]:not([data-demo-link]), #nav-drawer a')].map((a) => a.getAttribute('href')))]);
    for (const h of hrefs) {
      await page.evaluate(() => scrollTo(0, 0));
      const inDrawer = await page.evaluate((x) => !document.querySelector(`main a[href="${x}"]:not([data-demo-link])`), h);
      if (inDrawer) await page.click('#nav-toggle');
      await page.locator(inDrawer ? `#nav-drawer a[href="${h}"]` : `main a[href="${h}"]:not([data-demo-link])`).first().click();
      await settle(page);
      const t = await topOf(page, h);
      if (!(t > -5 && t < 130)) navBad.push(`${h} top ${t}`);
    }
    check(hrefs.length >= 4 && !navBad.length, `${name}: ${hrefs.length} other in-page links (hero, menu) land on their sections ${JSON.stringify(hrefs)}${navBad.length ? ' :: ' + navBad.join('; ') : ''}`);

    // Demo form: honest before anyone types, inline errors, errors clear, unconfigured submit says nothing was sent.
    await page.fill('#demo-topic', '');
    const note = await page.evaluate(() => { const n = document.getElementById('demo-config-note'); return n && !n.hidden && n.getBoundingClientRect().height > 0 ? n.textContent : ''; });
    await page.click('#demo-submit');
    const e1 = await page.evaluate(() => ({ n: !document.getElementById('demo-name-err').hidden, m: !document.getElementById('demo-email-err').hidden, inv: document.getElementById('demo-name').getAttribute('aria-invalid'), focus: document.activeElement.id, status: document.getElementById('demo-status').hidden }));
    await page.fill('#demo-name', 'Sam Example');
    await page.fill('#demo-email', 'sam@example');
    await page.locator('#demo-email').blur();
    const e2 = await page.evaluate(() => ({ n: !document.getElementById('demo-name-err').hidden, m: !document.getElementById('demo-email-err').hidden }));
    await page.fill('#demo-email', 'sam@example.com.au');
    const e3 = await page.evaluate(() => !document.getElementById('demo-email-err').hidden);
    check(e1.n && e1.m && e1.inv === 'true' && e1.focus === 'demo-name' && e1.status && !e2.n && e2.m && !e3,
      `${name} demo form: empty submit shows both inline errors and focuses the name; name error clears on typing; malformed email flagged on blur, cleared when fixed`);
    await page.fill('#demo-topic', 'Show me a quiet week');
    await page.click('#demo-submit'); await page.waitForTimeout(150);
    const un = await page.evaluate(() => ({ s: document.getElementById('demo-status').textContent, tone: document.getElementById('demo-status').dataset.tone, v: ['demo-name', 'demo-email', 'demo-topic'].map((i) => document.getElementById(i).value), cfg: [document.getElementById('demo-form').dataset.endpoint, document.getElementById('demo-form').dataset.mailto] }));
    check(/isn't connected to an inbox yet/.test(note) && /nothing was sent/.test(un.s) && un.tone === 'bad' && un.v.join('|') === 'Sam Example|sam@example.com.au|Show me a quiet week' && un.cfg.join('') === '',
      `${name} demo form unconfigured: no endpoint or inbox in the page, note shown before typing ("${note.trim().slice(0, 48)}…"), submit says "${un.s}", words kept`);

    // Double submit while sending: one request (mocked; nothing leaves this machine).
    let hits = 0, release; const gate = new Promise((r) => { release = r; });
    await page.route(MOCK, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type, accept' } });
      hits++; await gate; return route.fulfill({ status: 202, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    });
    await page.evaluate((m) => { document.getElementById('demo-form').dataset.endpoint = m; }, MOCK);
    await page.click('#demo-submit');
    await page.evaluate(() => { const f = document.getElementById('demo-form'); f.requestSubmit(); f.requestSubmit(); });
    await page.waitForTimeout(200);
    const mid = await page.evaluate(() => ({ dis: document.getElementById('demo-submit').disabled, label: document.getElementById('demo-submit').textContent }));
    release(); await page.waitForTimeout(300);
    const done = await page.evaluate(() => document.getElementById('demo-status').textContent);
    await page.evaluate(() => { document.getElementById('demo-form').dataset.endpoint = ''; });
    await page.unroute(MOCK);
    check(hits === 1 && mid.dis && /Sending/.test(mid.label) && /received/.test(done), `${name} demo form (mock): 3 submits while sending made ${hits} request, button "${mid.label}" disabled, success only after 202`);
    check(/^Multi-site demo/.test(preset), `${name}: the single- and multi-site CTAs pre-fill the optional topic (last clicked: "${preset.slice(0, 30)}…")`);
    await context.close();
  }

  // 4. Keyboard focus visible on every Tab stop (desktop), skip link first.
  {
    const { context, page } = await open(browser, url, { width: 1280, height: 800 }, {}, sink);
    const stops = []; const bad = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      await settle(page);
      const f = await page.evaluate(() => {
        const el = document.activeElement; if (!el || el === document.body) return null;
        const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
        const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1) || (cs.boxShadow && cs.boxShadow !== 'none');
        const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
        return { id: el.id || el.tagName + ':' + (el.textContent || '').trim().slice(0, 24), ring, inView, fv: el.matches(':focus-visible') };
      });
      if (!f) break;
      if (stops.length && f.id === stops[0]) break;
      stops.push(f.id);
      if (!(f.ring && f.inView && f.fv)) bad.push(f.id);
    }
    check(stops.length >= 15 && !bad.length && /Skip to content/.test(stops[0]), `${name}: focus ring visible and on screen at all ${stops.length} Tab stops (first: ${stops[0]})${bad.length ? ' :: no ring ' + bad.join(', ') : ''}`);
    await context.close();
  }

  // 5. Reduced motion
  {
    const n = await open(browser, url, { width: 390, height: 844 }, {}, sink);
    const smooth = await n.page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
    await n.context.close();
    const { context, page } = await open(browser, url, { width: 390, height: 844 }, { reducedMotion: 'reduce' }, sink);
    const rm = await page.evaluate(() => ({ sb: getComputedStyle(document.documentElement).scrollBehavior, btn: getComputedStyle(document.querySelector('.btn')).transitionDuration }));
    await page.click('.hero a[data-demo-link]'); await page.waitForTimeout(60);
    const jump = await page.evaluate(() => ({ top: Math.round(document.getElementById('demo-form').getBoundingClientRect().top), focus: document.activeElement.id }));
    await page.evaluate(() => scrollTo(0, document.getElementById('walkthrough').offsetTop));
    for (let i = 0; i < 3; i++) await page.click('#wt-next');
    const anims = await page.evaluate(() => document.getAnimations().filter((a) => { const t = a.effect && a.effect.getTiming ? a.effect.getTiming().duration : 0; return t > 10; }).length);
    check(smooth === 'smooth' && rm.sb === 'auto' && /^0s/.test(rm.btn) && jump.top > -5 && jump.top < 130 && jump.focus === 'demo-name' && anims === 0,
      `${name} reduced motion: smooth scroll off (${smooth} -> ${rm.sb}), transitions ${rm.btn}, demo CTA jumps at once (form top ${jump.top}px within 60ms, focus ${jump.focus}), ${anims} running animations`);
    await context.close();
  }

  // 6. Accessibility basics, head, claims and story (desktop, whole document)
  {
    const { context, page } = await open(browser, url, { width: 1280, height: 800 }, {}, sink);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(300);
    const a = await page.evaluate(() => {
      const shownToAT = (el) => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || e.hidden || e.getAttribute('aria-hidden') === 'true') return false; } return true; };
      const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => shownToAT(h) && !h.closest('#walkthrough .loop-card[hidden]'));
      const levels = hs.map((h) => Number(h.tagName[1]));
      const skips = levels.map((l, i) => (i && l > levels[i - 1] + 1 ? hs[i].textContent.trim().slice(0, 30) : null)).filter(Boolean);
      const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent || el.textContent || '').trim();
      const unlabelled = [...document.querySelectorAll('input, textarea, select')].filter((i) => !i.closest('[aria-hidden="true"]') && !(i.id && document.querySelector(`label[for="${i.id}"]`)) && !i.getAttribute('aria-label')).map((i) => i.id || i.name);
      const noAlt = [...document.querySelectorAll('img')].filter((i) => !(i.getAttribute('alt') || '').trim() && i.getAttribute('aria-hidden') !== 'true').map((i) => i.src);
      const noSize = [...document.querySelectorAll('img')].filter((i) => !i.getAttribute('width') || !i.getAttribute('height')).map((i) => i.src);
      const noName = [...document.querySelectorAll('a[href], button')].filter((b) => !name(b)).map((b) => b.outerHTML.slice(0, 60));
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
      const groups = [...document.querySelectorAll('[role="group"], [role="region"], nav, section')].filter((g) => !g.getAttribute('aria-label') && !g.getAttribute('aria-labelledby')).map((g) => g.id || g.tagName);
      return { lang: document.documentElement.lang, h1: document.querySelectorAll('h1').length, levels: levels.join(''), skips, unlabelled, noAlt, noSize, noName, dup,
        landmarks: ['header', 'main', 'footer'].every((t) => document.querySelectorAll(t).length === 1), groups };
    });
    check(a.lang === 'en-AU' && a.h1 === 1 && !a.skips.length && !a.unlabelled.length && !a.noAlt.length && !a.noSize.length && !a.noName.length && !a.dup.length && a.landmarks && !a.groups.length,
      `${name} accessibility: lang ${a.lang}, ${a.h1} h1, heading levels ${a.levels} with no skips${a.skips.length ? ' :: skip at ' + a.skips.join(', ') : ''}; labels, alt text, image sizes, accessible names, unique ids, landmarks, labelled groups ${JSON.stringify({ u: a.unlabelled, alt: a.noAlt, size: a.noSize, name: a.noName, dup: a.dup, groups: a.groups })}`);

    const head = await page.evaluate(() => {
      const q = (s, at = 'content') => document.querySelector(s)?.getAttribute(at) || '';
      let ld = null; try { ld = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent); } catch {}
      return { title: document.title, desc: q('meta[name="description"]'), canon: q('link[rel="canonical"]', 'href'), og: q('meta[property="og:image"]'), robots: q('meta[name="robots"]'),
        icons: [...document.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute('href')), ld: !!(ld && ld['@graph'] && ld['@graph'].some((g) => g['@type'] === 'Organization')) };
    });
    const robotsOk = isCandidate ? /noindex/.test(head.robots) : head.robots === '';
    check(head.title.length <= 70 && head.desc.length >= 70 && head.desc.length <= 170 && head.canon === 'https://pharmledger.com.au/' && /og-card\.png$/.test(head.og) && head.icons.includes('/favicon.ico') && head.ld && robotsOk,
      `${name} head: title ${head.title.length} chars, description ${head.desc.length}, canonical, share image, favicon, JSON-LD, robots "${head.robots || 'indexable'}"`);

    // Claims and private-demo funnel
    const c = await page.evaluate(() => {
      const t = document.querySelector('main').innerText + '\n' + document.querySelector('header').innerText + '\n' + document.querySelector('footer').innerText;
      const all = document.querySelector('main').textContent;
      return {
        topics: [...document.querySelectorAll('#questions details[data-topic]')].map((d) => d.dataset.topic).sort().join(','),
        founder: /Designed by a practising NSW community pharmacist/.test(all) && /Ali Mohanna/.test(all),
        banned: [/\$\s?\d/, /\bA\$/, /per month/i, /free trial/i, /\btrial\b/i, /no charge/i, /\btestimonial/i, /\b\d[\d,]*\+?\s(pharmacies|owners|proprietors|users|customers)\b/i, /trusted by/i,
          /Inspection-ready/i, /Designed with NSW/i, /\bs \d{2,3}\b/, /\bReg(ulation)? 20\d\d\b/, /Open app|Try (an )?example|Add to your home screen|Scan on phone|Download/i].filter((r) => r.test(all + t)).map(String),
        appLinks: document.querySelectorAll('a[href*="app.pharmledger"]').length,
        qr: !!document.querySelector('#qr-box, #install, [class*="qr"], script[src]'),
        quotes: [...document.querySelectorAll('blockquote')].map((b) => b.closest('figure')?.querySelector('figcaption')?.textContent || '').filter((cap) => !/Founder/.test(cap)).length,
        notList: /Not a dispensing system, drug register, accreditation tool or clinical record/.test(t),
      };
    });
    check(c.topics === 'accreditation,after-demo,dd-book,dispensing,offline,partners,setup,who-sees' && c.founder && c.notList, `${name} content: answers on dispensing software, DD book, accreditation, partners, who sees records, offline limits, setup, after a demo request; approved founder wording; scope line in footer`);
    check(!c.banned.length && !c.appLinks && !c.qr && !c.quotes, `${name} claims: no prices, trials, testimonials, user numbers, overclaims, unverified section numbers, app links, QR or downloads${c.banned.length ? ' :: ' + c.banned.join(' ') : ''}`);

    // Story: dates and words agree with STORY.md
    const story = await page.evaluate(() => document.querySelector('main').textContent.replace(/\s+/g, ' '));
    let md = ''; try { md = fs.readFileSync(STORY_MD, 'utf8'); } catch {}
    const FACTS = ['Vaccine fridge door seal worn at the lower corner.', 'Waiting on: Seal technician · visit booked 7 Dec', 'Replacement seal fitted 7 Dec; door closes firmly.', 'Nothing overdue. One check due on Fri 18 Dec.', 'Wattle Grove Pharmacy', 'Seal technician', 'Thu 3 Dec', 'due Sun 13 Dec', 'Sat 12 Dec', 'Mon 14 Dec', 'Fri 18 Dec', 'last 18 Sep', '12 Jun 2027', 'Mon 7 Dec'];
    // 29 Dec 2026: the quiet-week sentence is the app's own (version 1.0). STORY.md still has the older wording of the same fact.
    const mdMissing = md ? FACTS.filter((f) => !f.startsWith('Nothing overdue') && !md.includes(f)) : [];
    const pageMissing = FACTS.filter((f) => !['12 Jun 2027', 'last 18 Sep', 'due Sun 13 Dec'].includes(f) && !story.includes(f));
    const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; const MON = { Sep: [2026, 8], Nov: [2026, 10], Dec: [2026, 11], Jun: [2027, 5] };
    const dated = [...story.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2})\s+(Sep|Nov|Dec|Jun)\b/g)];
    const wrongDay = dated.filter((m) => WD[new Date(Date.UTC(MON[m[3]][0], MON[m[3]][1], +m[2])).getUTCDay()] !== m[1]).map((m) => m[0]);
    const each = (re) => [...story.matchAll(re)].map((m) => +m[1]);
    const rules = {
      spotted3: each(/\bspotted (\d+) Dec/gi).every((d) => d === 3) && /Thu 3 Dec/.test(story),
      due13: each(/\bDue (?:Sun )?(\d+) Dec(?! · (?:4|11) days left)/g).every((d) => d === 13) && each(/\bDue (?:Sun )?(\d+) Dec(?! · (?:4|11) days left)/g).length > 0,
      fitted7: each(/\b(?:fitted|new seal) (\d+) Dec/gi).every((d) => d === 7) && each(/\bfitted (\d+) Dec/gi).length > 0,
      booked7: each(/visit booked (\d+) Dec/g).every((d) => d === 7),
      closed12: each(/\bclosed (?:on )?(\d+) Dec/gi).every((d) => d === 12) && each(/\bclosed (?:on )?(\d+) Dec/gi).length > 0,
      quiet14: /Mon 14 Dec/.test(story) && /A quiet week/i.test(story) && /exception/i.test(story),
      s8: each(/S8 stocktake[^.]{0,30}?(?:Fri )?(\d+) Dec/g).every((d) => d === 18) && /last 18 Sep/.test(story),
      later: /12 Jun 2027/.test(story),
      onePharmacy: !/Wattle Grove South|Sample NSW/.test(story),
      a4: /spotted 3 Dec 2026/.test(story) && /new seal 7 Dec 2026/.test(story) && /closed 12 Dec 2026/.test(story),
    };
    check(!mdMissing.length && !pageMissing.length && !wrongDay.length && Object.values(rules).every(Boolean),
      `${name} story: agrees with ${md ? 'STORY.md' : 'embedded facts (STORY.md not readable here)'}: 3 Dec spotted, waiting, 7 Dec fitted, 12 Dec closed, 13 Dec due, 14 Dec quiet, S8 Fri 18 Dec (last 18 Sep); ${dated.length} weekday dates all correct ${JSON.stringify(rules)}${mdMissing.length ? ' :: STORY.md lacks ' + mdMissing.join(' | ') : ''}${pageMissing.length ? ' :: page lacks ' + pageMissing.join(' | ') : ''}${wrongDay.length ? ' :: wrong weekday ' + wrongDay.join(', ') : ''}`);
    await context.close();
  }

  check(!sink.offsite.length, `${name}: no third-party requests across every run (${sink.offsite.length ? sink.offsite.join(', ') : 'none'}; ${sink.local.size} local files)`);
  check(!sink.errors.length, `${name}: 0 console errors, page errors or failed local requests${sink.errors.length ? ' :: ' + [...new Set(sink.errors)].join(' | ') : ''}`);
}

const browser = await chromium.launch();
const perPage = {};
try {
  for (const p of PAGES) { const before = results.length; await runPage(browser, p); const r = results.slice(before); perPage[p] = `${r.filter(Boolean).length}/${r.length}`; }
} finally { await browser.close(); server.close(); }
const failed = results.filter((r) => !r).length;
console.log('per page: ' + Object.entries(perPage).map(([k, v]) => `${k} ${v}`).join(' · '));
console.log(failed ? `=== CANDIDATE QA: ${failed} FAIL of ${results.length}` : `=== CANDIDATE QA: ALL PASS (${results.length} checks)`);
process.exit(failed ? 1 : 0);
