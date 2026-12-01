# PCS DSP 시뮬레이터

> 요약: 인버터 전력회로를 C로 모의하고, DSP 제어 코드(C)를 인터럽트마다 그대로 실행해 측정에서 PWM까지의 흐름을 보여 주는 브라우저용 시뮬레이터다. GFL, GFM, 사용자 코드를 탭으로 바꿔 가며 같은 플랜트에서 돌린다.
> 최종 갱신: 2026-12-01 · 상태: 초안 · 실행 시간: 1초 모의에 약 0.1초

[dist/pcs-dsp-sim.html](dist/pcs-dsp-sim.html) 파일 하나를 브라우저로 열면 된다. 설치할 것은 없다.

## 화면 구성

| 영역 | 내용 |
|---|---|
| 왼쪽 · 전력회로 | DC 전원, 2레벨 3상 브리지, LC 필터, 차단기, 계통의 단선도와 센서 위치. 정격, Vdc, 스위칭 주파수, 갱신 방식, 데드타임, L·C, 계통 SCR 등을 바꾼다 |
| 가운데 · 인터페이스 | 플랜트와 DSP 사이로 오가는 레지스터 값. ADC 결과 9채널(12비트 카운트와 환산값, 지금 제어기가 어디에 쓰는지), 운전 지령, TBPRD·ETSEL·CMPA, 관측 변수. 스코프에서 고른 시점의 값을 보여 주고 샘플 단위로 넘길 수 있다 |
| 오른쪽 · 제어 코드 | GFL · GFM · 사용자 탭. 화면에 보이는 C 소스가 그대로 컴파일되어 실행된다. 사용자 탭은 편집해서 바로 컴파일·실행한다 |
| 알고리즘 경로 | 소스의 단계 표시 `[1]…[11]`을 GFL과 GFM에서 비교해, 코드가 같은 단계와 다른 단계를 나눠 보여 준다 |
| 스코프 | 인버터 전류, 버스 전압, P, Q, 주파수, PWM(캐리어·비교값·게이트). 끌어서 확대, 눌러서 커서 지정 |

외란은 P 지령 계단, 계통 주파수 계단, 위상 점프, 전압 강하, 차단기 개방, Q 지령 계단 가운데 고른다.

## 구조

```mermaid
flowchart LR
  subgraph P[플랜트 · plant.c]
    SW[PWM 캐리어·브리지] --> CKT[L · C · 계통 회로]
    CKT --> ADC[ADC 샘플 · 12비트]
  end
  subgraph H[호스트 · host.js 또는 native_main.c]
    X[레지스터 복사]
  end
  subgraph D[DSP 코드 · ctrl_*.c]
    ISR[epwm1_isr]
  end
  ADC -- ADCRESULT0…8 --> X -- AdcaResultRegs · Cmd --> ISR
  ISR -- EPwmXRegs.CMPA --> X -- 섀도 비교값 --> SW
```

- **플랜트** (`src/plant.c`): 이상 스위치의 2레벨 브리지. 캐리어 반 주기를 32구간으로 나누고, 구간마다 각 레그가 켜져 있던 시간 비율로 평균 전압을 구해 인가한다. 구간 사이의 회로 응답은 행렬 지수로 구한 이산화 행렬로 넘어간다. 평형 3상 3선식, Δ 커패시터는 Y 등가.
- **샘플과 갱신**: 캐리어 골(주기당 2회 갱신이면 정점에서도)에서 ADC를 샘플하고 ISR을 부른다. ISR이 쓴 비교값은 섀도에 머물다 다음 샘플 시점에 반영된다. 측정부터 전압 인가 중심까지 1.5 제어주기.
- **DSP 코드** (`src/ctrl_gfl.c`, `src/ctrl_gfm.c`, `src/ctrl_user.c`): TI C2000 관례를 흉내 낸 레지스터(`src/dsp.h`)로만 바깥과 통신한다. 스위칭 주파수도 코드가 `EPwm1Regs.TBPRD`에 쓴 값으로 정해진다.
- **호스트**: 매 샘플마다 ADC 결과와 지령을 DSP 쪽에 쓰고, ISR을 부르고, 비교값을 플랜트에 전한다. 브라우저에서는 `web/host.js`, PC에서는 `src/native_main.c`가 같은 순서로 한다.

## C 코드가 실행되는 방식

