// "코드로 읽는 GFL과 GFM" 공통: 색과 화살표 보조 함수
// GFL 은 파랑, GFM 은 초록으로 통일한다 (시뮬레이터 화면과 같은 색).
const COL = { gfl: "#2463c8", gfm: "#3aa150", gflBg: "#d9e6fa", gfmBg: "#dcefe0", ref: "#7d8ca2" };
const harrow = (F, x1, x2, y, s = {}) => F.arrow(x1, y, x2, y, Object.assign({ color: FC.navy, width: 3.5, head: 16 }, s));
const varrow = (F, x, y1, y2, s = {}) => F.arrow(x, y1, x, y2, Object.assign({ color: FC.navy, width: 3.5, head: 16 }, s));
