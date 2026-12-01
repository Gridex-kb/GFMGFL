// EMT 동반 모델: L·C 를 사다리꼴 적분으로 "컨덕턴스 + 히스토리 전류원"으로 바꾼다 (αβ 한 축, 절점은 출력 버스 하나)
const F = Fig(1600, 600), C = FC;
const xe = 150, xn = 800, xg = 1450;

function ends(y) {
  F.source(xe, y, 30); F.source(xg, y, 30);
  F.node(xn, y);
}
// 히스토리 전류원: 가지와 병렬로 위쪽에 그린다
function hist(x1, x2, y, label, dir) {
  const yt = y - 84, xm = (x1 + x2) / 2;
  F.wire([[x1, y], [x1, yt], [xm - 26, yt]], { color: C.orange });
  F.wire([[xm + 26, yt], [x2, yt], [x2, y]], { color: C.orange });
  F.circle(xm, yt, 26, { color: C.orange, width: 3.5, fill: "#ffffff" });
  F.arrow(xm - 14 * dir, yt, xm + 14 * dir, yt, { color: C.orange, width: 3, head: 12 });
  F.label(xm, yt - 46, label, { size: 28, color: C.orange, weight: 700 });
}

/* ── 위: 실제 회로 ── */
const y1 = 150;
F.label(30, 40, "실제 회로 (αβ 한 축)", { anchor: "l", size: 28, color: C.navy, weight: 800 });
ends(y1);
F.wire([[xe + 30, y1], [250, y1]]); F.resistor(250, y1, 400); F.wire([[400, y1], [450, y1]]); F.inductor(450, y1, 630); F.wire([[630, y1], [xn, y1]]);
F.wire([[xn, y1], [930, y1]]); F.inductor(930, y1, 1110); F.wire([[1110, y1], [1160, y1]]); F.resistor(1160, y1, 1310); F.wire([[1310, y1], [xg - 30, y1]]);
F.wire([[xn, y1], [xn, y1 + 40]]); F.cap(xn, y1 + 52); F.wire([[xn, y1 + 59], [xn, y1 + 92]]); F.ground(xn, y1 + 92);
F.label(xe, y1 - 54, "$e$ 인버터 전압", { size: 26, color: C.navy, weight: 700 });
F.label(xg, y1 - 54, "$v_g$ 계통 전원", { size: 26, color: C.navy, weight: 700 });
F.label(325, y1 - 36, "$R_L$", { size: 28 }); F.label(540, y1 - 44, "$L$", { size: 28 });
F.label(1020, y1 - 44, "$L_g$", { size: 28 }); F.label(1235, y1 - 36, "$R_g$", { size: 28 });
F.label(xn - 44, y1 + 54, "$C$", { anchor: "r", size: 28 });
F.label(xn, y1 - 36, "$v$ 출력 버스", { size: 26, color: C.teal, weight: 700 });
harrow(F, 660, 740, y1 + 28, { color: C.blue, width: 3 }); F.label(700, y1 + 58, "$i_1$", { size: 28, color: C.blue });
harrow(F, 850, 910, y1 + 28, { color: C.blue, width: 3 }); F.label(890, y1 + 60, "$i_g$", { size: 28, color: C.blue });

/* ── 가운데: 변환 ── */
varrow(F, 320, 262, 318, { color: C.orange, width: 4 });
F.label(350, 290, "사다리꼴 적분, $\\Delta t = 1\\ \\mu\\mathrm{s}$: 가지마다 컨덕턴스 $G$ 와 히스토리 전류원 $h$ (직전 스텝의 전압·전류로 계산)", { anchor: "l", size: 26, color: C.orange, weight: 700 });

/* ── 아래: 동반 회로 ── */
const y2 = 460;
F.label(30, 352, "동반 회로 (매 스텝 절점 방정식 한 번)", { anchor: "l", size: 28, color: C.navy, weight: 800 });
ends(y2);
F.wire([[xe + 30, y2], [350, y2]]); F.block(470, y2, 240, 60, "$G_1 = \\dfrac{1}{R_L + 2L/\\Delta t}$", { size: 22, fill: "#ffffff" }); F.wire([[590, y2], [xn, y2]]);
hist(300, 660, y2, "$h_1$", 1);
F.wire([[xn, y2], [990, y2]]); F.block(1110, y2, 240, 60, "$G_g = \\dfrac{1}{R_g + 2L_g/\\Delta t}$", { size: 22, fill: "#ffffff" }); F.wire([[1230, y2], [xg - 30, y2]]);
hist(940, 1300, y2, "$h_g$", 1);
F.wire([[xn, y2], [xn, y2 + 34]]); F.block(xn, y2 + 64, 190, 56, "$G_c = 2C/\\Delta t$", { size: 22, fill: "#ffffff" }); F.wire([[xn, y2 + 92], [xn, y2 + 112]]); F.ground(xn, y2 + 112);
F.wire([[xn + 95, y2 + 64], [xn + 150, y2 + 64]], { color: C.orange });
F.circle(xn + 176, y2 + 64, 26, { color: C.orange, width: 3.5, fill: "#ffffff" });
F.arrow(xn + 176, y2 + 78, xn + 176, y2 + 50, { color: C.orange, width: 3, head: 12 });
F.label(xn + 214, y2 + 64, "$h_c$", { anchor: "l", size: 28, color: C.orange, weight: 700 });
F.label(xn, y2 - 30, "$v$", { size: 28, color: C.teal, weight: 700 });
F.done();
