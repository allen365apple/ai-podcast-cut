// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：把混音切成一塊一塊送去播
// 播放時一塊一塊生聲音：從某一格開始，往前或往後，照速度把混音切成 100 毫秒的塊。
import { SR, type MixClip } from "./mix";
import { renderMix, type Mixed, type ReadPcm } from "./render";
import { Stretch } from "./stretch";
import type { Block } from "./worklet";

export const BLOCK = SR / 10;
/** 停下來的地方淡出這麼長，才不會「喀」一聲。 */
const END_FADE = 240;

export class Feeder {
  /** 下一塊從成品的第幾格開始。 */
  pos: number;
  done = false;
  private readonly stretch: Stretch | null;
  /** 已經餵給變速的位置。 */
  private fed: number;

  /** dir -1 = 倒著播。stop 是播到哪一格為止（不含）。 */
  constructor(
    private readonly clips: readonly MixClip[],
    start: number,
    private readonly stop: number,
    readonly rate: number,
    readonly dir: 1 | -1,
    private readonly read: ReadPcm,
  ) {
    this.pos = start;
    this.fed = start;
    this.stretch = rate === 1 ? null : new Stretch(rate);
    this.done = this.left() <= 0;
  }

  private left(): number {
    return (this.stop - this.pos) * this.dir;
  }

  /** 從 at 往播放方向拿 n 格。 */
  private grab(at: number, n: number): Mixed | null {
    if (this.dir > 0) return renderMix(this.clips, at, n, this.read);
    const m = renderMix(this.clips, at - n, n, this.read);
    if (m) {
      m.l.reverse();
      m.r.reverse();
    }
    return m;
  }

  /** 下一塊；聲音還沒讀到、或已經到底了回 null（看 done）。 */
  next(): Block | null {
    if (this.done) return null;
    const step = this.rate * this.dir;
    const n = Math.max(1, Math.min(BLOCK, Math.ceil(this.left() / this.rate)));
    let m: Mixed | null;
    if (this.stretch) {
      const need = this.stretch.need(BLOCK);
      if (need) {
        const more = this.grab(this.fed, need);
        if (!more) return null;
        this.stretch.feed(more.l, more.r);
        this.fed += need * this.dir;
      }
      m = this.stretch.take(BLOCK);
      if (n < BLOCK) m = { l: m.l.subarray(0, n), r: m.r.subarray(0, n) };
    } else m = this.grab(this.pos, n);
    if (!m) return null;
    const block: Block = { l: m.l, r: m.r, pos: this.pos, step };
    this.pos += n * step;
    if (this.left() <= 0) {
      this.pos = this.stop;
      this.done = true;
      const f = Math.min(END_FADE, n);
      for (let i = 0; i < f; i++) {
        const g = i / f;
        block.l[n - 1 - i] *= g;
        block.r[n - 1 - i] *= g;
      }
    }
    return block;
  }
}
