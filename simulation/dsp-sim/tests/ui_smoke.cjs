// 묶은 페이지를 실제 브라우저로 열어 기본 동작을 확인한다
const { chromium } = require('playwright'); const path = require('path');
const file = 'file://' + path.resolve(__dirname, '../dist/pcs-dsp-sim.html');
const shot = process.argv[2];
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(file);
  await p.waitForFunction(() => document.getElementById('status').textContent.startsWith('계산 완료'), { timeout: 30000 });
  console.log('status:', await p.textContent('#status'));
  console.log('summary:\n' + (await p.evaluate(() => document.getElementById('sum').innerText)));
  console.log('hscroll:', await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth));
  console.log('adc rows:', await p.evaluate(() => [...document.querySelectorAll('#io-adc tbody tr')].map(r => r.innerText.replace(/\s+/g, ' ')).join(' | ')));
  if (shot) await p.screenshot({ path: shot + '-desktop.png', fullPage: true });
  console.log('errors:', errs.length ? errs : 'none');
  await b.close();
})();
