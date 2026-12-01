# PCS DSP 시뮬레이터 빌드
#   make native   PC용 실행기 (build/sim_gfl, build/sim_gfm, build/sim_user)
#   make wasm     브라우저용 WebAssembly (build/*.wasm)
#   make web      단일 HTML (dist/pcs-dsp-sim.html)
#   make test     네이티브·WebAssembly·내장 컴파일러 결과 대조, 브라우저 동작 확인 (clang, node, playwright 필요)

CC      ?= gcc
CFLAGS  := -O2 -std=c11 -Wall -Wextra -Isrc
WCC     := clang --target=wasm32 -O2 -nostdlib -ffreestanding -Isrc -Iweb/libc
WLD     := -Wl,--no-entry -Wl,--allow-undefined -Wl,--strip-all
CTRLS   := gfl gfm user

.PHONY: all native wasm web test clean
all: native wasm web

native: $(CTRLS:%=build/sim_%)
build/sim_%: src/ctrl_%.c src/plant.c src/dsp_rt.c src/native_main.c src/dsp.h src/ctrl_lib.h src/plant.h | build
	$(CC) $(CFLAGS) -o $@ src/ctrl_$*.c src/plant.c src/dsp_rt.c src/native_main.c -lm

wasm: build/plant.wasm $(CTRLS:%=build/ctrl_%.wasm)
build/plant.wasm: src/plant.c src/plant.h | build
	$(WCC) $(WLD) -o $@ src/plant.c
build/ctrl_%.wasm: src/ctrl_%.c src/dsp_rt.c src/dsp.h src/ctrl_lib.h | build
	$(WCC) $(WLD) -Wl,--export=ctrl_init -Wl,--export=epwm1_isr -Wl,--export=dsp_io -o $@ src/ctrl_$*.c src/dsp_rt.c

web: wasm
	python3 web/build.py

test: native wasm web
	node tests/host_check.cjs
	node tests/semantics.cjs
	node tests/minic_ctrl.cjs
	node tests/errors.cjs
	node tests/ui_flow.cjs

build:
	mkdir -p build

clean:
	rm -rf build
