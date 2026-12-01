"""'코드로 읽는 GFL과 GFM' 그림 데이터: PCS DSP 시뮬레이터(네이티브 실행기)를 돌려 P(t) 를 뽑는다.

사용:  python _data.py [실행기 폴더]
  실행기 폴더 기본값은 simulation/dsp-sim/build (make native 로 만든다).
  sim_gfl, sim_gfm 을 시나리오 1(P 계단), 2(주파수 −0.2 Hz), 3(위상 +20°)으로 돌려
  4 ms 이동 평균한 출력 유효전력을 F04-결과.json 으로 저장하고, 표에 쓴 수치를 출력한다.
"""
import csv, json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "..", "..", "simulation", "dsp-sim", "build")
T_EV, WIN, STEP = 0.4, 0.004, 0.002


def run(ctrl, sc, tmp):
    out = os.path.join(tmp, f"{ctrl}{sc}.csv")
    line = subprocess.run([os.path.join(BIN, f"sim_{ctrl}"), "-q", f"scenario={sc}", f"csv={out}"],
                          check=True, capture_output=True, text=True).stdout.strip()
    t, p = [], []
    with open(out) as f:
        for r in csv.DictReader(f):
            t.append(float(r["t"])); p.append(float(r["p"]) / 1e3)
    return line, t, p


def smooth(t, p):
    """4 ms 이동 평균 (스위칭 리플을 지운다)"""
    k = max(1, int(WIN / (t[1] - t[0])))
    c = [0.0]
    for v in p:
        c.append(c[-1] + v)
    n = len(p)
    return [(c[min(n, i + k // 2 + 1)] - c[max(0, i - k // 2)]) / (min(n, i + k // 2 + 1) - max(0, i - k // 2)) for i in range(n)]


def main():
    data = {}
    with tempfile.TemporaryDirectory() as tmp:
        for sc, name in ((1, "pstep"), (2, "fstep"), (3, "phase")):
            data[name] = {}
            for ctrl in ("gfl", "gfm"):
                line, t, p = run(ctrl, sc, tmp)
                pm = smooth(t, p)
                ts, ps, nxt = [], [], 0.3
                for ti, pi in zip(t, pm):
                    if ti >= nxt - 1e-9:
                        ts.append(round(ti - T_EV, 4)); ps.append(round(pi, 1)); nxt += STEP
                data[name][ctrl] = {"t": ts, "p": ps}
                after = [v for ti, v in zip(t, pm) if ti >= T_EV]
                print(f"{name:6s} {ctrl}: {line}")
                print(f"         4 ms 평균 P: 외란 뒤 최소 {min(after):.1f} kW, 최대 {max(after):.1f} kW, 끝 {pm[-1]:.1f} kW")
    with open(os.path.join(HERE, "F04-결과.json"), "w", encoding="utf-8") as f:
        json.dump(data, f)
    print("saved F04-결과.json")


if __name__ == "__main__":
    main()
