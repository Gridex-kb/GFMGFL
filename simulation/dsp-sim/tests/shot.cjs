// usage: node shot.cjs <out.png> <width> <height> [selector] [scheme] [actions-json]
const { chromium } = require('playwright'); const path = require('path');
const [out, w, h, sel, scheme, actions] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, colorScheme: scheme || 'light' });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', e => errs.push(e.message));
  await p.goto('file://' + path.resolve(__dirname, '../dist/pcs-dsp-sim.html'));
  const done = () => p.waitForFunction(() => document.getElementById('status').textContent.startsWith('계산 완료'), { timeout: 30000 });
  await done();
  for (const a of JSON.parse(actions || '[]')) {
    if (a.click) await p.click(a.click);
    if (a.fill) { await p.fill(a.fill[0], a.fill[1]); await p.dispatchEvent(a.fill[0], 'change'); }
    if (a.eval) console.log('eval:', JSON.stringify(await p.evaluate(a.eval)));
    await p.waitForTimeout(a.wait || 500); await done();
  }
  if (sel && sel !== '-') await p.locator(sel).first().screenshot({ path: out }); else await p.screenshot({ path: out, fullPage: sel !== '-' });
  console.log('hscroll', await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), 'errors', errs.length ? errs : 'none');
  await b.close();
})();
