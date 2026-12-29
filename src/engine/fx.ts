// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：分軌的音檔套用主錄音的範圍效果
// 範圍效果（降噪、去爆音、等化…）的播放：效果是 ffmpeg 的濾鏡，沒辦法邊播邊算，
// 所以把套了效果的範圍切成 30 秒一塊，播到之前請後端對來源檔算好，讀聲音時換進去。
//
// 跟輸出差在哪：輸出是先剪好、調好片段音量才上濾鏡，這裡是直接處理來源。
// 等化、去嗡聲這類不看音量的濾鏡兩邊一樣；降噪、壓縮在調過音量的片段上會差一點。
// 反轉跟整段的長度有關，切成塊就不對，所以不在這裡處理，照舊輸出時才做。
import { api, errMessage } from "../api";
import { isRangeEffect, type AudioEffect } from "../analysis/effects";
import { FX_XF_FRAMES, fxRegionsToOut, type RenderRangeFx } from "../analysis/fx/regions";
import { create } from "zustand";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { FRAMES_PER_MS, SR } from "./mix";
import { preload, readPcm } from "./pcm";
import type { ReadPcm } from "./render";

/** 一塊多長。 */
export const FX_CHUNK = SR * 30;
/** 塊與塊、原聲與處理後之間交叉這麼長。 */
const XF = FX_XF_FRAMES;
/** 同時最多算幾塊。 */
const BUSY_MAX = 2;
/** 記得幾塊算好的在哪裡。 */
const SLOTS_MAX = 600;
/** 回音、殘響的尾巴會拖到下一塊：第二塊起往前多算一段（算完不播），尾巴才接得上。多算的長度 = 最長的延遲再多一點。 */
const LEAD_EXTRA_MS = 100;
/** 殘響最遠的那一下（毫秒，size = 1 時）；跟 src-tauri/src/fx.rs 的 Reverb 一樣。 */
const REVERB_LAST_MS = 157;
export function leadOf(chain: readonly RenderRangeFx[]): number {
  const ms = Math.max(0, ...chain.map((f) => (f.kind === "echo" ? f.delay_ms : f.kind === "reverb" ? REVERB_LAST_MS * f.size : 0)));
  return ms > 0 ? Math.ceil(ms + LEAD_EXTRA_MS) * FRAMES_PER_MS : 0;
}
/** 算不出來的塊，過這麼久再試一次。 */
const RETRY_MS = 30_000;

/** 來源檔上套了效果的一段（格）。 */
export interface LiveRegion {
  a: number;
  b: number;
  chain: RenderRangeFx[];
}

type Slot = { state: "wait" | "busy" } | { state: "failed"; at: number } | { state: "ready"; path: string; skip: number };


export interface FxDeps {
  read: ReadPcm;
  preload: (path: string, from: number, to: number) => void;
  regions: (path: string) => readonly LiveRegion[];
  /** 把來源檔的 [from, to) 格套上效果，回傳算好的檔案。 */
  render: (path: string, from: number, to: number, chain: RenderRangeFx[]) => Promise<string>;
  /** 算好一塊、或有一塊算不出來：播放器可以再試一次。 */
  wake: () => void;
  failed: (e: unknown) => void;
  busy?: (n: number) => void;
  now?: () => number;
}

