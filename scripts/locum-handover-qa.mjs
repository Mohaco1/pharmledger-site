#!/usr/bin/env node
// Checks for the locum handover page (/locum-handover/): the calls, the sheet they fill, what is kept off it, the message,
// one A4 page however much is typed, and that nothing is saved, sent or put in the address.
//      npm run qa:locum-handover          (SHOTS=dir also saves screenshots and the printed pages)
import fs from 'node:fs'; import path from 'node:path';
import { chromium, serve, reporter } from './lib/page-kit.mjs';
const { origin, close } = await serve(); const url = origin + '/locum-handover/'; const { ok, done } = reporter();
const SHOTS = process.env.SHOTS; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const b = await chromium.launch();
const sheet = (p) => p.locator('#paper').innerText().then((t) => t.replace(/\s+/g, ' '));
const open = async (p, k) => { if (!(await p.locator(`details[data-call=${k}]`).evaluate((d) => d.open))) await p.click(`details[data-call=${k}] summary`); };
const TEXT = ['who-in', 'who-ask', 'login-who', 'refs', 'it', 'dose-who', 'reg-name', 'fridge-who', 'chart', 'out', 'order-who', 'leave', 'who-out', 'last', 'me', 'me-n', 'alt', 'alt-n', 'ph', 'when'];
// Fill every answer at once. words(id, max) gives the text; everything is ticked.
const fillAll = (p, src) => p.evaluate(([ids, body]) => { const words = new Function('id', 'max', body); document.querySelectorAll('input[type=checkbox]:not([data-skip])').forEach((i) => { i.checked = true; });
  document.querySelector('[name=login][value=day]').checked = true; document.querySelector('[name=reg][value=screen]').checked = true;
  for (const [id, t] of [['t-in', '07:50'], ['t-dose', '08:15'], ['t-out', '14:00'], ['t-order', '17:30'], ['t-close', '18:00']]) document.getElementById(id).value = t;
  for (const id of ids) { const e = document.getElementById(id); e.value = words(id, e.maxLength).slice(0, e.maxLength); } document.getElementById('form').dispatchEvent(new Event('change', { bubbles: true })); }, [TEXT, src]);
const NORMAL = "return ({ 'who-in': 'Priya', 'who-ask': 'Sam', 'login-who': 'Sam', refs: 'dispensary computer, bookmarks bar', it: 'the help desk, 1300 555 010', 'dose-who': 'Priya', 'reg-name': 'SafeBook', 'fridge-who': 'Sam', chart: 'on the fridge door', out: 'packs for the nursing home, checked', 'order-who': 'Sam', leave: 'refunds, complaints, sales reps', 'who-out': 'Priya', last: 'second fridge reading, till, scripts filed', me: 'Ali', 'me-n': '0400 555 010', alt: 'Mei', 'alt-n': '0400 555 020', ph: 'Harbour Street Pharmacy', when: 'Thursday and Friday' })[id]";
const LONG = "return id.endsWith('-n') ? '0400 555 010 ext 1234' : 'Papadimitriou-Wijesekara Montgomery-Featherstonehaugh and the whole Wollongong dispensary team together'";
const WIDE = "return id.endsWith('-n') ? '0400 555 010' : 'W'.repeat(max)";

