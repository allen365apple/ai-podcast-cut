// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音資料的快取
// 聲音資料的快取：一次跟後端拿 4 秒，要用的時候已經在記憶體裡。
import { api } from "../api";
import { SR } from "./mix";
import type { ReadPcm } from "./render";

const CHUNK = SR * 4;
/** 最多留幾塊（一塊 1.5 MB）。 */
const KEEP = 48;

const chunks = new Map<string, Float32Array>();
const pending = new Map<string, Promise<void>>();
const prepared = new Map<string, Promise<void>>();
let onReady: () => void = () => {};
let onFail: (e: unknown) => void = () => {};

/** 有新的一塊到了就叫 ready；讀不到就叫 fail。 */
export function onPcm(ready: () => void, fail: (e: unknown) => void): void {
  onReady = ready;
  onFail = fail;
}

/** 讓後端把這個檔案準備成可以隨便讀的樣子（48 kHz 的 WAV 不用等，其他格式要先解開一次）。 */
export function preparePcm(path: string): Promise<void> {
  let p = prepared.get(path);
  if (!p) {
    p = api.pcmPrepare(path).then(() => {});
    prepared.set(path, p);
    // 失敗了下次再試一次
    p.catch(() => prepared.delete(path));
  }
  return p;
}

const keyOf = (path: string, i: number) => `${i}|${path}`;

function load(path: string, i: number): Promise<void> {
  const key = keyOf(path, i);
  if (chunks.has(key)) return Promise.resolve();
  let p = pending.get(key);
  if (!p) {
    p = preparePcm(path)
      .then(() => api.pcmRead(path, i * CHUNK, CHUNK))
      .then((buf) => {
        chunks.set(key, new Float32Array(buf));
        for (const old of chunks.keys()) {
          if (chunks.size <= KEEP) break;
          chunks.delete(old);
        }
      })
      .finally(() => pending.delete(key));
    p.then(onReady, onFail);
    pending.set(key, p);
  }
  return p;
}

/** 先把這一段讀進來。 */
export function preload(path: string, from: number, to: number): void {
  for (let i = Math.max(0, Math.floor(from / CHUNK)); i * CHUNK < to; i++) void load(path, i).catch(() => {});
}

export const readPcm: ReadPcm = (path, at, n, l, r) => {
  let ready = true;
  for (let i = 0; i < n; ) {
    const f = at + i;
    if (f < 0) {
      const m = Math.min(n - i, -f);
      l.fill(0, i, i + m);
      r.fill(0, i, i + m);
      i += m;
      continue;
    }
    const c = Math.floor(f / CHUNK);
    const k = f - c * CHUNK;
    const m = Math.min(n - i, CHUNK - k);
    const key = keyOf(path, c);
    const buf = chunks.get(key);
    if (buf) {
      // 最近用過的排到後面，最久沒用的先丟
      chunks.delete(key);
      chunks.set(key, buf);
      for (let j = 0; j < m; j++) {
        l[i + j] = buf[(k + j) * 2];
        r[i + j] = buf[(k + j) * 2 + 1];
      }
    } else {
      ready = false;
      void load(path, c).catch(() => {});
    }
    i += m;
  }
  return ready;
};
