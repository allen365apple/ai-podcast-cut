// 最後更新：2026-12-26 08:09（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：從中間開始播也跟整集輸出一樣
// 播放時的聲音處理：把 sound.wasm（跟輸出同一份程式）接在混音後面、變速前面。
//
// 處理過的聲音會晚一點點出來，而且壓縮器要先聽一小段才穩。所以每次開始都從前面
// 一點五秒開始餵，丟掉那一段；拿到的第一格就是要播的那一格。
import type { Mixed } from "../engine/render";
import { PARAM_LEN } from "./spec";
import wasmUrl from "./sound.wasm?url";

interface Core {
  memory: WebAssembly.Memory;
  snd_buffer: (n: number) => number;
  snd_new: (rate: number, ch: number, params: number, noise: number, gainDb: number, ceilingDb: number) => number;
  snd_free: (h: number) => void;
  snd_latency: (h: number) => number;
  snd_level: (h: number, pts: number, n: number) => void;
  snd_process: (h: number, from: number, l: number, r: number, bl: number, br: number, n: number) => void;
  snd_read: (h: number) => number;
  snd_response: (params: number, rate: number, hz: number) => number;
  snd_squeeze: (level: number, threshold: number, ratio: number) => number;
}

const SR = 48_000;
/** 降噪一段一段地看，一段這麼長。 */
const FRAME = 1024;
/** 要從第 start 格播，得從哪裡開始餵。切在同樣的地方，從哪裡播都跟整集輸出的一樣。 */
export const feedFrom = (start: number): number => Math.max(0, Math.floor((start - SR * 1.5) / FRAME) * FRAME);
/** 一次處理多少；讀數也是這麼密（10 毫秒一筆）。 */
const PIECE = 480;
const BINS = 513;

let core: Core | null = null;
/** 全部關掉。 */
const OFF = new Float32Array(PARAM_LEN);
/** 核心裡固定的幾塊記憶體。 */
let at = { l: 0, r: 0, bl: 0, br: 0, params: 0, noise: 0, pts: 0, room: 0 };
/** 記憶體變大之後舊的視窗會失效，每次用都看一下。 */
let view = new Float32Array(0);
const heap = () => (view.buffer === core!.memory.buffer ? view : (view = new Float32Array(core!.memory.buffer)));
const put = (ptr: number, v: ArrayLike<number>) => heap().set(v, ptr >> 2);

export async function loadCore(bytes?: BufferSource): Promise<void> {
  if (core) return;
  const src = bytes ?? (await (await fetch(wasmUrl)).arrayBuffer());
  const c = (await WebAssembly.instantiate(src)).instance.exports as unknown as Core;
  const [l, r, bl, br] = [0, 0, 0, 0].map(() => c.snd_buffer(PIECE));
  at = { l, r, bl, br, params: c.snd_buffer(PARAM_LEN), noise: c.snd_buffer(BINS), pts: 0, room: 0 };
  core = c;
}

export const coreReady = () => core !== null;

/** 這組設定在各個頻率加減幾 dB（畫 EQ 曲線）。 */
export function eqCurve(params: readonly number[], hz: readonly number[]): number[] {
  if (!core) return hz.map(() => 0);
  put(at.params, params);
  return hz.map((f) => core!.snd_response(at.params, SR, f));
}

/** 這個音量進壓縮器會變幾 dB（畫壓縮曲線）。 */
export const compCurve = (level: number, threshold: number, ratio: number): number => level + (core?.snd_squeeze(level, threshold, ratio) ?? 0);

export interface LevelPoint {
  ms: number;
  db: number;
}

export interface RackSettings {
  params: readonly number[];
  /** 主錄音安靜時的頻譜；空的 = 邊聽邊學。 */
  noise: readonly number[];
  gainDb: number;
  ceilingDb: number;
  /** 成品幾聲道：單聲道的節目要先合成一軌，響度才會跟輸出一樣。 */
  channels: number;
  /** 逐段音量（成品時間）。 */
  level: readonly LevelPoint[];
}

export interface Reading {
  /** 瞬間、短期響度（LUFS）。 */
  momentary: number;
  shortTerm: number;
  /** 進壓縮器的音量、壓縮器壓了多少、限幅器壓了多少（dB）。 */
  input: number;
  squeeze: number;
  limit: number;
}

