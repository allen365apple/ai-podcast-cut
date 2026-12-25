// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：混音，算式與輸出相同
// 混音：把清單上的片段讀出來、乘上音量、疊在一起。算式跟 src-tauri/src/timeline.rs 一模一樣，
// 改這裡要兩邊一起改（兩邊的測試用同一張表）。
import { FRAMES_PER_MS, type MixClip } from "./mix";

/** 從第 at 格開始讀 n 格，左右分開放進 l、r（檔案以外是 0）。資料還沒到回 false。 */
export type ReadPcm = (path: string, at: number, n: number, l: Float32Array, r: Float32Array) => boolean;

const curve = (p: number, linear: boolean) => (linear ? p : Math.sin((p * Math.PI) / 2));
const fromDb = (db: number) => (db <= -90 ? 0 : 10 ** (db / 20));

/** 片段的第 k 格要乘多少。 */
export function gainAt(c: MixClip, k: number): number {
  let db = c.gain_db;
  const p = c.points;
  if (p.length) {
    const ms = k / FRAMES_PER_MS;
    let lo = 0;
    let hi = p.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (p[mid].ms <= ms) lo = mid + 1;
      else hi = mid;
    }
    db += lo === 0 ? p[0].db : lo === p.length ? p[p.length - 1].db : p[lo - 1].db + ((p[lo].db - p[lo - 1].db) * (ms - p[lo - 1].ms)) / (p[lo].ms - p[lo - 1].ms);
  }
  let g = fromDb(db);
  if (k < c.fade_in) g *= curve((k + 0.5) / c.fade_in, c.linear_in);
  const left = c.len - k;
  if (left <= c.fade_out) g *= curve((left - 0.5) / c.fade_out, c.linear_out);
  return g;
}

/** 音量在 [a, b) 之間是不是都一樣（大部分時候是，就不用每格算）。 */
function flat(c: MixClip, a: number, b: number): boolean {
  if (a < c.fade_in || c.len - b < c.fade_out) return false;
  const p = c.points;
  if (!p.length) return true;
  const [ma, mb] = [a / FRAMES_PER_MS, b / FRAMES_PER_MS];
  let db: number | null = null;
  for (let i = 0; i < p.length; i++) {
    const inside = (p[i].ms > ma && p[i].ms < mb) || (p[i].ms <= ma && (i + 1 === p.length || p[i + 1].ms > ma)) || (p[i].ms >= mb && (i === 0 || p[i - 1].ms < mb));
    if (!inside) continue;
    if (db !== null && db !== p[i].db) return false;
    db = p[i].db;
  }
  return true;
}

export interface Mixed {
  l: Float32Array;
  r: Float32Array;
}

/** 混出成品的 [from, from + n) 格。有任何一段的聲音還沒讀到就回 null。clips 依 out 排。 */
export function renderMix(clips: readonly MixClip[], from: number, n: number, read: ReadPcm): Mixed | null {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  let bl: Float32Array | null = null;
  let br: Float32Array | null = null;
  let ready = true;
  for (const c of clips) {
    if (c.out >= from + n) break;
    const a = Math.max(from, c.out);
    const b = Math.min(from + n, c.out + c.len);
    if (b <= a) continue;
    bl ??= new Float32Array(n);
    br ??= new Float32Array(n);
    const m = b - a;
    const k0 = a - c.out;
    // 缺了也把其他的問完：讀取的人會記下要補哪些，一次補齊
    if (!read(c.path, c.src + k0, m, bl, br)) {
      ready = false;
      continue;
    }
    const at = a - from;
    if (flat(c, k0, k0 + m)) {
      const g = gainAt(c, k0);
      for (let i = 0; i < m; i++) {
        l[at + i] += bl[i] * g;
        r[at + i] += br[i] * g;
      }
    } else {
      for (let i = 0; i < m; i++) {
        const g = gainAt(c, k0 + i);
        l[at + i] += bl[i] * g;
        r[at + i] += br[i] * g;
      }
    }
  }
  return ready ? { l, r } : null;
}
