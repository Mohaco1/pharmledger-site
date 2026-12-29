#!/usr/bin/env node
// Checks for the self-check page (/self-check/), at 390 px and 1280 px.
//   npm run qa:self-check          (SHOTS=dir also saves screenshots of the report)
// The report leads with any legal duty answered No, then lists what else needs a look. It never shows a score, a count,
// a rating or a status colour for the overall result (23 Dec 2026, owner).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright not found. Run `npm ci` first.'); process.exit(1); }
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))); if (f.endsWith(path.sep)) f += 'index.html'; if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/self-check/`;

let fails = 0; let n = 0;
const ok = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`); };
const shot = async (p, name) => { if (!process.env.SHOTS) return; fs.mkdirSync(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); };

// Every check on the page and whether its No is a breach of an Act or Regulation (an Act or Regulation in the PharmLedger app's NSW rules list).
const LAW = ['s8-register', 's8-stocktake', 's8-storage', 's8-receipts', 'prem-dispensary', 'prem-refs', 'prem-equip', 'rec-2yr', 'rec-directions', 'otp-reg', 'priv-consult', 'priv-retention'];
const OTHER = ['cc-temp', 'cc-logger', 'cc-breach', 'rec-oversight', 'staff-reg', 'staff-renewal', 'staff-supervision', 'otp-dosing'];