export function makeFxReader(deps: FxDeps) {
  const slots = new Map<string, Slot>();
  const queue: (() => void)[] = [];
  let running = 0;

  const keyOf = (path: string, g: LiveRegion, k: number) => `${path}|${g.a}|${g.b}|${k}|${JSON.stringify(g.chain)}`;
  /** 第 k 塊：從哪到哪，以及要多算到哪（後面還有塊就多算一點，接縫才能交叉）。 */
  const span = (g: LiveRegion, k: number) => {
    const s = g.a + k * FX_CHUNK;
    const e = Math.min(g.b, s + FX_CHUNK);
    return { s, e, upTo: e < g.b ? e + XF : e, lead: k > 0 ? leadOf(g.chain) : 0 };
  };
  const now = deps.now ?? (() => performance.now());

  const next = () => {
    deps.busy?.(running + queue.length);
    // 最後要的先算：使用者剛跳過去的地方最急
    while (running < BUSY_MAX && queue.length) queue.pop()!();
  };

  function slotOf(path: string, g: LiveRegion, k: number): Slot {
    const key = keyOf(path, g, k);
    const hit = slots.get(key);
    if (hit && !(hit.state === "failed" && now() - hit.at > RETRY_MS)) return hit;
    const slot: Slot = { state: "wait" };
    slots.set(key, slot);
    for (const old of slots.keys()) {
      if (slots.size <= SLOTS_MAX) break;
      slots.delete(old);
    }
    const { s, upTo, lead } = span(g, k);
    queue.push(() => {
      running++;
      slots.set(key, { state: "busy" });
      deps
        .render(path, s - lead, upTo, g.chain)
        .then(
          (wet) => {
            slots.set(key, { state: "ready", path: wet, skip: lead });
            deps.preload(wet, lead, lead + upTo - s);
          },
          (e) => {
            slots.set(key, { state: "failed", at: now() });
            deps.failed(e);
          },
        )
        .finally(() => {
          running--;
          next();
          deps.wake();
        });
    });
    next();
    return slots.get(key)!;
  }

  /** 先把這一段會用到的塊算好、讀進來。 */
  function preloadFx(path: string, from: number, to: number): void {
    deps.preload(path, from, to);
    for (const g of deps.regions(path)) {
      if (g.b <= from || g.a >= to) continue;
      for (let k = Math.floor((Math.max(from, g.a) - g.a) / FX_CHUNK); g.a + k * FX_CHUNK < Math.min(to, g.b); k++) {
        const slot = slotOf(path, g, k);
        const { s, e } = span(g, k);
        if (slot.state === "ready") deps.preload(slot.path, slot.skip + Math.max(0, from - s), slot.skip + Math.min(e, to) - s);
      }
    }
  }

  const readFx: ReadPcm = (path, at, n, l, r) => {
    let ready = deps.read(path, at, n, l, r);
    const regs = deps.regions(path);
    for (const g of regs) {
      if (g.b <= at || g.a >= at + n) continue;
      const from = Math.max(at, g.a);
      const to = Math.min(at + n, g.b);
      // 兩段效果緊接著：直接換過去，中間不要露出原聲
      const fadeIn = !regs.some((x) => x.b === g.a);
      const fadeOut = !regs.some((x) => x.a === g.b);
      for (let k = Math.floor((from - g.a) / FX_CHUNK); g.a + k * FX_CHUNK < to; k++) {
        const { s, e } = span(g, k);
        const f0 = Math.max(from, s);
        const m = Math.min(to, e) - f0;
        const slot = slotOf(path, g, k);
        // 算不出來：這一塊照原本的播，不要整個停住
        if (slot.state === "failed") continue;
        const wl = new Float32Array(m);
        const wr = new Float32Array(m);
        if (slot.state !== "ready" || !deps.read(slot.path, slot.skip + f0 - s, m, wl, wr)) {
          ready = false;
          continue;
        }
        // 塊的開頭 10 毫秒跟上一塊多算的尾巴交叉；上一塊還沒算（剛跳到這裡）就直接接
        const j0 = f0 - s;
        if (k > 0 && j0 < XF) {
          const prev = slots.get(keyOf(path, g, k - 1));
          const c = Math.min(m, XF - j0);
          const pl = new Float32Array(c);
          const pr = new Float32Array(c);
          if (prev?.state === "ready" && deps.read(prev.path, prev.skip + FX_CHUNK + j0, c, pl, pr)) {
            for (let i = 0; i < c; i++) {
              const t = (j0 + i + 0.5) / XF;
              wl[i] = pl[i] + (wl[i] - pl[i]) * t;
              wr[i] = pr[i] + (wr[i] - pr[i]) * t;
            }
          }
        }
        for (let i = 0; i < m; i++) {
          const f = f0 + i;
          const o = f - at;
          const w = Math.min(1, fadeIn ? (f - g.a + 0.5) / XF : 1, fadeOut ? (g.b - f - 0.5) / XF : 1);
          if (w >= 1) {
            l[o] = wl[i];
            r[o] = wr[i];
          } else {
            l[o] += (wl[i] - l[o]) * w;
            r[o] += (wr[i] - r[o]) * w;
          }
        }
      }
    }
    return ready;
  };

  return { readFx, preloadFx };
}

