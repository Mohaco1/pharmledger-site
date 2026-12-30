#!/usr/bin/env node
// Checks for the self-check page (/self-check/): every answer to every question, the dates, the sheet, printing and sharing.
//   npm run qa:self-check          (SHOTS=dir also saves pictures)
// The page never shows a score, a count of right answers, a rating or a colour for the overall result (23 Dec 2026, owner),
// never words a recommendation as law, and neither stores nor sends an answer.
import fs from 'node:fs'; import path from 'node:path';
import { chromium, serve, reporter, ROOT } from './lib/page-kit.mjs';
const { origin, close } = await serve(); const { ok, done } = reporter(); const url = origin + '/self-check/';
const LAW = ['s8-stocktake', 's8-register', 's8-storage', 'rec-directions', 'prem-refs', 'prem-dispensary', 'prem-equip', 's8-receipts', 'rec-2yr', 'priv-consult', 'priv-retention', 'otp-reg'];
const VAC = ['cc-logger', 'cc-temp', 'cc-breach']; const OTP = ['otp-reg', 'otp-dosing'];
const html = fs.readFileSync(path.join(ROOT, 'self-check/index.html'), 'utf8');
const Q = new Function(html.slice(html.indexOf("  const H = 'https"), html.indexOf('const SHORT = 8;')) + '; return QUESTIONS;')();
const b = await chromium.launch(); const errs = []; const outside = [];
async function open({ now = '2026-12-29T10:00:00+11:00', w = 390, h = 844, css = '', phone = false, motion = 'reduce', share = false } = {}) {
  const c = await b.newContext({ viewport: { width: w, height: h }, timezoneId: 'Australia/Sydney', locale: 'en-AU', reducedMotion: motion, isMobile: phone, hasTouch: phone, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  if (share) await c.addInitScript(() => { window.__shared = []; Object.defineProperty(navigator, 'share', { value: async (d) => { window.__shared.push(d); }, configurable: true }); });
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('request', (r) => { if (!r.url().startsWith(origin) && !/^(blob|data):/.test(r.url())) outside.push(r.url()); });
  await p.clock.setFixedTime(new Date(now)); await p.goto(url); if (css) await p.addStyleTag({ content: css }); return p;
}
const pick = (p, v) => p.locator(`.opt input[value="${v}"]`).click();
const next = (p) => p.click('#next'); const text = (p, s) => p.locator(s).innerText();
const wide = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const title = (p) => text(p, '#q-title');
// Answers the first eight, then (all = true) the rest. val(id) gives the answer; every wide() is collected.
async function run(p, val, { all = false } = {}) {
  const over = []; const steps = []; const ids = [];
  for (let i = 0; i < 40; i++) {
    if (await p.locator('#result').isVisible()) { if (all && await p.locator('#more').isVisible() && !steps.includes('more')) { steps.push('more'); await p.click('#more-go'); continue; } break; }
    const t = await title(p); const q = Q.find((x) => t.startsWith(x.ask.split('{')[0].trim().slice(0, 40))); if (!q) { over.push('unknown question ' + t); break; }
    ids.push(q.id); let v = val(q); if (v === 'na' && !q.na) v = 'yes'; if (q.type === 'count') v = { yes: '2026-12-01', no: 'old', look: 'look' }[v] || v;
    steps.push(await p.locator('#q-where .n').textContent()); await pick(p, v);
    const n = await p.evaluate(() => ({ note: document.querySelector('#note').innerText, kind: document.querySelector('#note .kind')?.innerText, law: !!document.querySelector('#note .kind[data-law]'), href: document.querySelector('#note .src a')?.href }));
    if (v !== 'na' && (!n.note || !n.href || (n.kind === 'Required by law') !== LAW.includes(q.id) || n.law !== LAW.includes(q.id))) over.push(`${q.id} ${v}: ${JSON.stringify(n)}`);
    if (/undefined|NaN|\{a\}|\{b\}|null/.test(n.note)) over.push(`${q.id} ${v}: ${n.note}`);
    if (await wide(p) > 0) over.push(`${q.id} ${v}: too wide`); await next(p);
  }
  return { over, steps, ids };
}
const sheet = (p) => p.evaluate(() => ({ title: document.querySelector('#r-title').innerText, lead: document.querySelector('#r-lead').innerText, all: document.querySelector('.sheet').innerText, off: document.querySelector('#sheet-off').hidden ? '' : document.querySelector('#sheet-off').innerText,
  g: Object.fromEntries([...document.querySelectorAll('.grp')].map((g) => [g.querySelector('h3').innerText, [...g.querySelectorAll('.line')].map((l) => ({ t: l.querySelector('b').innerText, m: l.querySelector('.m').innerText.trim(), kind: l.querySelector('.kind')?.innerText, law: !!l.querySelector('.kind[data-law]'), src: !!l.querySelector('a[href^="https://"]') }))])) }));
const RATING = /\bscore|\brating|\bgrade|out of \d|\d+\s*%|\d+ of \d+|\bpass(ed)?\b|\bfail(ed)?\b|\bcompliant\b/i;
const jobs = [];

// The words in the page itself
ok('20 questions, and the 12 legal duties are the ones checked against the law', Q.length === 20 && Q.filter((q) => q.duty).map((q) => q.id).sort().join() === [...LAW].sort().join());
ok('every legal duty cites an Act or Regulation; nothing else claims to be law', Q.every((q) => q.duty ? /Regulation \d{4}|\bAct \d{4}|National Law/.test(q.src[2]) && !q.kind : q.kind && !/law/i.test(q.kind)));
ok('every question names an official page', Q.every((q) => /^https:\/\/(www\.)?(health\.nsw|hpca\.nsw|pharmacyboard|oaic)\.gov\.au\//.test(q.src[1])));
ok('one question to a question, 140 characters at most', Q.every((q) => q.ask.length <= 140 && (q.ask.match(/\?/g) || []).length === 1), Q.filter((q) => q.ask.length > 140).map((q) => q.id).join());
ok('no storage, no sending, no email box in the page', !/localStorage|sessionStorage|indexedDB|document\.cookie|fetch\(|XMLHttpRequest|sendBeacon|type="email"/.test(html));

// With only a month tapped, the page may say only what holds for every day the count could have been (29 Dec 2026: "November"
// used to be read as 1 November, so a count on the 20th was told it came before the rule). Each month on the list is
// compared with every one of its days, then the sheet, the calendar file and the copied text are read for the month alone.
for (const now of ['2026-11-04', '2026-11-05', '2026-11-30', '2026-12-29', '2026-12-31', '2027-01-15', '2027-02-01', '2027-02-28', '2027-03-01']) jobs.push(async () => {
  const p = await open({ now: now + 'T09:00:00+11:00' }); const bad = []; let days = 0; const months = await p.$$eval('.opt input', (l) => l.map((i) => i.value).filter((v) => /^\d/.test(v)));
  const note = () => p.evaluate(() => ({ head: document.querySelector('#note-h').innerText, all: document.querySelector('#note').innerText })); const RULE = /before the rule began/;
  for (const m of months) { await pick(p, m); const alone = await note(); const each = [];
    for (const d of await p.$$eval('#f-day option', (o) => o.map((x) => x.textContent).filter((x) => /^\d/.test(x)))) { await p.selectOption('#f-day', d); each.push([d, await note()]); days++; }
    const said = each.filter(([d, n]) => RULE.test(n.all) !== (m.slice(0, 8) + d.padStart(2, '0') < '2026-11-05')); if (said.length) bad.push(`${m}: the rule is wrong on day ${said.map((x) => x[0])}`);
    if (RULE.test(alone.all) && !each.every(([, n]) => RULE.test(n.all))) bad.push(`${m}: the month alone says "before the rule", but not every day was`);
    const again = /^Count again in (\w+) (\d{4})/.exec(alone.head); const kind = (n) => /^Count again by/.test(n.head) ? 'yes' : 'no'; const monthOf = (n) => (/ (\w{3}) (\d{4})\.$/.exec(n.head) || []).slice(1).join(' ');
    if (again) { if (!each.every(([, n]) => kind(n) === 'yes' && monthOf(n) === again[1].slice(0, 3) + ' ' + again[2])) bad.push(`${m}: "${alone.head}" isn’t true for every day`); }
    else if (/has ended/.test(alone.head)) { if (!each.every(([, n]) => /ended on/.test(n.head))) bad.push(`${m}: "${alone.head}" isn’t true for every day`); }
    else if (!/^Your 3 months ends in \w+ \d{4}, or already has\.$/.test(alone.head)) bad.push(`${m}: ${alone.head}`);
    else if (each.every(([, n]) => kind(n) === 'yes') || each.every(([, n]) => /ended on/.test(n.head))) bad.push(`${m}: "${alone.head}" hides a sure answer`); }
  ok(`${now}: a month alone says nothing that isn’t true for each of its days (${months.map((m) => m.slice(5, 7)).join(', ')}; ${days} days)`, !bad.length && days > 90, bad.join('; ')); await p.context().close();
});
jobs.push(async () => { const p = await open(); await pick(p, '2026-11-01'); const n = await text(p, '#note'); await next(p); const bad = [];
  ok('29 Dec, November alone: next in February 2027, asks for the day, no word on the rule’s start', /^Count again in February 2027\./.test(n) && /Add the day for the exact date/.test(n) && !/before the rule|cautious/.test(n), n);
  for (let i = 0; i < 9 && !await p.locator('#result').isVisible(); i++) { await p.locator('.opt input').first().click(); await next(p); }
  const s = await sheet(p); const row = s.g['Dates ahead'].find((l) => /S8/.test(l.t)); if (row.m !== 'Feb 2027' || !/last done November 2026/.test(s.all) || /1 Nov|1 Feb/.test(s.all)) bad.push('sheet: ' + row.m);
  await p.click('#share'); const copied = await p.evaluate(() => navigator.clipboard.readText()); if (!/Feb 2027: S8 count due/.test(copied) || /1 Nov|1 Feb|before the rule/.test(copied)) bad.push('copied text');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#cal')]); const ics = fs.readFileSync(await dl.path(), 'utf8'); const ev = ics.split('BEGIN:VEVENT').find((e) => /S8/.test(e)); if (!/SUMMARY:S8 count due this month/.test(ev) || !/DTSTART;VALUE=DATE:20270201/.test(ev)) bad.push('calendar: ' + ev);
  if (/1 February/.test(await text(p, '#n-title'))) bad.push('the step into the app names a day');
  ok('November alone: the sheet, the copied text and the calendar name the month, never a day it can’t know', !bad.length, bad.join('; ')); await p.context().close(); });

// S8 dates: today, the month and day tapped, then what the answer must say, where the line lands and what it says
const D = [
  ['2026-12-29', '2026-12-01', 10, 'Count again by Wed 10 Mar 2027.', 'yes'], ['2026-12-29', '2026-12-01', 0, 'Count again in March 2027.', 'yes'], ['2026-12-29', '2026-11-01', 30, 'Count again by Sun 28 Feb 2027.', 'yes'],
  ['2026-12-29', '2026-09-01', 28, 'Your 3 months ended on Mon 28 Dec 2026.', 'no'], ['2026-12-29', '2026-09-01', 29, 'Your 3 months ends today.', 'no'], ['2026-12-29', '2026-09-01', 30, 'Count again by Wed 30 Dec 2026.', 'yes'], ['2026-12-29', '2026-09-01', 0, 'Your 3 months ends in December 2026, or already has.', 'look'],
  ['2026-12-29', 'old', 0, 'Count as soon as you can.', 'no'], ['2027-02-15', 'old', 0, 'Count as soon as you can.', 'no'], ['2027-03-15', 'old', 0, 'Count as soon as you can.', 'no'], ['2026-12-29', '2026-11-01', 4, 'Count again by Thu 4 Feb 2027.', 'yes'], ['2026-12-29', '2026-11-01', 5, 'Count again by Fri 5 Feb 2027.', 'yes'], ['2026-12-29', 'look', 0, 'Then that’s the first thing to find.', 'look'],
  ['2027-01-01', '2027-01-01', 1, 'Count again by Thu 1 Apr 2027.', 'yes'], ['2027-05-31', '2027-02-01', 28, 'Your 3 months ended on Fri 28 May 2027.', 'no'], ['2027-05-31', '2027-02-01', 0, 'Your 3 months has ended.', 'no'], ['2027-07-31', '2027-04-01', 0, 'Your 3 months has ended.', 'no'], ['2027-07-30', '2027-04-01', 0, 'Your 3 months ends in July 2027, or already has.', 'look'], ['2028-02-29', '2028-02-01', 29, 'Count again by Mon 29 May 2028.', 'yes'], ['2027-03-31', '2026-12-01', 31, 'Your 3 months ends today.', 'no']
];
const GROUP = { yes: 'Ready to show', no: 'Put right', look: 'Go and look' };
for (const [now, m, day, head, a] of D) jobs.push(async () => {
  const p = await open({ now: now + 'T09:00:00+10:00' }); await pick(p, m); if (day) await p.selectOption('#f-day', String(day)); const got = await text(p, '#note-h'); const note = await text(p, '#note');
  const early = m === 'old' ? now < '2027-03-01' : /^\d/.test(m) && (day ? m.slice(0, 8) + String(day).padStart(2, '0') < '2026-11-05' : m < '2026-11-01');
  for (let i = 0; i < 7; i++) { await next(p); await pick(p, 'yes'); } await next(p); const s = await sheet(p);
  ok(`S8 on ${now}, count ${m} day ${day || '-'}: ${head}`, got === head && !!s.g[GROUP[a]]?.some((l) => /S8/.test(l.t)) && (!early || /cautious reading/.test(note)) && (early || !/cautious reading/.test(note)), got + ' | ' + JSON.stringify(s.g[GROUP[a]]) + note);
  ok(`   and a next S8 date only when there is one`, (a === 'yes') === !!s.g['Dates ahead'].find((l) => /S8 count/.test(l.t)));
  await p.context().close();
});
jobs.push(async () => { const p = await open({ now: '2027-01-01T00:30:00+11:00' }); const o = await p.locator('.opt').allInnerTexts(); ok('just after midnight on 1 January the months are Sydney’s, with a year once it matters', o.join() === 'January,December 2026,November 2026,October 2026,Before October,I’d have to look' || o.join() === 'January,December,November 2026,October 2026,Before October,I’d have to look', o.join()); await pick(p, '2027-01-01'); ok('a day that hasn’t happened can’t be picked', await p.locator('#f-day option').count() === 2); await p.context().close(); });

// Every answer to every question, on a small phone and a wide screen
for (const w of [344, 390, 1280]) for (const v of ['yes', 'no', 'look', 'na']) jobs.push(async () => {
  const p = await open({ w, h: w === 1280 ? 860 : 700 }); const r = await run(p, () => v, { all: true }); const s = await sheet(p); const name = `${w} all ${v}`;
  ok(`${name}: each answer gives a note, its kind of rule and its source`, !r.over.length, r.over.join(' ; '));
  const want = Q.filter((q) => v !== 'na' || !q.svc).length; const g = s.g[GROUP[v === 'na' ? 'yes' : v]] || [];
  ok(`${name}: ${want} lines land in the right place, each with its source`, g.length === want && g.every((l) => l.src && l.law === (l.kind === 'Required by law')), String(g.length));
  ok(`${name}: law comes first, and only law says law`, v === 'yes' || v === 'na' || g.map((l) => l.law).join() === g.map((l) => l.law).sort((a, c) => c - a).join() && g.filter((l) => l.law).length === 12);
  ok(`${name}: no score, count, rating or verdict`, !RATING.test(s.title + s.lead + s.all.replace(/15%[^.]*/g, '')) && !/\d/.test(s.title + s.lead), s.title + (s.all.match(RATING) || ''));
  ok(`${name}: the first eight always count to 8, and the rest only count down`, r.steps.slice(0, 8).join() === '1 of 8,2 of 8,3 of 8,4 of 8,5 of 8,6 of 8,7 of 8,8 of 8' && r.steps.slice(9).every((x, i, a) => !i || parseInt(x) < parseInt(a[i - 1])), r.steps.join());
  if (v === 'na') ok(`${name}: vaccines and opioid treatment asked once, then left out and said so`, r.ids.filter((x) => VAC.includes(x)).length === 1 && r.ids.filter((x) => OTP.includes(x)).length === 1 && /vaccines and opioid treatment/.test(s.off), r.ids.join() + s.off);
  const say = { yes: 'You could show all of this today.', na: 'You could show all of this today.', no: 'Start with what the law requires.', look: 'Here’s what to go and look at.' }[v]; ok(`${name}: ${say}`, s.title === say, s.title);
  ok(`${name}: no sideways scroll on the sheet`, await wide(p) <= 0); await p.context().close();
});
jobs.push(async () => { const p = await open(); await run(p, (q) => q.id === 'cc-logger' ? 'no' : 'yes'); const s = await sheet(p); ok('a No to something that isn’t law is never led by the law', s.title === 'Put these right first.' && !s.g['Put right'].some((l) => l.law), s.title); await p.context().close(); });

// Dates in the calendar, the text to share, the answers for the app
jobs.push(async () => {
  const p = await open(); await pick(p, '2026-12-01'); await p.selectOption('#f-day', '10'); await next(p); for (let i = 0; i < 6; i++) { await pick(p, i === 3 ? 'no' : i === 4 ? 'look' : 'yes'); await next(p); }
  await pick(p, 'yes'); await p.selectOption('#f-month', '2026-10-01'); ok('self-audit: 12 months on', (await text(p, '#note-h')) === 'Next one by October 2027.'); await next(p);
  const s = await sheet(p); ok('dates ahead, in order', s.g['Dates ahead'].map((l) => l.m).join() === '10 Mar 2027,30 Jun 2027,Oct 2027', JSON.stringify(s.g['Dates ahead']));
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#cal')]); const ics = fs.readFileSync(await dl.path(), 'utf8');
  ok('calendar file: three all-day dates with reminders', (ics.match(/BEGIN:VEVENT/g) || []).length === 3 && ics.includes('DTSTART;VALUE=DATE:20270310\r\nDTEND;VALUE=DATE:20270311') && ics.includes('SUMMARY:S8 count due by today') && ics.includes('DTSTART;VALUE=DATE:20270630') && ics.includes('SUMMARY:Vaccine storage self-audit due this month') && ics.split('\r\n').every((l) => l.length <= 75 || /^(DESCRIPTION|SUMMARY)/.test(l)), ics);
  await p.click('#share'); const t = await p.evaluate(() => navigator.clipboard.readText());
  ok('copied text: the jobs, the dates, whose answers they are and the link', /Put right\n- Get the Therapeutic Guidelines/.test(t) && t.includes('10 Mar 2027: S8 count due (required by law)') && t.includes('From my own answers, not an inspection.') && t.trim().endsWith('https://pharmledger.com.au/self-check/'), t);
  await p.click('#share-q'); const t2 = await p.evaluate(() => navigator.clipboard.readText()); ok('sharing the questions gives away no answer', !/Mar 2027|Put right|Ready/.test(t2) && t2.includes('/self-check/'), t2);
  ok('the step into the app shows their own date and jobs', (await text(p, '#n-title')).includes('10 March') && /Therapeutic Guidelines[\s\S]*10 Mar 2027/.test(await text(p, '#mini-lines')), await text(p, '#after'));
  const got = async (q) => { const h = await q.locator('#carry-go').getAttribute('href'); return { h, o: h === '#' ? null : JSON.parse(Buffer.from(h.split('#self-check=')[1], 'base64url').toString()) }; };
  const { h: href, o } = await got(p);
  ok('the answers sit after the # (never sent to a server): S8 day, audit month, jobs', href.startsWith('https://app.pharmledger.com.au/#self-check=') && o.v === 1 && o.s8 === '2026-12-10' && o.audit === '2026-10' && o.no.join() === 'prem-refs' && o.look.join() === 'prem-dispensary' && new URL(href).search === '', JSON.stringify(o));
  ok('the button says where the answers go, that nothing is added without a tap, and what an iPhone can’t do', await p.locator('#carry-go').isVisible() && /not to us, and nothing is added until you tap/.test(await text(p, '#carry-say')) && /On an iPhone they can’t follow you to the Home Screen app/.test(await text(p, '#carry-say')) && await p.locator('#how').isVisible());
  { const q = await open({ w: 344 }); await run(q, (x) => x.id === 'prem-equip' ? 'no' : 'yes'); const a = await got(q); ok('a month with no day goes across as the month, so the app asks for the day', a.o.s8 === '2026-12' && a.o.no.join() === 'prem-equip', JSON.stringify(a.o)); ok('344: the button fits', await wide(q) <= 0 && (await q.locator('#carry-go').boundingBox()).height >= 44); await q.context().close(); }
  { const q = await open(); await run(q, (x) => x.type === 'count' ? 'look' : 'yes'); ok('with nothing the app could add, the page doesn’t offer it', await q.locator('#carry').isHidden() && await q.locator('#carry-say').isHidden() && (await got(q)).h === '#' && await q.locator('#how').isVisible()); await q.context().close(); }
  { const q = await open(); await run(q, (x) => x.type === 'count' ? 'no' : 'yes'); ok('a count from before the listed months brings no made-up date', (await got(q)).h === '#'); await q.context().close(); }
  await p.context().close();
});
jobs.push(async () => { const p = await open({ phone: true, share: true, h: 760 }); await run(p, () => 'yes'); await p.click('#share'); const s = await p.evaluate(() => window.__shared); ok('on a phone the sheet goes to the phone’s own share list', s.length === 1 && /inspection sheet/.test(s[0].text) && (await text(p, '#share')) === 'Send it to a partner'); await p.context().close(); });

// Moving about: Back, starting again, reloading, and the keyboard alone
jobs.push(async () => {
  const p = await open(); await pick(p, '2026-11-01'); await next(p); await pick(p, 'no'); await next(p); await p.goBack(); ok('the phone’s Back goes back one question, answer kept', /last S8 delivery/.test(await title(p)) && await p.locator('.opt input[value=no]').isChecked());
  await p.click('#back'); ok('so does Back on the page', /S8 count/.test(await title(p)) && await p.locator('#back').isHidden()); await next(p); await p.reload(); ok('a reload starts clean: nothing was saved', /S8 count/.test(await title(p)) && await p.locator('.opt input:checked').count() === 0);
  await run(p, () => 'no'); await p.click('#again'); ok('Start again clears everything', /S8 count/.test(await title(p)) && await p.locator('.opt input:checked').count() === 0 && await p.locator('#side-lines .line:not(.line-empty):not(.line-blank)').count() === 0 && await p.evaluate(() => !document.body.classList.contains('has-report'))); await p.context().close();
});
jobs.push(async () => {
  const p = await open({ w: 1280, h: 860 }); const f = () => p.evaluate(() => document.activeElement.id || document.activeElement.className); const go = async (id) => { for (let i = 0; i < 14; i++) { if (await f() === id) return true; await p.keyboard.press('Tab'); } return false; };
  let good = await go('a0'); await p.keyboard.press('Space'); const ring = await p.evaluate(() => getComputedStyle(document.activeElement.nextElementSibling).outlineStyle); good &&= await go('next'); await p.keyboard.press('Enter'); good &&= await f() === 'q-title';
  for (let i = 0; i < 7; i++) { good &&= await go('a0'); await p.keyboard.press('Space'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); good &&= i === 6 ? await f() === 'r-title' : await f() === 'q-title'; }
  ok('keyboard alone gets from the first question to the sheet, with focus on each new heading', good && ring === 'solid' && await p.locator('#result').isVisible(), await f() + ring); await p.context().close();
});

// Large text, reduced motion, and the first screen
for (const [w, pc] of [[320, 100], [344, 130], [390, 200], [1280, 200]]) jobs.push(async () => { const p = await open({ w, h: 760, css: `html{font-size:${pc}%}` }); const r = await run(p, (q) => q.id === 'prem-refs' ? 'no' : 'look', { all: true }); ok(`${w} px with text at ${pc}%: nothing runs off the side`, !r.over.length && await wide(p) <= 0, r.over.join(';')); await p.context().close(); });
jobs.push(async () => { const anim = async (motion) => { const p = await open({ motion }); await pick(p, '2026-12-01'); await p.selectOption('#f-day', '10'); const n = await p.evaluate(() => document.getAnimations().filter((a) => a.constructor.name === 'CSSAnimation').length); await p.context().close(); return n; }; const [a, c] = [await anim('no-preference'), await anim('reduce')]; ok('the 3 months draws itself, and not with reduced motion', a > 0 && c === 0, `${a} ${c}`); });
jobs.push(async () => { for (const [w, h] of [[344, 640], [390, 664], [1280, 720]]) { const p = await open({ w, h }); const y = await p.evaluate(() => [...document.querySelectorAll('.opt')].pop().getBoundingClientRect().bottom); ok(`${w} x ${h}: the question and every answer fit the first screen`, y <= h, String(y)); await p.context().close(); } });

// On paper
jobs.push(async () => {
  const pages = async (p) => ((await p.pdf({ format: 'A4', preferCSSPageSize: true })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  const p = await open({ w: 1280 }); await p.emulateMedia({ media: 'print' }); const v = (s) => p.locator(s).isVisible(); ok('printing before finishing gives the checklist, on one page', await v('#checklist') && !(await v('#ask')) && await pages(p) === 1); await p.emulateMedia({ media: 'screen' });
  await run(p, (q) => ['prem-refs', 's8-register', 'cc-logger'].includes(q.id) ? 'no' : q.id === 'prem-equip' ? 'look' : 'yes'); await p.emulateMedia({ media: 'print' });
  ok('the sheet prints alone on one A4 page, with room to write where things are kept', await v('.sheet') && await v('.sheet .fill >> nth=0') && !(await v('#checklist')) && !(await v('#after')) && !(await v('#more')) && !(await v('footer')) && await pages(p) === 1, String(await pages(p)));
  if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'sheet.pdf'), await p.pdf({ format: 'A4', preferCSSPageSize: true })); await p.context().close();
});
// 29 Dec 2026: the paper checklist says the same as the questions: every check once, same title, same legal mark.
jobs.push(async () => { const p = await open(); const l = await p.evaluate(() => [...document.querySelectorAll('.cl-group li')].map((x) => [x.dataset.q, x.querySelector('.cl-t').textContent, !!x.querySelector('.cl-law')])); const k = (a) => JSON.stringify([...a].sort()); ok('the paper checklist matches the questions', k(l) === k(Q.map((q) => [q.id, q.shortTitle, !!q.duty]))); await p.context().close(); });

await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = jobs.shift());) { try { await j(); } catch (e) { ok('a check ran to the end', false, e.message.slice(0, 400)); } } }));
ok('no script errors', !errs.length, errs.join(' | ')); ok('no request to anywhere else', !outside.length, outside.join());
await b.close(); close(); done();
