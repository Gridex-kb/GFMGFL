// 시뮬레이터 구조: 플랜트(EMT 1 μs) ↔ 호스트(레지스터 복사) ↔ DSP 코드(스위칭 주기마다 ISR)
const F = Fig(1600, 560), C = FC;

// 플랜트
F.rect(30, 110, 500, 340, { r: 20, fill: C.light, color: C.navy, width: 3.5 });
F.label(280, 150, "플랜트 · plant.c", { size: 32, color: C.navy, weight: 800 });
F.label(280, 192, "전기회로 EMT, 스텝 1 μs", { size: 26, color: C.teal, weight: 700 });
F.block(280, 262, 400, 60, "PWM 캐리어 · 3상 브리지", { size: 24, fill: "#ffffff" });
F.block(280, 334, 400, 60, "L · C · 계통 (동반 모델, 절점 해석)", { size: 24, fill: "#ffffff" });
F.block(280, 406, 400, 60, "ADC 샘플 (12비트)", { size: 24, fill: "#ffffff" });

// 호스트
F.rect(650, 190, 300, 180, { r: 20, fill: "#ffffff", color: C.axis, width: 3.5, dash: "12 8" });
F.label(800, 236, "호스트", { size: 30, color: C.navy, weight: 800 });
F.label(800, 280, "레지스터 값만 복사", { size: 24, color: C.slate });
F.label(800, 322, "host.js · native_main.c", { size: 22, color: C.muted });

// DSP 코드
F.rect(1070, 110, 500, 340, { r: 20, fill: COL.gflBg, color: C.blue, width: 3.5 });
F.label(1320, 150, "DSP 코드 · ctrl_gfl.c / ctrl_gfm.c", { size: 30, color: C.navy, weight: 800 });
F.label(1320, 192, "epwm1_isr(), 스위칭 주기마다 1회", { size: 26, color: C.blue, weight: 700 });
F.block(1320, 262, 400, 60, "[1]~[5] 측정 → dq, P·Q", { size: 24, fill: "#ffffff", color: C.blue });
F.block(1320, 334, 400, 60, "[6]~[8] 외부 루프 → 전류 루프", { size: 24, fill: "#ffffff", color: C.blue });
F.block(1320, 406, 400, 60, "[9]~[11] 변조 → 비교값", { size: 24, fill: "#ffffff", color: C.blue });

// 플랜트 → DSP (위쪽 경로)
harrow(F, 530, 650, 236, { color: C.blue });
harrow(F, 950, 1070, 236, { color: C.blue });
F.label(800, 80, "플랜트 → DSP: ADCRESULT0…8 (전류 4, 전압 4, Vdc)", { size: 26, color: C.blue, weight: 700 });
F.line(590, 100, 590, 226, { color: C.blue, width: 2.5, dash: "6 6" });
F.line(1010, 100, 1010, 226, { color: C.blue, width: 2.5, dash: "6 6" });

// DSP → 플랜트 (아래쪽 경로)
harrow(F, 1070, 950, 324, { color: C.green });
harrow(F, 650, 530, 324, { color: C.green });
F.label(800, 492, "DSP → 플랜트: TBPRD · ETSEL (한 번), EPwm1/2/3Regs.CMPA (매 ISR, 섀도)", { size: 26, color: C.green, weight: 700 });
F.line(590, 334, 590, 470, { color: C.green, width: 2.5, dash: "6 6" });
F.line(1010, 334, 1010, 470, { color: C.green, width: 2.5, dash: "6 6" });

// 지령과 관측
F.label(1320, 40, "상위 → DSP: Cmd.P_ref, Cmd.Q_ref", { size: 24, color: C.slate, weight: 700 });
varrow(F, 1320, 60, 108, { color: C.slate, width: 3 });
F.label(1320, 530, "DSP → 스코프: Mon (각도, 주파수, P, Q, dq 전류 …)", { size: 24, color: C.slate, weight: 700 });
varrow(F, 1320, 452, 506, { color: C.slate, width: 3 });
F.done();
