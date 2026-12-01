// 묶은 페이지의 주요 흐름을 실제 브라우저에서 확인한다 (make test 가 부른다)
const { chromium } = require('playwright'); const path = require('path');
const file = 'file://' + path.resolve(__dirname, '../dist/pcs-dsp-sim.html');
let bad = 0; const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? ' — ' + info : '')); if (!ok) bad++; };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', e => errs.push(e.message));
  const done = async () => { await p.waitForTimeout(250); await p.waitForFunction(() => document.getElementById('status').textContent.startsWith('계산 완료'), { timeout: 40000 }); };
  const sum = () => p.evaluate(() => [...document.querySelectorAll('#sum tbody tr')].map(r => [...r.children].map(c => c.innerText.trim())));
  await p.goto(file); await done();
  let s = await sum();
  check('처음 실행: GFL·GFM 안정', s[0][1] === '안정' && s[0][2] === '안정', s[0].join(' | '));
  check('P 계단 뒤 GFL 약 500 kW', Math.abs(parseFloat(s[2][1]) - 500) < 5, s[2][1]);

  for (const [sc, name] of [[0, '정상'], [2, '주파수'], [3, '위상'], [4, '강하'], [5, '개방'], [6, 'Q']]) {
    await p.click(`#scen .chip[data-v="${sc}"]`); await done(); s = await sum();
    check(`시나리오 ${name}`, /안정|제한/.test(s[0][1]) && /안정|제한/.test(s[0][2]), `GFL ${s[0][1]} ${s[2][1]} / GFM ${s[0][2]} ${s[2][2]}`);
  }
  await p.click('#scen .chip[data-v="1"]'); await done();

  // 스위칭 주파수와 갱신 방식
  await p.fill('#p-f_sw', '5'); await p.dispatchEvent('#p-f_sw', 'change'); await done();
  check('f_sw 5 kHz → TBPRD 10000', (await p.textContent('#io-pwm')).includes('10000'), (await p.textContent('#hint')).slice(0, 60));
  s = await sum();
  check('5 kHz · 스위칭 주기마다 제어 → 불안정 표시와 경고', /불안정|발산|포화/.test(s[0][1]) && (await p.getAttribute('#hint', 'class')).includes('warn'), s[0][1]);
  await p.click('.seg[data-k="DOUBLE_UPDATE"] button[data-v="1"]'); await done(); s = await sum();
  check('5 kHz · 반 주기마다 제어 → 안정', s[0][1] === '안정' && s[0][2] === '안정', s[0].join(' | '));
  await p.click('#reset'); await done(); s = await sum();
  check('기본값으로 복귀: 16 kHz, 회로 1 μs', s[0][1] === '안정' && (await p.textContent('#io-pwm')).includes('3125') && (await p.textContent('#status')).includes('1,000,000스텝'), await p.textContent('#status'));

  // 코드 탭, 단계 이동
  await p.click('#tab-gfm'); await done();
  check('GFM 탭: 코드에 droop', (await p.textContent('#code')).includes('MP_PCT'));
  await p.click('#path .cell[data-c="gfl"][data-n="3"]'); await done();
  check('경로 칸 → GFL 탭 [3] 으로 이동', (await p.getAttribute('#tab-gfl', 'aria-selected')) === 'true' && (await p.evaluate(() => document.getElementById('codebox').scrollTop)) > 300);
  await p.click('#files button[data-f="plant.c"]');
  check('plant.c 보기', (await p.textContent('#code')).includes('plant_advance'));

  // 사용자 탭
  await p.click('#tab-user'); await done(); s = await sum();
  check('사용자 골격 실행', s[0][1] === '안정' && (await p.textContent('#u-log')).includes('컴파일 완료'), await p.textContent('#u-log'));
  const tpl = await p.inputValue('#editor');
  await p.fill('#editor', tpl.replace('omega = w0 + pi_run(&pll, vq / E0, Ts, 0);', 'omega = w0 + pi_run(&pll, vq / E0, Ts, 0)'));
  await p.click('#u-run'); await done();
  let log = await p.textContent('#u-log');
  check('컴파일 오류 표시', log.includes('컴파일 오류') && /ctrl_user\.c:\d+/.test(log), log);
  await p.click('#u-log button');
  check('오류 줄로 이동', await p.evaluate(() => { const e = document.getElementById('editor'); return e.selectionEnd > e.selectionStart; }));
  await p.fill('#editor', tpl.replace('/* [2] Clarke */', 'while (1) { }'));
  await p.click('#u-run');
  await p.waitForFunction(() => document.getElementById('u-log').textContent.includes('중단'), { timeout: 30000 });
  check('끝나지 않는 ISR 을 중단', true, (await p.textContent('#u-log')).slice(0, 50));
  await p.fill('#editor', tpl.replace('EPwm1Regs.TBPRD = prd;', ''));
  await p.click('#u-run'); await done(); log = await p.textContent('#u-log');
  check('TBPRD 미설정 안내', log.includes('TBPRD'), log.slice(0, 70));
  await p.fill('#editor', tpl.replace('float32 i1a =', 'int *np = 0; np[100000000] = 1; float32 i1a ='));
  await p.click('#u-run'); await done(); log = await p.textContent('#u-log');
  check('메모리 범위 밖 접근 → 실행 오류', /메모리 접근/.test(log), log.slice(0, 80));
  await p.fill('#editor', tpl.replace('float32 i1a =', 'PI_t *np = 0; np->integ = 1.0f; float32 i1a ='));
  await p.click('#u-run'); await done(); log = await p.textContent('#u-log');
  check('널 포인터 접근 → 실행 오류', /메모리 접근/.test(log), log.slice(0, 80));
  await p.fill('#editor', tpl.replace('float32 i1a =', 'int zero = (int)vq0; int bad = 10 / zero; float32 i1a =').replace('static float32 theta, omega;', 'static float32 theta, omega, vq0;'));
  await p.click('#u-run'); await done(); log = await p.textContent('#u-log');
  check('0으로 나눔 → 실행 오류', /0으로 나눴/.test(log), log.slice(0, 80));
  await p.click('#u-gfm'); await p.click('#u-gfm').catch(() => {}); await done(); s = await sum();
  check('GFM 코드 가져와 사용자 탭에서 실행', s[0][1] === '안정' && (await p.inputValue('#editor')).includes('MP_PCT'), s[2].join(' | '));
  await p.click('#u-tpl'); await p.waitForTimeout(100); if ((await p.inputValue('#editor')).includes('MP_PCT')) await p.click('#u-tpl'); await done();
  check('골격으로 되돌리기', !(await p.inputValue('#editor')).includes('MP_PCT'));

  // 스코프: 확대, 커서, 샘플 이동
  await p.click('#tab-gfl'); await done();
  await p.click('#views .chip[data-v="pwm"]'); await p.waitForTimeout(300);
  const box = await p.locator('#cv-i1').boundingBox();
  await p.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5); await p.waitForTimeout(200);
  const cur1 = await p.textContent('#cur-lab'); await p.click('#cur-next'); const cur2 = await p.textContent('#cur-lab');
  check('커서와 샘플 이동', cur1 !== cur2 && /ISR #/.test(cur2), cur2.replace(/\s+/g, ' ').trim());
  check('PWM 그림 판독값', (await p.textContent('#rd-pwm')).includes('CMPA'), await p.textContent('#rd-pwm'));
  // 오실로스코프 창
  const [pop] = await Promise.all([p.context().waitForEvent('page'), p.click('#open-scope')]);
  await pop.waitForTimeout(500);
  let foot = (await pop.textContent('#sc-foot')).replace(/\s+/g, ' ');
  check('오실로스코프 새 창: 16스텝에 한 번', foot.includes('16스텝') && foot.includes('16 μs') && foot.includes('62,500점/s'), foot.slice(0, 60));
  const decs = await pop.locator('#sc-dec button').allTextContents();
  check('가져오기 간격 1/16 … 1/1024, 2배씩', decs.join(' ') === '1/16 1/32 1/64 1/128 1/256 1/512 1/1024', decs.join(' '));
  await pop.click('#sc-dec button[data-d="1024"]'); await pop.waitForTimeout(200);
  foot = (await pop.textContent('#sc-foot')).replace(/\s+/g, ' ');
  check('1024스텝에 한 번', foot.includes('1024스텝') && foot.includes('1.024 ms') && foot.includes('977점/s'), foot.slice(0, 60));
  await pop.uncheck('#sc-on-cmp'); await pop.check('#sc-on-f'); await pop.waitForTimeout(200);
  await p.click('#tab-gfm'); await done(); await pop.waitForTimeout(300);
  check('탭을 바꾸면 스코프도 따라온다', (await pop.textContent('#sc-name')).includes('GFM'), await pop.textContent('#sc-name'));
  await pop.close();
  await p.evaluate(() => { window.open = () => null; }); await p.click('#open-scope'); await p.waitForTimeout(300);
  check('새 창이 막히면 화면 위 창으로', (await p.locator('.sc-float').count()) === 1 && (await p.textContent('.sc-float #sc-foot')).includes('1024스텝'));
  await p.click('.sc-float .sc-bar button');
  check('화면 위 창 닫기', (await p.locator('.sc-float').count()) === 0);
  check('가로 스크롤 없음', !(await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
  check('콘솔 오류 없음', errs.length === 0, errs.join(' ; '));
  await b.close(); process.exit(bad ? 1 : 0);
})();
