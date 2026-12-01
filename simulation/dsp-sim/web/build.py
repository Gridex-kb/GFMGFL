#!/usr/bin/env python3
"""화면 조각, 스크립트, C 소스, 플랜트 WebAssembly를 HTML 한 파일로 묶는다.

  dist/pcs-dsp-sim.html   브라우저에서 바로 여는 완전한 문서
  dist/artifact.html      게시용 조각 (doctype·html·head·body 없이 내용만)
"""
import base64
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB, SRC, BUILD, DIST = ROOT / "web", ROOT / "src", ROOT / "build", ROOT / "dist"
C_FILES = ["dsp.h", "ctrl_lib.h", "dsp_rt.c", "ctrl_gfl.c", "ctrl_gfm.c", "ctrl_user.c", "plant.c"]


def read(path):
    return path.read_text(encoding="utf-8")


def main():
    data = {
        "plant": base64.b64encode((BUILD / "plant.wasm").read_bytes()).decode("ascii"),
        "files": {name: read(SRC / name) for name in C_FILES},
    }
    # <script> 안에 넣으므로 '<' 를 이스케이프해 닫는 태그가 생기지 않게 한다
    blob = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")

    page = read(WEB / "page.html")
    parts = {
        "/*@@DATA@@*/": blob,
        "/*@@MINIC@@*/": read(WEB / "minic.js"),
        "/*@@HOST@@*/": read(WEB / "host.js"),
        "/*@@WORKER@@*/": read(WEB / "worker.js"),
        "/*@@APP@@*/": read(WEB / "app.js"),
        "/*@@SCOPE@@*/": read(WEB / "scope.js"),
    }
    for key, text in parts.items():
        if key != "/*@@DATA@@*/" and "</script" in text.lower():
            raise SystemExit(f"{key}: 스크립트 안에 </script 가 있습니다")
        if page.count(key) != 1:
            raise SystemExit(f"{key}: 자리표시자가 하나가 아닙니다")
        page = page.replace(key, text)

    DIST.mkdir(exist_ok=True)
    (DIST / "artifact.html").write_text(page, encoding="utf-8")
    full = (
        '<!DOCTYPE html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
        "<style>:root{color-scheme:light}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>\n"
        "</head>\n<body>\n" + page + "\n</body>\n</html>\n"
    )
    (DIST / "pcs-dsp-sim.html").write_text(full, encoding="utf-8")
    print(f"dist/pcs-dsp-sim.html  {len(full.encode('utf-8')) / 1024:.0f} kB")


if __name__ == "__main__":
    main()
