// 最後更新：2026-12-29 06:48（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：分軌裡只改其中一條的段落也帶進混音
// 混音要用的資料從 store 拿：每個音檔在哪裡、哪裡有人說話。
import type { Region } from "./duck";
import { voiceOut } from "./duck";
import { mixOf, type MixClip, type MixInput } from "./mix";
import { derivedOf, timelineOf } from "../tracks/current";
import type { Derived } from "../tracks/derive";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSolo } from "../store/solo";
import { audible, lanesOf } from "../stems/model";
import { useTranscript } from "../store/transcript";

/** 主錄音裡有人說話的地方（來源時間）。 */
function speech(mediaId: string): readonly Region[] {
  const tr = useTranscript.getState().byMedia[mediaId];
  return tr?.vad.length ? tr.vad : (tr?.words ?? []);
}

/** solo：照獨聽的按鈕來（播放用）。輸出、量響度不看獨聽，那只是用來聽的。 */
export function mixInputOf(mediaId: string, d: Derived = derivedOf(mediaId), opts: { solo?: boolean } = {}): MixInput {
  const media = useProject.getState().media;
  const stems = useEdits.getState().stems;
  const solo = opts.solo ? useSolo.getState().ids : {};
  const ducked = d.tl.tracks.some((t) => t.duck && !t.muted && t.clips.length);
  return {
    mediaId,
    source: (id) => {
      const m = media.find((x) => x.id === id);
      if (!m) return null;
      const lanes = lanesOf(id, stems[id]);
      const on = lanes.length ? audible(lanes, solo[id]).flatMap((l) => (media.find((x) => x.id === l.mediaId) ? [{ path: media.find((x) => x.id === l.mediaId)!.path, gainDb: l.gainDb, ...(l.patches.length ? { patches: l.patches } : {}) }] : [])) : null;
      return { path: m.path, durationMs: m.probe?.duration_ms ?? 0, ...(on ? { lanes: on } : {}) };
    },
    ...(ducked ? { voice: voiceOut(speech(mediaId), d.keeps) } : {}),
  };
}

/** 目前剪輯的混音清單。 */
export const mixFor = (mediaId: string, opts: { solo?: boolean } = {}): MixClip[] => mixOf(timelineOf(mediaId), mixInputOf(mediaId, undefined, opts));
