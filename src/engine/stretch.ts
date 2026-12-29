// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：快播慢播不變調
// 快播、慢播不變調（WSOLA）：每 10 毫秒接一塊 20 毫秒的聲音。該跳到前面時，
// 在目標位置附近找跟現在的波形最像的地方接過去，聲音才不會有接縫。
const WIN = 960;
const HOP = WIN / 2;
/** 目標位置前後各找這麼遠。 */
const REACH = 720;
const COARSE = 6;

const FADE = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HOP));

export class Stretch {
  private l = new Float32Array(0);
  private r = new Float32Array(0);
  /** l[0] 是餵進來的第幾格。 */
  private base = 0;
  /** 理想上現在該讀到哪（小數，才不會愈差愈多）。 */
  private want = 0;
  /** 照上一塊自然往下接的位置。 */
  private next = 0;

  constructor(readonly rate: number) {}

  /** 還要再餵幾格才做得出 n 格。 */
  need(n: number): number {
    const last = this.want + Math.ceil(n / HOP) * HOP * this.rate + REACH + WIN;
    return Math.max(0, Math.ceil(last) - this.base - this.l.length);
  }

  feed(l: Float32Array, r: Float32Array): void {
    const drop = Math.max(0, Math.min(this.l.length, Math.floor(Math.min(this.next, this.want - REACH)) - this.base));
    const join = (a: Float32Array, b: Float32Array) => {
      const out = new Float32Array(a.length - drop + b.length);
      out.set(a.subarray(drop));
      out.set(b, a.length - drop);
      return out;
    };
    this.l = join(this.l, l);
    this.r = join(this.r, r);
    this.base += drop;
  }

  /** 做出 n 格（n 是 HOP 的倍數）。先照 need() 餵夠。 */
  take(n: number): { l: Float32Array; r: Float32Array } {
    const out = { l: new Float32Array(n), r: new Float32Array(n) };
    for (let at = 0; at < n; at += HOP) {
      const target = Math.round(this.want);
      const p = Math.abs(target - this.next) <= REACH ? this.next : this.find(target);
      const [a, b] = [this.next - this.base, p - this.base];
      for (const [x, y] of [
        [this.l, out.l],
        [this.r, out.r],
      ])
        if (a === b) y.set(x.subarray(a, a + HOP), at);
        else for (let i = 0; i < HOP; i++) y[at + i] = (x[a + i] ?? 0) * (1 - FADE[i]) + (x[b + i] ?? 0) * FADE[i];
      this.next = p + HOP;
      this.want += HOP * this.rate;
    }
    return out;
  }

  /** 目標附近跟「自然往下接」最像的位置。先每隔幾格粗找，再在附近細找。 */
  private find(target: number): number {
    const lo = Math.max(this.base, target - REACH);
    const hi = Math.min(this.base + this.l.length - WIN, target + REACH);
    if (hi <= lo) return target;
    let best = target;
    let score = -Infinity;
    const scan = (from: number, to: number, step: number, skip: number) => {
      for (let p = from; p <= to; p += step) {
        const s = this.alike(p, skip);
        if (s > score) {
          score = s;
          best = p;
        }
      }
    };
    scan(lo, hi, COARSE, 4);
    const near = best;
    score = -Infinity;
    scan(Math.max(lo, near - COARSE), Math.min(hi, near + COARSE), 1, 2);
    return best;
  }

  private alike(p: number, skip: number): number {
    const a = this.next - this.base;
    const b = p - this.base;
    let dot = 0;
    let e = 1e-6;
    for (let i = 0; i < WIN; i += skip) {
      const x = (this.l[a + i] ?? 0) + (this.r[a + i] ?? 0);
      const y = this.l[b + i] + this.r[b + i];
      dot += x * y;
      e += y * y;
    }
    return dot / Math.sqrt(e);
  }
}
