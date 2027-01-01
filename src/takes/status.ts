// 最後更新：2027-01-02 04:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：主要錄音現在由幾段接成、少了哪一段（畫面和新手教學用）
// 主要錄音現在由幾段接成、少了哪一段。從檔名看，所以復原、重新整理之後都還是對的。
import { create } from "zustand";
import { useProject } from "../store/project";
import { origin } from "./look";

/** 同一場，但中間少了第幾段。只對 path 這個主要錄音有效：它換了檔就不算了。 */
export interface Gap {
  path: string;
  /** 手上有幾段。 */
  parts: number;
  missing: number[];
}
interface Takes {
  /** 正在看檔案、等人選，或正在接。 */
  busy: boolean;
  gap: Gap | null;
}
export const useTakes = create<Takes>(() => ({ busy: false, gap: null }));

export interface TakeStatus {
  /** 還沒有錄音／只有一段／接好了／少一段。 */
  kind: "none" | "single" | "joined" | "missing";
  parts: number;
  missing: readonly number[];
  busy: boolean;
}

const NONE: readonly number[] = [];
export function statusOf(path: string | null | undefined, { busy, gap }: Takes): TakeStatus {
  if (!path) return { kind: "none", parts: 0, missing: NONE, busy };
  if (gap && gap.path === path) return { kind: "missing", parts: gap.parts, missing: gap.missing, busy };
  const parts = origin(path).names.length;
  return { kind: parts > 1 ? "joined" : "single", parts, missing: NONE, busy };
}

/** 引導畫面靠這個知道加錄音走到哪了。 */
export function useTakeStatus(): TakeStatus {
  const path = useProject((s) => s.media.find((m) => m.id === s.activeMediaId)?.path);
  const takes = useTakes();
  return statusOf(path, takes);
}
