import { describe, expect, it, vi } from 'vitest';
import { __clearDiagnostics, diagnostics } from '../src/core/diagnostics.ts';
import { Loop, MAX_CONSECUTIVE_FAILURES } from '../src/core/loop.ts';

function fakeRaf() {
  let cb: ((now: number) => void) | null = null;
  let t = 0;
  return {
    deps: { raf: (c: (now: number) => void) => { cb = c; return 1; }, caf: () => { cb = null; } },
    step(ms = 16) { t += ms; const c = cb; cb = null; c?.(t); },
    get pending() { return cb !== null; },
  };
}

describe('Loop', () => {
  it('dt 를 초로 넘기고 0.1초로 자른다', () => {
    const r = fakeRaf();
    const dts: number[] = [];
    const loop = new Loop((dt) => dts.push(dt), r.deps);
    loop.start();
    r.step(16); r.step(16); r.step(1000);
    expect(dts[0]).toBe(0);
    expect(dts[1]).toBeCloseTo(0.016);
    expect(dts[2]).toBe(0.1);
  });

  it('프레임이 던져도 계속 돌고, 연속 실패가 한도에 닿으면 멈춘다', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    __clearDiagnostics();
    const r = fakeRaf();
    const onFatal = vi.fn();
    const loop = new Loop(() => { throw new Error('boom'); }, r.deps, onFatal);
    loop.start();
    for (let k = 0; k < MAX_CONSECUTIVE_FAILURES - 1; k++) r.step();
    expect(loop.isRunning).toBe(true);
    r.step();
    expect(loop.isRunning).toBe(false);
    expect(onFatal).toHaveBeenCalledWith(MAX_CONSECUTIVE_FAILURES);
    expect(diagnostics().length).toBe(2); // 첫 실패와 한도 도달만 기록
  });

  it('stop 하면 더 부르지 않는다', () => {
    const r = fakeRaf();
    const f = vi.fn();
    const loop = new Loop(f, r.deps);
    loop.start();
    r.step();
    loop.stop();
    expect(r.pending).toBe(false);
  });
});