/** 記最近這麼多筆（10 秒，快轉時送在前面的也放得下）。 */
const KEEP = 1024;
const FIELDS = 6;

/** 成品 [from, from + n) 的人聲與配樂。配樂沒有就 null；聲音還沒讀到就整個 null。 */
export type Pull = (from: number, n: number) => { voice: Mixed; beds: Mixed | null } | null;

export class Rack {
  private h: number;
  private readonly late: number;
  /** 下一次從成品的第幾格開始餵。 */
  private fed: number;
  /** 還要丟掉幾格才輪到要播的。 */
  private skip: number;
  private readonly log = new Float64Array(KEEP * FIELDS).fill(-1e9);

  constructor(s: RackSettings, start: number) {
    const c = core!;
    put(at.params, s.params.length ? s.params : OFF);
    if (s.noise.length === BINS) put(at.noise, s.noise);
    this.h = c.snd_new(SR, s.channels, at.params, s.noise.length === BINS ? at.noise : 0, s.gainDb, s.ceilingDb);
    if (s.level.length) {
      if (at.room < s.level.length) {
        at.room = s.level.length * 2;
        // 一組兩個 f64 = 四個 f32；f64 要對齊 8，多要一格來喬
        at.pts = (c.snd_buffer(at.room * 4 + 2) + 7) & ~7;
      }
      const v = new Float64Array(c.memory.buffer, at.pts, s.level.length * 2);
      s.level.forEach((p, i) => v.set([p.ms, p.db], i * 2));
      c.snd_level(this.h, at.pts, s.level.length);
    }
    this.late = c.snd_latency(this.h);
    this.fed = feedFrom(start);
    this.skip = start - this.fed + this.late;
  }

  close(): void {
    if (this.h) core!.snd_free(this.h);
    this.h = 0;
  }

  /** 接著上次的位置，再拿 n 格處理好的。聲音還沒讀到就回 null，什麼都不動。 */
  take(n: number, pull: Pull): Mixed | null {
    const need = this.skip + n;
    const raw = pull(this.fed, need);
    if (!raw || !this.h) return null;
    const c = core!;
    const { voice, beds } = raw;
    const out: Mixed = { l: new Float32Array(n), r: new Float32Array(n) };
    for (let i = 0; i < need; i += PIECE) {
      const m = Math.min(PIECE, need - i);
      put(at.l, voice.l.subarray(i, i + m));
      put(at.r, voice.r.subarray(i, i + m));
      if (beds) {
        put(at.bl, beds.l.subarray(i, i + m));
        put(at.br, beds.r.subarray(i, i + m));
      }
      c.snd_process(this.h, this.fed + i, at.l, at.r, beds ? at.bl : 0, beds ? at.br : 0, m);
      const from = Math.max(0, this.skip - i);
      if (from < m) {
        const f = heap();
        out.l.set(f.subarray((at.l >> 2) + from, (at.l >> 2) + m), i + from - this.skip);
        out.r.set(f.subarray((at.r >> 2) + from, (at.r >> 2) + m), i + from - this.skip);
      }
      this.note(this.fed + i + m - this.late);
    }
    this.fed += need;
    this.skip = 0;
    return out;
  }

  /** 記下「播到第 pos 格時」的讀數。 */
  private note(pos: number): void {
    const p = core!.snd_read(this.h) >> 2;
    const row = (Math.floor(Math.max(0, pos) / PIECE) % KEEP) * FIELDS;
    const f = heap();
    this.log.set([pos, f[p], f[p + 1], f[p + 2], f[p + 3], f[p + 4]], row);
  }

  /** 播到成品第 pos 格時的讀數；沒有就 null。 */
  at(pos: number): Reading | null {
    const row = (Math.floor(Math.max(0, pos) / PIECE) % KEEP) * FIELDS;
    const v = this.log.subarray(row, row + FIELDS);
    return Math.abs(v[0] - pos) > PIECE * 3 ? null : { momentary: v[1], shortTerm: v[2], input: v[3], squeeze: v[4], limit: v[5] };
  }
}
