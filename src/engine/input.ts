// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：混音要用的檔案位置與說話區間
// 混音要用的資料從 store 拿：每個音檔在哪裡、哪裡有人說話。
import type { Region } from "./duck";
import { voiceOut } from "./duck";
import { mixOf, type MixClip, type MixInput } from "./mix";
import { derivedOf, timelineOf } from "../tracks/current";
import type { Derived } from "../tracks/derive";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";

/** 主錄音裡有人說話的地方（來源時間）。 */
function speech(mediaId: string): readonly Region[] {
  const tr = useTranscript.getState().byMedia[mediaId];
  return tr?.vad.length ? tr.vad : (tr?.words ?? []);
}

export function mixInputOf(mediaId: string, d: Derived = derivedOf(mediaId)): MixInput {
  const media = useProject.getState().media;
  const ducked = d.tl.tracks.some((t) => t.duck && !t.muted && t.clips.length);
  return {
    mediaId,
    source: (id) => {
      const m = media.find((x) => x.id === id);
      return m ? { path: m.path, durationMs: m.probe?.duration_ms ?? 0 } : null;
    },
    ...(ducked ? { voice: voiceOut(speech(mediaId), d.keeps) } : {}),
  };
}

/** 目前剪輯的混音清單。 */
export const mixFor = (mediaId: string): MixClip[] => mixOf(timelineOf(mediaId), mixInputOf(mediaId));
