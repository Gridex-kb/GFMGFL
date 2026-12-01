// 같은 외란, 다른 반응: 출력 유효전력 P(t). 4 ms 이동 평균, 외란 시각을 0 으로 맞춤. 데이터는 _data.py 가 시뮬레이터로 만든다.
const F = Fig(1600, 600), C = FC, D4 = DATA;
const panels = [
  { key: "pstep", title: "P 지령 0.5 → 1.0 pu", ylim: [200, 560], yt: [250, 375, 500], x: 100 },
  { key: "fstep", title: "계통 주파수 −0.2 Hz", ylim: [200, 460], yt: [250, 333, 416], x: 640 },
  { key: "phase", title: "계통 위상 +20°", ylim: [-560, 440], yt: [-500, -250, 0, 250], x: 1180 },
];
panels.forEach((p) => {
  const A = F.frame([p.x, 110, 390, 370], [-0.1, 0.5], p.ylim).axes({
    xticks: [0, 0.2, 0.4], yticks: p.yt, tick: 24, xlabel: "외란 뒤 시간 [s]", ylabel: "$P$ [kW]", lsize: 24,
    yfmt: (v) => String(Math.round(v)).replace("-", "−"),
  });
  F.label(p.x + 195, 44, p.title, { size: 30, color: C.navy, weight: 800 });
  A.vline(0, { color: C.muted });
  A.plot(D4[p.key].gfm.t, D4[p.key].gfm.p, { color: COL.gfm, width: 4.5 });
  A.plot(D4[p.key].gfl.t, D4[p.key].gfl.p, { color: COL.gfl, width: 4.5 });
});
// 직접 라벨
F.label(230, 136, "GFL: 40 ms 안에 500 kW", { anchor: "l", size: 24, color: COL.gfl, weight: 700 });
F.label(270, 340, "GFM: 약 0.29 s 뒤", { anchor: "l", size: 24, color: COL.gfm, weight: 700 });
F.label(1010, 446, "GFL: 그대로 250 kW", { anchor: "r", size: 24, color: COL.gfl, weight: 700 });
F.label(1010, 300, "GFM: +166 kW (droop)", { anchor: "r", size: 24, color: COL.gfm, weight: 700 });
F.label(1560, 142, "GFL: 246~251 kW", { anchor: "r", size: 24, color: COL.gfl, weight: 700 });
F.label(1560, 440, "GFM: 최소 −483 kW", { anchor: "r", size: 24, color: COL.gfm, weight: 700 });
F.done();
