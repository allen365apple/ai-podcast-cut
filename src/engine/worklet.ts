// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：音訊執行緒
// 音訊執行緒：照順序放主執行緒混好的聲音，並回報放到哪裡。這裡不做任何計算，才不會斷音。
export interface Block {
  l: Float32Array;
  r: Float32Array;
  /** 這一塊的第一格是成品的第幾格；之後每放一格往前（或往後）step 格。 */
  pos: number;
  step: number;
}

/** 主執行緒 → 音訊執行緒。restart 丟掉還沒放的，從新的一塊接下去（中間 5 毫秒交叉淡化）。 */
export type ToWorklet = { type: "push" | "restart"; gen: number; blocks: Block[]; last?: boolean } | { type: "stop"; gen: number };
/** 音訊執行緒 → 主執行緒。at 是成品第幾格，time 是它發生在 AudioContext 的哪一刻，played 是這一輪放掉幾格。 */
export type FromWorklet = { type: "at"; gen: number; at: number; time: number; played: number } | { type: "dry" | "ended"; gen: number };

declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const SWAP = 240;
/** 每幾個 128 格回報一次位置。 */
const REPORT = 6;

class Player extends AudioWorkletProcessor {
  private queue: Block[] = [];
  /** 第一塊放到第幾格。 */
  private head = 0;
  private played = 0;
  private gen = 0;
  private last = false;
  /** 被換掉的舊聲音，拿來淡出。 */
  private tail: Block[] = [];
  private tailHead = 0;
  private swap = SWAP;
  private ticks = 0;
  private dry = true;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => {
      const m = e.data;
      if (m.type === "push") {
        if (m.gen !== this.gen) return;
        this.queue.push(...m.blocks);
      } else {
        this.tail = this.queue;
        this.tailHead = this.head;
        this.swap = 0;
        this.queue = m.type === "restart" ? m.blocks : [];
        this.head = 0;
        this.played = 0;
        this.gen = m.gen;
        this.ticks = 0;
      }
      this.last = m.type !== "stop" && !!m.last;
      if (this.queue.length) this.dry = false;
    };
  }

  /** 從一串聲音拿出接下來的 n 格，加到 l、r。回傳新的位置與拿了幾格。 */
  private static pull(q: Block[], head: number, l: Float32Array, r: Float32Array, gain: (i: number) => number, n: number): [number, number] {
    let i = 0;
    while (i < n && q.length) {
      const b = q[0];
      const m = Math.min(n - i, b.l.length - head);
      for (let k = 0; k < m; k++) {
        const g = gain(i + k);
        l[i + k] += b.l[head + k] * g;
        r[i + k] += b.r[head + k] * g;
      }
      i += m;
      head += m;
      if (head >= b.l.length) {
        q.shift();
        head = 0;
      }
    }
    return [head, i];
  }

  process(_in: Float32Array[][], out: Float32Array[][]): boolean {
    const l = out[0][0];
    const r = out[0][1] ?? new Float32Array(l.length);
    const n = l.length;
    const first = this.queue[0];
    if (first && this.ticks++ % REPORT === 0) {
      this.port.postMessage({ type: "at", gen: this.gen, at: first.pos + this.head * first.step, time: currentTime, played: this.played } satisfies FromWorklet);
    }
    const s = this.swap;
    if (s < SWAP) {
      [this.tailHead] = Player.pull(this.tail, this.tailHead, l, r, (i) => Math.max(0, 1 - (s + i) / SWAP), n);
      this.swap += n;
      if (this.swap >= SWAP) this.tail = [];
    }
    const [head, took] = Player.pull(this.queue, this.head, l, r, (i) => Math.min(1, (s + i) / SWAP), n);
    this.head = head;
    this.played += took;
    if (!this.queue.length && !this.dry) {
      this.dry = true;
      this.port.postMessage({ type: this.last ? "ended" : "dry", gen: this.gen } satisfies FromWorklet);
    }
    return true;
  }
}

registerProcessor("aicut-player", Player);