| 부분 | 브라우저 | PC |
|---|---|---|
| 플랜트 `plant.c` | clang으로 미리 컴파일한 WebAssembly | gcc 네이티브 |
| 제어기 `ctrl_*.c` | 페이지 안의 소형 C 컴파일러(`web/minic.js`)가 화면의 소스를 WebAssembly로 컴파일 | gcc 네이티브 |

`minic.js`는 이 시뮬레이터를 위해 작성한 C 부분집합 컴파일러다. 같은 소스를 clang으로 컴파일한 결과와 비교하는 시험(`make test`)에서 시험 함수 46개와 제어기 3종의 출력이 비트 단위로 같다.

- 지원: 정수·`float`·`double`, 포인터, 배열, 구조체, enum, typedef, 전역·정적·지역 변수, 제어문 전부(`goto` 제외), 전처리기(`#define` 객체형·함수형, `#include`, `#if` 계열), `math.h` 함수
- 미지원: 함수 포인터, 구조체 값 전달·반환, union, 비트필드, goto, 가변 인자, `long long`, 매크로의 `#`·`##`
- 포인터를 거치는 접근은 주소를 검사한다. 널 포인터나 메모리 밖 접근은 실행 오류로 표시된다.

## 사용자 코드의 약속

```c
#include "ctrl_lib.h"

void ctrl_init(void)            /* 시작할 때 한 번 */
{
    EPwm1Regs.TBPRD = (Uint16)(TBCLK_HZ / (2.0f * Sys.f_sw) + 0.5f);   /* 반드시 설정 */
    EPwm1Regs.ETSEL = Sys.double_update ? ET_CTR_ZEROPRD : ET_CTR_ZERO;
}

__interrupt void epwm1_isr(void)    /* ADC 샘플마다 */
{
    float32 i1a = ((float32)AdcaResultRegs.ADCRESULT0 - ADC_ZERO) * (Sys.I_fs / ADC_HALF);
    /* … 제어 … */
    EPwm1Regs.CMPA = 2500;          /* 듀티 = CMPA / TBPRD, a상 */
    Mon.user[0] = i1a;              /* 스코프·인터페이스 패널에 표시 */
}
```

`/* [n] 제목: 설명 */` 형식의 주석을 넣으면 코드 위에 단계 이동 버튼이 생긴다. ADC를 읽는 줄 끝의 주석은 인터페이스 표의 "쓰임" 칸에 나타난다.

## 빌드와 시험

```sh
make native     # build/sim_gfl, sim_gfm, sim_user
make web        # dist/pcs-dsp-sim.html (clang, wasm-ld, python3 필요)
make test       # 네이티브 = WebAssembly = 내장 컴파일러 대조, 브라우저 동작 확인 (node, playwright 필요)

./build/sim_gfm scenario=3 scr=10 f_sw=8000 csv=out.csv
```

시나리오 번호는 0 정상, 1 P 계단, 2 주파수 계단, 3 위상 점프, 4 전압 강하, 5 차단기 개방, 6 Q 계단. 나머지 인자는 `src/native_main.c`의 표를 본다.

## 기본 조건과 관찰한 범위

500 kW · 380 V · 60 Hz, Vdc 750 V, L 160 μH, Δ 40 μF, 10 kHz 스위칭에 주기당 2회 갱신, SCR 5.

| 조건 | 관찰 |
|---|---|
| 스위칭 8 kHz 이상 · 주기당 2회 갱신 | SCR 1.5~20에서 GFL·GFM 모두 안정 (GFL은 SCR 1.5에서 1.0 pu를 보낼 수 없어 전류 제한에 걸린다) |
| 주기당 1회 갱신 | 16 kHz 이상에서 같은 범위가 안정. 10 kHz는 SCR 5~10까지 |
| 5 kHz 이하 · 주기당 1회 | 발산. LC 공진(계통 연결 시 약 1.6 kHz 이상)이 제어 주파수의 1/6보다 높아 i₁ 전류 루프가 공진을 감쇠하지 못한다. 화면 왼쪽에 이 조건이 표시된다 |

## 한계

- 제어 게인과 계통 조건은 구조를 보이기 위한 값이다. 검증된 제품 설계가 아니다.
- DC 링크는 이상 전압원이다. 하드웨어 트립, 단독운전 검출, 병입 동기 시퀀스, 고장 중 GFM 위상 관리는 없다.
- 데드타임은 전류 방향에 따른 전압·시간 손실로만 반영한다. 스위치 전압강하와 포화는 없다.
- 불평형, 고조파 전원, 4선식은 다루지 않는다.
