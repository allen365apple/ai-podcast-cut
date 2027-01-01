// 最後更新：2027-01-02 05:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：正在挑配樂要放哪裡（時間軸先畫出放下去的樣子，還沒真的放）
import { create } from "zustand";
import type { CueSpot } from "../analysis/cueSpots";
import type { CueMusic } from "../tracks/cues";
import type { Derived } from "../tracks/derive";
import type { CueKind, Timeline } from "../tracks/model";

export interface CuePlacing {
  mediaId: string;
  kind: CueKind;
  spots: readonly CueSpot[];
  i: number;
  music: CueMusic;
  /** 開始挑的時候的時間軸：中途被別的動作改過就不挑了。 */
  from: Timeline;
  /** 這首配樂還沒放（或先拿掉）的樣子，每個位置都從這裡算。 */
  base: Timeline;
  /** 放在第 i 個位置的樣子。 */
  d: Derived;
  clip: string;
  /** 開始挑之前播放線在哪，取消就放回去。 */
  headMs: number;
  /** 為了這次才加進專案的音樂，取消就收掉。 */
  fresh: boolean;
}

export const useCuePlace = create<{ now: CuePlacing | null; busy: CueKind | null }>(() => ({ now: null, busy: null }));
