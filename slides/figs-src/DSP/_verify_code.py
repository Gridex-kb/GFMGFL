"""슬라이드의 코드 발췌가 소스에 그대로 있는지 확인한다 (공백·주석 무시, 문장 단위)."""
import re, glob, html, sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', '..', '..', 'simulation', 'dsp-sim', 'src') + os.sep
def strip(s):
    s = re.sub(r'/\*.*?\*/', ' ', s, flags=re.S)
    s = re.sub(r'//.*', ' ', s)
    return re.sub(r'\s+', '', s)
srcs = {n: strip(open(SRC + n, encoding='utf-8').read()) for n in ('ctrl_gfl.c', 'ctrl_gfm.c', 'ctrl_lib.h', 'plant.c', 'native_main.c', 'dsp.h')}
allsrc = ''.join(srcs.values())
bad = 0; nfrag = 0
for f in sorted(glob.glob(os.path.join(HERE, '..', '..', 'decks', 'DSP', 'project', 'slides', '*.html'))):
    t = open(f, encoding='utf-8').read()
    for blk in re.findall(r'<p class="src">(.*?)</p>', t, flags=re.S):
        lines = re.split(r'<br>', blk)
        code = []
        for ln in lines:
            ln = html.unescape(re.sub(r'<[^>]+>', '', ln)).replace('\xa0', ' ')
            if ln.strip().startswith('…'): code.append(';;'); continue       # 생략 표시는 끊는 자리
            code.append(ln)
        body = strip('\n'.join(code))
        for frag in re.split(r';+', body):
            if not frag or frag in ('}', '{', '}else{'): continue
            frag2 = frag.strip('{}')
            nfrag += 1
            if frag not in allsrc and frag2 not in allsrc:
                bad += 1; print('NOT FOUND', f.split('/')[-1], '→', frag[:90])
print(f'{nfrag} code fragments checked, {bad} not found')
sys.exit(1 if bad else 0)