for (const w of [344, 390, 1280]) {
  const ctx = await b.newContext({ viewport: { width: w, height: w < 900 ? 844 : 900 }, reducedMotion: 'reduce' }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const p = await ctx.newPage(); const errs = []; const reqs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('request', (r) => reqs.push(r.url()));
  await p.goto(url, { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); const loaded = reqs.length;
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${w}-1-first.png`) });
  const first = await p.evaluate(() => ({ closed: [...document.querySelectorAll('details')].every((d) => !d.open), n: document.querySelectorAll('.says').length, seen: [...document.querySelectorAll('.says')].filter((e) => e.getBoundingClientRect().bottom <= innerHeight).length, ticked: document.querySelectorAll('input:checked').length }));
  ok(`${w}: opens on the calls, not a form, with nothing ticked`, first.closed && first.n === 9 && first.seen >= (w === 344 ? 6 : 8) && first.ticked === 0, JSON.stringify(first));
  let s = await sheet(p);
  ok(`${w}: with nothing typed the page still helps`, /1300 066 055/.test(s) && /1300 369 772/.test(s) && /signed receipt within 24 hours/.test(s) && /handed over in person/.test(s) && await p.locator('#paper .blank').count() > 12, s);
  ok(`${w}: no answer bar before an answer`, !(await p.locator('#bar').isVisible()));
  await open(p, 'in'); await p.fill('#who-in', 'Priya'); await p.fill('#t-in', '07:50'); s = await sheet(p);
  ok(`${w}: an answer lands on the page with its time`, /7:50 am Priya meets you at the door\./.test(s) && await p.locator('#count').textContent() === '1 of 8 answered', s);
  if (w < 900) ok(`${w}: the bar shows how many are answered and leads to the page`, await p.locator('#bar').isVisible());
  await p.locator('details[data-call=in] [data-next]').click();
  ok(`${w}: Next call opens the next one, closes the last and moves the focus`, await p.evaluate(() => { const o = [...document.querySelectorAll('details[open]')]; return o.length === 1 && o[0].dataset.call === 'login' && document.activeElement === o[0].querySelector('summary'); }));
  const top = await p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 50 && r.bottom < innerHeight; }); ok(`${w}: the opened call isn't hidden behind the header`, top);
  ok(`${w}: who sets the login up is asked only when needed`, !(await p.locator('#login-who').isVisible())); await p.check('[name=login][value=day]', { force: true }); ok(`${w}: and then it is`, await p.locator('#login-who').isVisible());
  // What must never reach the page.
  const BAD = [['refs', 'password is Tiger99'], ['refs', 'login: 4821'], ['refs', 'PIN 4821'], ['it', 'alarm 4417'], ['chart', 'key is on the hook by the door'], ['chart', 'under the counter with the safe key'], ['last', 'set alarm code 99120#'], ['out', 'packs for Mrs Nguyen'], ['leave', '2123 45670 1'], ['leave', 'born 3/4/1961'], ['who-ask', '4417 opens the safe']];
  for (const [id, t] of BAD) { await p.evaluate(([i, x]) => { const e = document.getElementById(i); e.closest('details').open = true; e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, [id, t]);
    const r = await p.evaluate(([i, x]) => ({ off: !document.getElementById('paper').textContent.includes(x), told: document.getElementById(i + '-held').textContent.length > 20, inv: document.getElementById(i).getAttribute('aria-invalid') === 'true' }), [id, t]);
    ok(`${w}: "${t}" is kept off the page and says why`, r.off && r.told && r.inv, JSON.stringify(r)); await p.evaluate((i) => { const e = document.getElementById(i); e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); }, id); }
  const GOOD = [['refs', 'dispensary computer 2, bookmarks bar'], ['it', 'the help desk, 1300 555 010'], ['who-in', 'Priya, who has the keys'], ['out', '12 packs for the 2 pm run'], ['me-n', '0400 555 010'], ['order-who', 'Sam or Mei'], ['ph', 'Harbour St Pharmacy 24/7']];
  for (const [id, t] of GOOD) { await p.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, [id, t]); ok(`${w}: "${t}" is let through`, (await sheet(p)).includes(t) && await p.locator(`#${id}-held`).textContent() === ''); }
  // Services they don't offer leave the page altogether.
  await open(p, 'dose'); await p.check('#no-dose', { force: true }); await open(p, 'fridge'); await p.check('#no-fridge', { force: true }); s = await sheet(p);
  ok(`${w}: no dosing and no vaccines leaves both off the page`, !/opioid|dose/i.test(s) && !/fridge/i.test(s) && !(await p.locator('#fridge-who').isVisible()), s); await p.uncheck('#no-fridge', { force: true }); await open(p, 'dose'); await p.uncheck('#no-dose', { force: true });
  await fillAll(p, NORMAL); s = await sheet(p);
  ok(`${w}: a full answer reads as sentences`, ['Harbour Street Pharmacy', 'Ask first Sam', 'Ring me Ali, 0400 555 010', 'Sam sets up your own login when you arrive.', 'The S8 register is on the computer, in SafeBook. Use your own login.', '2:00 pm Going out today: packs for the nursing home, checked.', '5:30 pm The wholesaler order closes. Sam sends it.', 'say no. I’ll back you.', 'Priya locks up with you.', 'an inspector comes in or anyone feels unsafe.'].every((x) => s.includes(x)) && await p.locator('#paper .blank').count() === 0 && !/\.\.|undefined|\[object/.test(s), s);
  ok(`${w}: all eight counted`, await p.locator('#count').textContent() === 'All 8 answered');
  await p.click('#send'); const clip = await p.evaluate(() => navigator.clipboard.readText());
  ok(`${w}: the copied text has the same answers and no gaps`, clip.startsWith('Locum handover, Harbour Street Pharmacy (Thursday and Friday)') && /7:50 am\nPriya meets you at the door\./.test(clip) && /WHEN YOU FINISH, TELL ME/.test(clip) && !/\n{3,}|____/.test(clip) && /Copied/.test(await p.locator('#said').textContent()), clip);
  if (SHOTS) { await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = false; })); await p.screenshot({ path: path.join(SHOTS, `${w}-2-filled.png`), fullPage: true }); }
  await p.click('#ask-send'); const ask = await p.evaluate(() => navigator.clipboard.readText()); ok(`${w}: the locum's message has eight questions, the page's address and asks for no codes`, (ask.match(/^\d\. /gm) || []).length === 8 && ask.includes('https://pharmledger.com.au/locum-handover/') && /Keys and codes can wait until I see you/.test(ask));
  ok(`${w}: nothing requested after loading, nothing stored, nothing in the address`, reqs.length === loaded && reqs.every((r) => r.startsWith(origin)) && await p.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length === 0 && !location.search && ['', '#sheet', '#locum'].includes(location.hash)), reqs.slice(loaded).join());
  await fillAll(p, WIDE); ok(`${w}: long unbroken words don't push the page sideways`, await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth && document.getElementById('paper').scrollWidth <= document.getElementById('paper').clientWidth));
  const small = await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = false; }); return [...document.querySelectorAll('summary, button, .btn, .f input, .opt, .header-back, .foot-tools a')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 60)); }); ok(`${w}: everything to press is at least 44 px tall`, !small.length, small.join());
  ok(`${w}: no script errors`, !errs.length, errs.join()); await ctx.close();
}
{ // Keyboard only: open a call, type, Enter to Next, on to the following call.
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); await p.goto(url); await p.focus('details[data-call=in] summary'); await p.keyboard.press('Enter'); await p.keyboard.press('Tab'); await p.keyboard.type('Priya'); await p.keyboard.press('Enter');
  const onNext = await p.evaluate(() => document.activeElement.hasAttribute('data-next')); await p.keyboard.press('Enter'); const at = await p.evaluate(() => document.activeElement.closest('details')?.dataset.call); await p.keyboard.press('Tab'); await p.keyboard.press('Space');
  ok('keyboard: open, type, Enter, next call, and tick an answer with Space', onNext && at === 'login' && await p.evaluate(() => document.querySelector('[name=login]').checked) && /Priya meets you/.test(await sheet(p)), at);
  ok('keyboard: names for screen readers', await p.evaluate(() => [...document.querySelectorAll('input, textarea')].every((i) => i.labels?.length || i.getAttribute('aria-label')) && [...document.querySelectorAll('fieldset')].every((f) => f.querySelector('legend')))); await p.close(); }
{ // 200% letters on a phone, and 400% zoom.
  for (const [w, size] of [[390, '200%'], [344, '200%'], [320, '100%']]) { const p = await b.newPage({ viewport: { width: w, height: 800 } }); await p.goto(url); await p.addStyleTag({ content: `html{font-size:${size}}` }); await fillAll(p, NORMAL); await p.evaluate(() => { document.querySelector('details[data-call=ring]').open = true; });
    const o = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, cut: [...document.querySelectorAll('.says, .btn, .opt span, .row .t, .row .m')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 30)) }));
    ok(`${w} px at ${size} letters: no sideways scroll, nothing cut`, o.over <= 0 && !o.cut.length, JSON.stringify(o)); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${w}-letters.png`), fullPage: true }); await p.close(); } }
{ // Paper: one black-and-white A4 page, alone, with room to write back, for every amount of text.
  for (const [k, src] of [['blank', ''], ['normal', NORMAL], ['long', LONG], ['widest', WIDE], ...[40, 60, 80, 100, 120].map((n) => [`mixed ${n}`, `return id.endsWith('-n') ? '0400 555 010' : 'Priya and the dispensary team at the back counter near the window today'.slice(0, Math.round(max * ${n} / 120))`])]) {
    const p = await b.newPage({ viewport: { width: 390, height: 844 } }); await p.goto(url); if (src) await fillAll(p, src); await p.evaluate(() => document.fonts.ready);
    const pdf = await p.pdf({ format: 'A4', preferCSSPageSize: true }); if (SHOTS) fs.writeFileSync(path.join(SHOTS, `print-${k.replace(' ', '-')}.pdf`), pdf);
    await p.setViewportSize({ width: 696, height: 1040 }); await p.emulateMedia({ media: 'print' });   // 184 mm of paper between the margins
    const m = await p.evaluate(() => { const v = (s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length); const box = (s) => document.querySelector(s).getBoundingClientRect(); const lum = (c) => { const [r, g, bl] = c.match(/\d+/g).map(Number); return Math.max(r, g, bl) - Math.min(r, g, bl); };
      return { alone: !v('header.site-header') && !v('footer.site-footer') && !v('#calls') && !v('.sec') && !v('.do') && !v('h1'), foot: box('.sh-foot').bottom <= box('#paper').bottom + 1, room: Math.round(box('.ruled').height), grey: [...document.querySelectorAll('#paper *')].every((e) => lum(getComputedStyle(e).color) < 12), chars: document.getElementById('paper').textContent.length, small: document.getElementById('paper').classList.contains('is-full') }; });
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    ok(`print, ${k}: one A4 page, alone, black, with room to write back`, pages === 1 && m.alone && m.foot && m.grey && m.room >= (k === 'widest' ? 0 : 60), JSON.stringify({ pages, ...m })); await p.close(); } }
{ // The words themselves: official lines carry a label, and every label has an official page opened for it.
  const p = await b.newPage(); await p.goto(url); const r = await p.evaluate(() => ({ loose: [...document.querySelectorAll('.src')].filter((s) => !s.querySelector('.kind') || !/^https:\/\/www\.(health|hpca)\.nsw\.gov\.au\//.test(s.querySelector('a').href)).length, srcs: [...document.querySelectorAll('.srcs a')].map((a) => a.href), used: [...document.querySelectorAll('.src a')].map((a) => a.href), out: [...document.querySelectorAll('a[target=_blank]')].every((a) => /noopener/.test(a.rel)), words: document.body.innerText }));
  ok('every official line is labelled, links to NSW Health or the Council, and is in the list of sources', r.loose === 0 && r.used.every((u) => r.srcs.includes(u)) && r.out, JSON.stringify(r.used.filter((u) => !r.srcs.includes(u))));
  ok('no scores, no sign-up wall, no field for a code', !/\bscore\b|risk rating|enter your email/i.test(r.words) && await p.locator('input[type=password], input[type=email]').count() === 0); await p.close(); }
await b.close(); close(); done();