const b = await chromium.launch();
for (const w of [390, 1280]) {
  const ctx = await b.newContext({ viewport: { width: w, height: w === 390 ? 844 : 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  // Answers Yes to everything except the ids given, by tapping the labels, then opens the report.
  const answer = async (diff = {}, { skipOtp = false } = {}) => {
    await p.goto(url, { waitUntil: 'load' });
    if (skipOtp) await p.locator('label[for="skip-otp"]').click();
    for (const id of [...LAW, ...OTHER]) { if (skipOtp && id.startsWith('otp-')) continue; await p.locator(`label[for="${id}-${diff[id] || 'yes'}"]`).click(); }
    await p.locator('#btn-generate').click();
    await p.locator('#report-section').waitFor({ state: 'visible' });
  };
  const report = () => p.evaluate(() => {
    const t = (s) => document.querySelector(s)?.innerText.trim() || '';
    const ids = (s) => [...document.querySelectorAll(s + ' .gap-card')].map((c) => c.dataset.qid);
    const lead = document.querySelector('.rep-lead'); const seen = [lead, ...lead.querySelectorAll('*')].map((e) => { const c = getComputedStyle(e); return [c.color, c.backgroundColor, c.borderLeftColor].join(); });
    const y = (s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.getBoundingClientRect().top + scrollY : -1; };
    return { title: t('#rep-lead-title'), summary: t('#rep-summary'), law: ids('#rep-law'), rest: ids('#rep-else'), elseHeading: document.querySelector('#rep-else-heading').hidden ? '' : t('#rep-else-heading'), sheet: t('#report-sheet'), css: seen.join('|'),
      yLaw: y('#rep-law .gap-card'), yElse: y('#rep-else .gap-card'), yActions: y('.rep-actions'), wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  const RATING = /\bscore\b|out of|mostly in place|a few gaps|needs work|readiness band|\d+\s*%|\d+ \/ \d+|\d+ of \d+/i;
  const words = (name, r) => {
    ok(`${w}: ${name}: no score, rating or count anywhere in the report`, !RATING.test(r.sheet), (r.sheet.match(RATING) || [])[0]);
    ok(`${w}: ${name}: no number in the overall result`, !/\d/.test(r.title + r.summary), r.title + ' ' + r.summary);
    ok(`${w}: ${name}: no sideways scroll`, r.wide <= 0, String(r.wide));
  };

  await answer({ 's8-stocktake': 'no', 'cc-temp': 'no', 'prem-refs': 'unsure', 'staff-reg': 'unsure' });
  let r = await report(); const plain = r.css; words('mixed answers', r);
  ok(`${w}: the legal duty answered No leads`, r.title === 'Start with what the law requires' && r.law.join() === 's8-stocktake', r.title + ' ' + r.law);
  ok(`${w}: the duty is in plain words`, r.sheet.includes('Count your Schedule 8 medicines at least every 3 months, and write the count in the drug register, dated and signed.'));
  ok(`${w}: everything else follows, unsure legal duties first`, r.rest.join() === 'prem-refs,cc-temp,staff-reg', r.rest.join());
  ok(`${w}: order on the page: legal duty, what else, buttons`, r.yLaw > 0 && r.yElse > r.yLaw && r.yActions > r.yElse, [r.yLaw, r.yElse, r.yActions].join());
  ok(`${w}: the second list has its heading`, /what else needs a look/i.test(r.elseHeading), r.elseHeading);
  await p.locator('#report-section').scrollIntoViewIfNeeded(); await shot(p, `report-legal-no-${w}`);

  // Changing an answer updates the report.
  await p.locator('label[for="s8-stocktake-yes"]').click(); r = await report(); words('legal duty put right', r);
  ok(`${w}: with no legal No, the report says so and lists the rest`, r.title === 'What needs a look' && !r.law.length && /didn’t answer No to any legal duty/.test(r.summary) && r.elseHeading === '', JSON.stringify([r.title, r.summary, r.elseHeading]));

  await answer({}, { skipOtp: true }); r = await report(); words('all Yes', r);
  ok(`${w}: all Yes says nothing to follow up`, r.title === 'Nothing to follow up from your answers' && !r.law.length && !r.rest.length, r.title);
  ok(`${w}: skipped opioid treatment is mentioned`, /opioid treatment questions were left out/.test(r.summary), r.summary);
  ok(`${w}: the overall result looks the same whatever the answers`, r.css === plain);
  await p.locator('#report-section').scrollIntoViewIfNeeded(); await shot(p, `report-all-yes-${w}`);

  await answer(Object.fromEntries([...LAW, ...OTHER].map((id) => [id, 'no']))); r = await report(); words('all No', r);
  ok(`${w}: every law-based check leads`, [...r.law].sort().join() === [...LAW].sort().join(), r.law.join());
  ok(`${w}: guideline-based checks never claim to be law`, [...r.rest].sort().join() === [...OTHER].sort().join() && !(await p.locator('#rep-else').innerText()).match(/required by law/i));
  const cites = await p.evaluate(() => [...document.querySelectorAll('#rep-law .gap-source')].filter((e) => !/Regulation \d{4}|\bAct \d{4}|National Law/.test(e.innerText)).length);
  ok(`${w}: each legal duty cites an Act or Regulation`, cites === 0, String(cites));

  await p.locator('#btn-reset').click(); ok(`${w}: Start over hides the report`, await p.locator('#report-section').isHidden());
  ok(`${w}: the page never promises a score`, !/\bscore/i.test(await p.evaluate(() => document.body.innerText)));
  await p.locator('#btn-generate').click(); ok(`${w}: unanswered questions still hold the report back`, await p.locator('#report-section').isHidden() && /Answer all 20 remaining/.test(await p.locator('#form-status').innerText()));
  ok(`${w}: no script errors`, !errs.length, errs.join(' | '));
  await ctx.close();
}
// 29 Dec 2026: the plain checklist in the page says the same as the questions: every check once, same title, same legal mark.
{ const p = await b.newPage(); await p.goto(url, { waitUntil: 'load' });
  const list = await p.evaluate(() => [...document.querySelectorAll('.cl-group li')].map((l) => [l.dataset.q, l.querySelector('.cl-t').textContent, !!l.querySelector('.cl-law')]));
  const src = await (await p.request.get(url)).text(); const i = src.indexOf('const QUESTIONS = ['); const Q = new Function('return ' + src.slice(src.indexOf('[', i), src.indexOf('\n  ];', i) + 4))();
  ok('the printable checklist matches the questions', JSON.stringify(list) === JSON.stringify(Q.map((q) => [q.id, q.shortTitle, !!q.duty])) && list.filter((l) => l[2]).map((l) => l[0]).join() === LAW.join(), JSON.stringify(list.slice(0, 3)));
  await p.close(); }

await b.close(); srv.close();
console.log(fails ? `${fails} of ${n} FAILED` : `ALL PASS (${n})`);
process.exit(fails ? 1 : 0);
