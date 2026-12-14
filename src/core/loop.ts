import { noteError } from './diagnostics.ts';

/** 매 프레임 불리는 함수. dt 는 초, now 는 밀리초. 할당하지 않아야 한다. */
export type FrameFn = (dt: number, now: number) => void;

export interface LoopDeps {
  raf: (cb: (now: number) => void) => number;
  caf: (id: number) => void;
}

const MAX_DT = 0.1;
/** 연속으로 이만큼 실패하면 멈추고 알린다. */
export const MAX_CONSECUTIVE_FAILURES = 30;

/**
 * rAF 루프. 프레임 함수가 던져도 루프는 계속 돈다 (오류는 기록).
 * 연속 실패가 MAX_CONSECUTIVE_FAILURES 에 닿으면 멈추고 onFatal 을 부른다.
 */
export class Loop {
  private id = 0;
  private last = -1;
  private running = false;
  private failures = 0;
  private readonly tick: (now: number) => void;
  private readonly frame: FrameFn;
  private readonly deps: LoopDeps;
  private readonly onFatal: (failures: number) => void;

  constructor(
    frame: FrameFn,
    deps: LoopDeps = { raf: (cb) => requestAnimationFrame(cb), caf: (id) => cancelAnimationFrame(id) },
    onFatal: (failures: number) => void = () => {},
  ) {
    this.frame = frame;
    this.deps = deps;
    this.onFatal = onFatal;
    this.tick = (now: number) => {
      if (!this.running) return;
      const dt = this.last < 0 ? 0 : Math.min(MAX_DT, (now - this.last) / 1000);
      this.last = now;
      try {
        this.frame(dt, now);
        this.failures = 0;
      } catch (err) {
        this.failures++;
        if (this.failures === 1 || this.failures === MAX_CONSECUTIVE_FAILURES) noteError('loop', err);
        if (this.failures >= MAX_CONSECUTIVE_FAILURES) {
          this.running = false;
          this.onFatal(this.failures);
          return;
        }
      }
      this.id = this.deps.raf(this.tick);
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = -1;
    this.id = this.deps.raf(this.tick);
  }

  stop(): void {
    this.running = false;
    this.deps.caf(this.id);
  }

  get isRunning(): boolean {
    return this.running;
  }
}