// ---- 接上真的資料 ----

/** 有幾塊效果正在算（給畫面顯示「等一下」）。 */
export const useFxBusy = create<{ n: number }>(() => ({ n: 0 }));

const NONE: readonly LiveRegion[] = [];
const WHOLE = [{ id: 0, clipId: "", srcStartMs: 0, srcEndMs: Number.MAX_SAFE_INTEGER, outStartMs: 0, outEndMs: Number.MAX_SAFE_INTEGER }];
const memo = new Map<string, { list: readonly AudioEffect[]; regions: LiveRegion[] }>();

/** 播放時聽得到的效果：範圍濾波。反轉跟整段長度有關、變調切成塊接不起來，這兩個照舊輸出時才做。 */
export const playsLive = (e: Pick<AudioEffect, "kind">): boolean => isRangeEffect(e) && e.kind !== "reverse" && e.kind !== "pitch";

/** 效果清單 → 來源檔上的區段。重疊的地方會切開，各自帶一條排好順序的鏈。 */
export function liveRegions(list: readonly AudioEffect[]): LiveRegion[] {
  return fxRegionsToOut(list.filter(playsLive), WHOLE)
    .regions.map((g) => ({ a: Math.round(g.out_start_ms * FRAMES_PER_MS), b: Math.round(g.out_end_ms * FRAMES_PER_MS), chain: g.chain }))
    .filter((g) => g.chain.length > 0 && g.b > g.a);
}

/** 這個檔案的效果記在誰身上：分軌的檔案跟著主錄音（效果是套在「這一段時間」，每一條都要一樣）。 */
function ownerOf(path: string): string | null {
  const all = useProject.getState().media;
  const media = all.find((m) => m.path === path);
  if (!media) return null;
  const stems = useEdits.getState().stems;
  for (const id in stems) if (stems[id].list.some((x) => x.mediaId === media.id)) return id;
  return media.id;
}

function regionsOf(path: string): readonly LiveRegion[] {
  const owner = ownerOf(path);
  const media = owner ? { id: owner } : null;
  const list = media && useEdits.getState().effects[media.id];
  if (!media || !list?.length) return NONE;
  const hit = memo.get(media.id);
  if (hit?.list === list) return hit.regions;
  const regions = liveRegions(list);
  memo.set(media.id, { list, regions });
  return regions;
}

function hash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ s.charCodeAt(i), 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

let wake: () => void = () => {};
let failed: (e: unknown) => void = () => {};
/** 播放器登記：有新的一塊可以用了、或有一塊算不出來。 */
export function onFx(ready: () => void, fail: (e: string) => void): void {
  wake = ready;
  failed = (e) => fail(errMessage(e));
}

const live = makeFxReader({
  read: readPcm,
  preload,
  regions: regionsOf,
  render: async (path, from, to, chain) => {
    const media = useProject.getState().media.find((m) => m.path === path);
    const [startMs, endMs] = [from / FRAMES_PER_MS, to / FRAMES_PER_MS];
    const key = `live${hash(JSON.stringify([path, media?.fingerprint, from, to, chain]))}`;
    return (await api.fxPreview(path, media?.fingerprint || media?.id || "live", startMs, endMs, chain, key)).wet;
  },
  wake: () => wake(),
  failed: (e) => failed(e),
  busy: (n) => useFxBusy.getState().n !== n && useFxBusy.setState({ n }),
});

/** 讀聲音，套了效果的地方換成處理後的。 */
export const readFx = live.readFx;
export const preloadFx = live.preloadFx;
