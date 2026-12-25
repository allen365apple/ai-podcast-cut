// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音面板
// 聲音設定 → 播放器與後端要的數字。設定變了就重量一次響度，總音量才會一直對著目標。
import { api, errMessage, type SoundJob, type SoundPlan } from "../api";
import { TRUE_PEAK_DBTP } from "../analysis/loudness/compliance";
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
import { packSound, type SoundSpec } from "./spec";

const active = () => useProject.getState().activeMediaId;
const specOf = (id: string): SoundSpec | null => useEdits.getState().sounds[id] ?? null;
/** 沒動過聲音的節目不限幅：聽到什麼就是什麼。 */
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
  const spec = specOf(mediaId);
  return { params: spec ? packSound(spec) : [], level: spec && useProject.getState().leveling ? levelOf(mediaId) : [] };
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

/** 播放器該怎麼處理聲音；照原音播回 null。 */
export function rackFor(mediaId: string): RackSettings | null {
  const spec = specOf(mediaId);
  if (!spec || !coreReady()) return null;
  const channels = channelsOf(mediaId);
  // 處理前：還是走同一條路，切換的時候才接得起來，響度計也看得到
  if (useSound.getState().dry) return { params: [], noise: [], gainDb: 0, ceilingDb: OPEN, channels, level: [] };
  const plan = planOf(mediaId);
  return { ...plan, noise: spec.denoise.on && spec.denoise.db > 0 ? noiseOf(mediaId) : [], gainDb: spec.gainDb ?? useSound.getState().fits[mediaId]?.gain_db ?? 0, ceilingDb: TRUE_PEAK_DBTP, channels };
}

// ---- 量響度 ----

let timer: ReturnType<typeof setTimeout> | undefined;
let round = 0;
/** 上次量的是哪一組，一樣就不用再量。 */
let measured = "";

/** 等 wait 毫秒沒有再變才量。 */
export function measureSoon(wait: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void measureNow(), wait);
}

async function measureNow(): Promise<void> {
  const id = active();
  if (!id || !useProject.getState().media.find((m) => m.id === id)?.probe) return;
  const spec = specOf(id);
  const job = jobOf(id);
  const ask = [job, targetOf(), spec ? spec.gainDb : 0] as const;
  const key = `${id}${JSON.stringify(ask)}`;
  if (key === measured) return;
  const mine = ++round;
  useSound.setState({ measuring: true });
  try {
    const fit = job.clips.length ? await api.soundMeasure(job, ask[1], spec ? TRUE_PEAK_DBTP : OPEN, ask[2]) : null;
    if (mine !== round) return;
    measured = key;
    useSound.setState((s) => {
      const fits = { ...s.fits };
      if (fit) fits[id] = fit;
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
    }),
    useProject.subscribe((s, p) => {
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
