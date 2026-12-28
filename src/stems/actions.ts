// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：分軌的改名、音量、靜音、拿掉、改聽麥克風
// 分軌的操作：改名、音量、靜音、拿掉。都走剪輯的復原紀錄。
import { useEdits } from "../store/edits";
import { useSolo } from "../store/solo";
import { dropStems, emptyStems, MIX, patchLane, type Stems } from "./model";

const of = (mediaId: string): Stems | null => useEdits.getState().stems[mediaId] ?? null;

/** 改其中一條。merge 相同的連續幾次只算一筆復原（拉音量用）。 */
export function setLane(mediaId: string, laneId: string, patch: { name?: string; gainDb?: number; muted?: boolean }, label: string, merge?: string): void {
  const s = of(mediaId);
  if (s) useEdits.getState().commit(mediaId, label, { stems: patchLane(s, laneId, patch) }, false, merge);
}

/** 拿掉幾條（音檔本身不刪）。 */
export function removeLanes(mediaId: string, ids: readonly string[], label: string): void {
  const s = of(mediaId);
  if (!s || !ids.length) return;
  useEdits.getState().commit(mediaId, label, { stems: dropStems(s, ids) }, false);
  const solo = useSolo.getState();
  for (const id of ids) if (solo.ids[mediaId]?.includes(id)) solo.toggle(mediaId, id);
}

/** 空的聲道全部拿掉，回拿掉幾條。 */
export function dropEmptyLanes(mediaId: string): number {
  const ids = emptyStems(of(mediaId)).map((x) => x.id);
  removeLanes(mediaId, ids, "拿掉空的聲道");
  return ids.length;
}

/** 聽混音，還是聽各支麥克風：兩邊一起開，同一個人的聲音會疊兩次。 */
export function listenTo(mediaId: string, what: "mix" | "mics"): void {
  const s = of(mediaId);
  if (!s) return;
  let next = patchLane(s, MIX, { muted: what === "mics" });
  for (const x of s.list) next = patchLane(next, x.id, { muted: what === "mix" });
  useEdits.getState().commit(mediaId, what === "mix" ? "改聽混音" : "改聽麥克風", { stems: next }, false);
  useSolo.getState().clear(mediaId);
}
