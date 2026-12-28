// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：分軌一改就重新量響度
// 聲音設定 → 播放器與後端要的數字。設定變了就重量一次響度，總音量才會一直對著目標。
import { api, errMessage, type SoundFit, type SoundJob, type SoundPlan } from "../api";
import { levelCurve, planLevels } from "../analysis/loudness/plan";
import { mixFor } from "../engine/input";
import type { LocalAnalysis } from "../analysis/peaks";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import type { Derived } from "../tracks/derive";
import { coreReady, loadCore, type LevelPoint, type RackSettings } from "./rack";
import { outlook, packSound, START, type SoundSpec } from "./spec";

const active = () => useProject.getState().activeMediaId;
/** 沒動過聲音的節目也照輸出的樣子播：逐段平衡、對準目標響度。 */
const specOf = (id: string): SoundSpec => useEdits.getState().sounds[id] ?? START;
/** 聽原音時不限幅。 */
const OPEN = 60;
export const defaultTarget = -16;
export const targetOf = () => useProject.getState().targetLufs || defaultTarget;

/** 成品幾聲道：跟著錄音。 */
export function channelsOf(mediaId: string): number {
  const ch = useProject.getState().media.find((m) => m.id === mediaId)?.probe?.audio?.channels ?? 1;
  return Math.max(1, Math.min(2, ch));
}

let last: { d: Derived; local: LocalAnalysis; vad: unknown; curve: LevelPoint[] } | null = null;
/** 逐段音量的曲線（成品時間）。算過的留著，拖滑桿時不用重算。 */
export function levelOf(mediaId: string): LevelPoint[] {
  const { byMedia, local: all } = useTranscript.getState();
  const local = all[mediaId];
  if (!local) return [];
  const d = derivedOf(mediaId);
  const vad = byMedia[mediaId]?.vad;
  if (last?.d !== d || last.local !== local || last.vad !== vad) last = { d, local, vad, curve: levelCurve(planLevels(d.keeps, vad ?? [], local), d.keeps) };
  return last.curve;
}

function planOf(mediaId: string): SoundPlan {
  return { params: packSound(specOf(mediaId)), level: useProject.getState().leveling ? levelOf(mediaId) : [] };
}

export const jobOf = (mediaId: string, sound: SoundPlan = planOf(mediaId)): SoundJob => ({ clips: mixFor(mediaId), channels: channelsOf(mediaId), sound });

// ---- 播放 ----

const noises = new Map<string, number[]>();
let changed: () => void = () => {};

function noiseOf(mediaId: string): readonly number[] {
  const path = useProject.getState().media.find((m) => m.id === mediaId)?.path;
  if (!path) return [];
  const ch = channelsOf(mediaId);
  const key = `${ch}|${path}`;
  const hit = noises.get(key);
  if (hit) return hit;
  noises.set(key, []);
  api.soundNoise(path, ch).then(
    (v) => {
      noises.set(key, v);
      changed();
    },
    // 量不到就邊播邊學，效果差一點而已；下次再試
    () => noises.delete(key),
  );
  return [];
}

/** 播放器該怎麼處理聲音；處理程式還沒載好回 null，先照原音播。 */
export function rackFor(mediaId: string): RackSettings | null {
  if (!coreReady()) return null;
  const spec = specOf(mediaId);
  const channels = channelsOf(mediaId);
  // 處理前：還是走同一條路，切換的時候才接得起來，響度計也看得到
  if (useSound.getState().dry) return { params: [], noise: [], gainDb: 0, ceilingDb: OPEN, channels, level: [] };
  const plan = planOf(mediaId);
  return { ...plan, noise: spec.denoise.on && spec.denoise.db > 0 ? noiseOf(mediaId) : [], gainDb: outlook(spec.gainDb, useSound.getState().fits[mediaId], targetOf()).gain, ceilingDb: spec.ceilingDb, channels };
}

// ---- 量響度 ----

let timer: ReturnType<typeof setTimeout> | undefined;
let round = 0;
/** 上次量的是哪一組，一樣就不用再量。 */
let measured = "";
/** 最近量過的幾組：按回「自動」、復原，數字馬上就是準的。 */
const known = new Map<string, SoundFit | null>();
const KEEP = 12;

/** 等 wait 毫秒沒有再變才量。 */
export function measureSoon(wait: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void measureNow(), wait);
}

async function measureNow(): Promise<void> {
  const id = active();
  if (!id || !useProject.getState().media.find((m) => m.id === id)?.probe) return;
  const job = jobOf(id);
  const ask = [job, targetOf(), specOf(id).gainDb, specOf(id).ceilingDb] as const;
  const key = `${id}${JSON.stringify(ask)}`;
  if (key === measured) {
    // 改了又改回來：手上的數字就是對的，還在量的那一次不要了，不然晚到會蓋掉
    round++;
    useSound.setState({ measuring: false });
    return;
  }
  const mine = ++round;
  const seen = known.get(key);
  if (seen === undefined) useSound.setState({ measuring: true });
  try {
    const fit = seen !== undefined ? seen : job.clips.length ? await api.soundMeasure(job, ask[1], ask[3], ask[2]) : null;
    known.delete(key);
    known.set(key, fit);
    if (known.size > KEEP) known.delete(known.keys().next().value!);
    if (mine !== round) return;
    measured = key;
    useSound.setState((s) => {
      const fits = { ...s.fits };
      if (fit) fits[id] = { ...fit, target: ask[1], auto: ask[2] === null };
      else delete fits[id];
      return { fits };
    });
    changed();
  } catch (e) {
    void api.clientLog(`[sound] measure: ${errMessage(e)}`).catch(() => {});
  } finally {
    if (mine === round) useSound.setState({ measuring: false });
  }
}

/** 接上設定的變化。retune 是「換一種處理，從同一個地方接著播」。 */
export function installSound(retune: () => void): () => void {
  changed = retune;
  loadCore().then(retune, (e) => useSound.setState({ broken: errMessage(e) }));
  measureSoon(0);
  const uns = [
    useEdits.subscribe((s, p) => {
      const id = active();
      if (!id) return;
      if (s.sounds[id] !== p.sounds[id]) {
        // 動了設定就是想聽處理後
        if (useSound.getState().dry) useSound.setState({ dry: false });
        retune();
        measureSoon(250);
      }
      // 剪了東西整集的響度會差一點點，不急
      if (s.timelines[id] !== p.timelines[id]) measureSoon(1500);
      // 開關某一條麥克風、調它的音量，整集多大聲就變了
      if (s.stems[id] !== p.stems[id]) measureSoon(600);
    }),
    useProject.subscribe((s, p) => {
      if (s.activeMediaId !== p.activeMediaId) useSound.setState({ dry: false });
      if (s.activeMediaId !== p.activeMediaId || s.media !== p.media) measureSoon(300);
      if (s.leveling !== p.leveling) retune();
      if (s.leveling !== p.leveling || s.targetLufs !== p.targetLufs) measureSoon(100);
    }),
    useTranscript.subscribe((s, p) => {
      const id = active();
      if (id && s.local[id] !== p.local[id]) {
        retune();
        measureSoon(300);
      }
    }),
    useSound.subscribe((s, p) => s.dry !== p.dry && retune()),
  ];
  return () => {
    clearTimeout(timer);
    round++;
    changed = () => {};
    uns.forEach((u) => u());
  };
}
