#!/usr/bin/env node
// Makes the share pictures (1200 x 630) that LinkedIn and messages show for the free pages, in the look of og-card.png.
//   npm run og        writes og/*.png. Change the words here, then run it again.
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(ROOT, 'package.json'))('playwright');
const font = (f) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(ROOT, 'assets/fonts', f)).toString('base64');
const CARDS = [
  // The self-check opens on this question, so its picture asks it too. months: answers worded so they never go out of date.
  { file: 'last-s8-count', top: 'When was your', mark: 'last S8 count?', sub: ['In NSW it’s every 3 months now. See your next date.'], months: ['This month', 'Last month', '2 months ago', '3 months ago', 'Before that', 'I’d have to look'] },
  { file: 's8-stocktake', top: 'S8 stocktake in NSW:', mark: 'now every 3 months', sub: ['The March and September rule ended on 5 November 2026.', 'Work out your next date. Free, no sign-up.'] },
  { file: 'procedure-starter', top: 'Draft your cold chain', mark: 'breach procedure', sub: ['Answer seven short questions, then review and print it.', 'Free, no sign-up. For NSW pharmacies.'] },
  // The locum page opens on the day's missed calls, so its picture shows the first of them.
  { file: 'locum-handover', top: '8 missed calls', mark: 'from your locum', sub: ['Answer them tonight, on one page. Free, no sign-up.'], calls: [['7:50 am', '“I’m out the front. Who’s letting me in?”'], ['8:05 am', '“The computer wants a password.”'], ['8:15 am', '“Someone’s here for their dose.”']] }
];
const html = (c) => `<!DOCTYPE html><meta charset="utf-8"><style>
@font-face{font-family:DM;font-weight:400 800;src:url(${font('dm-sans-latin-var.woff2')})}
@font-face{font-family:Mono;font-weight:500;src:url(${font('ibm-plex-mono-latin-500.woff2')})}
*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;position:relative;font-family:DM;color:#1F3A60;background-color:#E9EAEC;
background-image:linear-gradient(to right,rgba(38,48,61,.055) 1px,transparent 1px),linear-gradient(to bottom,rgba(38,48,61,.055) 1px,transparent 1px);background-size:20px 20px}
.sheet{position:absolute;left:0;top:0;width:1142px;height:572px;padding:82px 80px;background:#fff;border-top:5px solid #2E4A75;border-right:1px solid #AEB4BD;border-bottom:1px solid #AEB4BD}
.b{display:flex;align-items:center;gap:16px;font-size:29px;font-weight:600;letter-spacing:-.02em;margin-left:-2px}
h1{margin-top:38px;font-size:66px;line-height:1.1;letter-spacing:-.035em;font-weight:700}h1 span{display:inline-block;color:#2E4A75;border-bottom:5px solid #C9A53C}
${c.months ? '.sheet{padding-top:58px}h1{margin-top:26px!important;font-size:78px!important}h1+p{margin-top:28px!important;font-size:29px!important}.m{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:30px}.m b{padding:16px 20px;font-size:25px;font-weight:600;color:#26303D;border:1.5px solid #8A96A8;border-radius:3px}' : ''}p{font-size:25px;line-height:1.45;color:#4A4F57}h1+p{margin-top:42px}
.f{position:absolute;left:80px;bottom:18px;font-family:Mono;font-weight:500;font-size:14.5px;letter-spacing:.1em;color:#4A4F57}${c.calls ? '.sheet{padding-top:54px}h1{margin-top:22px!important;font-size:74px!important}h1+p{margin-top:24px!important;font-size:28px!important}.c{margin-top:24px;border-top:2px solid #2E4A75}.c div{display:grid;grid-template-columns:150px 1fr;padding:11px 0;font-size:27px;font-weight:600;color:#26303D;border-bottom:1px solid #D5DCE6}.c span{color:#5A6473}' : ''}</style>
<div class="sheet"><div class="b"><svg width="30" height="30" viewBox="0 0 28 28" fill="none"><path d="M13.5 23.5H7C5.619 23.5 4.5 22.381 4.5 21V6C4.5 4.619 5.619 3.5 7 3.5H17C18.381 3.5 19.5 4.619 19.5 6V13.5" stroke="#2E4A75" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><line x1="8.5" y1="3.5" x2="8.5" y2="23.5" stroke="#2E4A75" stroke-width="1.6"/><path d="M19.5 16.5V23.5M16 20H23" stroke="#C9A55C" stroke-width="2.2" stroke-linecap="round"/></svg>PharmLedger</div>
<h1>${c.top}<br><span>${c.mark}</span></h1><p>${c.sub.join('<br>')}</p>${c.months ? `<div class="m">${c.months.map((m) => `<b>${m}</b>`).join('')}</div>` : ''}${c.calls ? `<div class="c">${c.calls.map(([t, q]) => `<div><span>${t}</span>${q}</div>`).join('')}</div>` : ''}</div><div class="f">PHARMLEDGER.COM.AU &nbsp;·&nbsp; FOR NSW COMMUNITY PHARMACY OWNERS</div>`;
fs.mkdirSync(path.join(ROOT, 'og'), { recursive: true });
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
for (const c of CARDS) { await p.setContent(html(c)); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: path.join(ROOT, 'og', c.file + '.png') }); console.log('og/' + c.file + '.png'); }
await b.close();
