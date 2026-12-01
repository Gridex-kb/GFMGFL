// 두 개의 시계: 전기회로는 1 μs 스텝, 제어는 캐리어 골마다 한 번 (16 kHz 기준 Ts = 62.5 μs)
const F = Fig(1600, 620), C = FC;
const x0 = 150, per = 340, yv = 330, yp = 110;          // 캐리어 한 주기 = 340 px = 62.5 μs
const vx = (k) => x0 + k * per;                          // k번째 골

// ISR 계산 구간과 전압 인가 구간
F.rect(vx(1), yp - 30, per, yv - yp + 60, { fill: COL.gflBg });
F.rect(vx(2), yp - 30, per, yv - yp + 60, { fill: COL.gfmBg });
F.label(vx(1) + per / 2, yp - 52, "ISR 계산 → 섀도에 기록", { size: 26, color: C.blue, weight: 700 });
F.label(vx(2) + per / 2, yp - 52, "이 비교값으로 전압 인가", { size: 26, color: C.green, weight: 700 });

// 캐리어
F.line(x0, yv, vx(4), yv, { color: C.axis, width: 2.5 });
const pts = [];
for (let k = 0; k <= 4; k++) { pts.push([vx(k), yv]); if (k < 4) pts.push([vx(k) + per / 2, yp]); }
F.poly(pts, { color: C.slate, width: 3.5 });
F.label(x0 - 16, yp, "TBPRD", { anchor: "r", size: 24, color: C.muted });
F.label(x0 - 16, yv, "0", { anchor: "r", size: 24, color: C.muted });
F.label(x0, yp - 52, "캐리어 (업다운 카운트)", { anchor: "l", size: 24, color: C.slate });

// 골마다 샘플
for (let k = 0; k <= 4; k++) F.dot(vx(k), yv, { r: 9, color: C.blue });
F.label(vx(1), yv + 34, "ADC 샘플 k", { size: 26, color: C.blue, weight: 700 });
F.label(vx(2), yv + 34, "로드: 섀도 → 적용", { size: 26, color: C.green, weight: 700 });
F.label(vx(3), yv + 34, "샘플 k+2", { size: 24, color: C.muted });

// 1.5 Ts
const ya = yv + 84;
F.arrow(vx(1), ya, vx(2) + per / 2, ya, { color: C.orange, width: 4, both: true, head: 18 });
F.line(vx(1), yv + 58, vx(1), ya + 14, { color: C.orange, width: 2.5 });
F.line(vx(2) + per / 2, yv + 10, vx(2) + per / 2, ya + 14, { color: C.orange, width: 2.5, dash: "6 6" });
F.label((vx(1) + vx(2) + per / 2) / 2, ya + 34, "측정 → 전압 중심: $1.5\\,T_s = 93.75\\ \\mu\\mathrm{s}$", { size: 28, color: C.orange, weight: 700 });

// EMT 스텝 눈금 (한 주기에 62.5개)
const yr = 520, n = 250;
F.line(x0, yr, vx(4), yr, { color: C.navy, width: 2.5 });
for (let i = 0; i <= n; i++) {
  const x = x0 + (i * per) / 62.5;
  F.line(x, yr - (i % 10 === 0 ? 16 : 9), x, yr, { color: C.navy, width: i % 10 === 0 ? 2.5 : 1.4, cap: "butt" });
}
F.label(x0, yr + 34, "전기회로: EMT 스텝 $\\Delta t = 1\\ \\mu\\mathrm{s}$ (눈금 하나)", { anchor: "l", size: 26, color: C.navy, weight: 700 });
F.arrow(vx(3), yr + 34, vx(4), yr + 34, { color: C.teal, width: 3.5, both: true, head: 16 });
F.label(vx(3) + per / 2, yr + 66, "제어 주기 $T_s = 62.5\\ \\mu\\mathrm{s}$ = EMT 62.5스텝", { size: 26, color: C.teal, weight: 700 });
F.done();
