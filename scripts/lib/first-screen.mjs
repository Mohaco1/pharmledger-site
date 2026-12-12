// Shared first-screen measurement for landing pages (scripted, not a human result).
// Runs inside the page via page.evaluate(firstScreen). The same rules apply to every page, so main, A and B are measured alike:
//   audience  : visible text in the first screen names community pharmacy owners or proprietors
//   job       : the h1 is fully inside the first screen
//   benefit   : visible text says what the owner gets (what's due / follow-up / dated or signed record / Evidence Pack)
//   nextStep  : a link or button that says "private demo" is fully inside the first screen
// "Visible" means inside 0..innerHeight, not display:none / visibility:hidden / opacity 0 on any ancestor.
export function firstScreen() {
  const H = innerHeight;
  const shown = (el) => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false; } return true; };
  const full = (r) => r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= H + 0.5;
  const part = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < H;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const fullText = []; let words = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.replace(/\s+/g, ' ').trim();
    if (!t || !n.parentElement || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(n.parentElement.tagName) || !shown(n.parentElement)) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const rects = [...range.getClientRects()];
    if (!rects.some(part)) continue;
    // Count only the words on lines that start above the fold.
    const visLines = rects.filter(part).length, allLines = rects.filter((r) => r.width > 0).length || 1;
    words += Math.round(t.split(' ').length * visLines / allLines);
    if (rects.every((r) => r.width === 0 || full(r))) fullText.push(t);
  }
  const text = fullText.join(' ');
  const h1 = document.querySelector('h1');
  const ctas = [...document.querySelectorAll('a[href], button')].filter((el) => shown(el) && part(el.getBoundingClientRect()) && el.classList.contains('btn'));
  const demo = ctas.filter((el) => /private demo/i.test(el.textContent) && full(el.getBoundingClientRect()));
  const res = {
    audience: /community pharmacy (owners|proprietors)/i.test(text),
    job: !!h1 && shown(h1) && full(h1.getBoundingClientRect()),
    benefit: /what'?s due|follow(ed)?[- ]?up|dated record|signed record|until you close it|Evidence Pack/i.test(text),
    nextStep: demo.length > 0,
    headerDemo: ctas.some((el) => el.closest('header') && /demo/i.test(el.textContent) && full(el.getBoundingClientRect())),
    h1: h1 ? h1.textContent.replace(/\s+/g, ' ').trim() : '',
    words,
    ctas: ctas.length,
    ctaLabels: ctas.map((el) => el.textContent.replace(/\s+/g, ' ').trim()),
    screens: +(document.documentElement.scrollHeight / H).toFixed(1),
  };
  res.allFour = res.audience && res.job && res.benefit && res.nextStep;
  return res;
}
