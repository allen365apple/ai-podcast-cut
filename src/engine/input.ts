// 最後更新：2026-12-30 13:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：另外加的錄音也算有人在說話，配樂會跟著變小聲
// 混音要用的資料從 store 拿：每個音檔在哪裡、哪裡有人說話。
import type { Region } from "./duck";
import { mergeRegions, voiceOut } from "./duck";
import { mixOf, type MixClip, type MixInput } from "./mix";
import { derivedOf, timelineOf } from "../tracks/current";
import type { Derived } from "../tracks/derive";
import { endOf } from "../tracks/model";
import { zoneOf } from "../tracks/zones";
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

/** 錄音區裡主錄音以外的片段（成品時間）。有逐字稿就看哪裡在說話，沒有就整段都算。 */
function others(d: Derived): Region[] {
  return d.tl.tracks.flatMap((x) =>
    x.muted || zoneOf(x) !== "voice"
      ? []
      : x.clips.flatMap((c) => {
          if (c.muted || c.mediaId === d.mediaId) return [];
          const said = speech(c.mediaId);
          return said.length ? voiceOut(said, [{ srcStartMs: c.inMs, srcEndMs: c.outMs, outStartMs: c.startMs }]) : [{ startMs: c.startMs, endMs: endOf(c) }];
        }),
  );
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
    ...(ducked ? { voice: mergeRegions([...voiceOut(speech(mediaId), d.keeps), ...others(d)], 0) } : {}),
  };
}

/** 目前剪輯的混音清單。 */
export const mixFor = (mediaId: string, opts: { solo?: boolean } = {}): MixClip[] => mixOf(timelineOf(mediaId), mixInputOf(mediaId, undefined, opts));
