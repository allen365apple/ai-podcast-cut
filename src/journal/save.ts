// 最後更新：2026-12-30 16:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：能傳的預設勾起來，跟「只存在成品旁邊」分開記；只輸出一段時只算那一段
// 從各個 store 湊齊資料、整理成剪輯經驗、寫檔。整理本身是 report.ts 的純函式。
import type { CutRange } from "../analysis/cuts";
import { api } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf, sourceMs } from "../tracks/current";
import { buildNotes, type CutNotes } from "./report";
import { scopeOf } from "./scope";
import { journalOf } from "./store";

/** 兩件事分開記：這台電腦能傳就是「要不要傳」，不能傳是「要不要存」。 */
const keyOf = (canSend: boolean) => (canSend ? "aicut:sendNotes" : "aicut:cutNotes");

/**
 * 上次有沒有勾剪輯經驗。每台電腦各自記。
 * 能傳的預設勾起來（建議傳送）；以前預設不勾時留下的紀錄不算。不能傳的照舊，勾了才存。
 */
export function readKeep(canSend: boolean): boolean {
  try {
    const was = localStorage.getItem(keyOf(canSend));
    return canSend ? was !== "0" : was === "1";
  } catch {
    // 讀不到上次選什麼：說不定是不要傳，就不勾
    return false;
  }
}

export function rememberKeep(canSend: boolean, on: boolean): void {
  try {
    localStorage.setItem(keyOf(canSend), on ? "1" : "0");
  } catch {
    // 存不了就下次再勾
  }
}

/** 這一集現在的剪輯經驗。range：只輸出這一段（成品時間），外面的不算。沒有這個錄音回 null。 */
export function notesOf(mediaId: string, range: CutRange | null = null, at: Date = new Date()): CutNotes | null {
  const p = useProject.getState();
  const media = p.media.find((m) => m.id === mediaId);
  if (!media) return null;
  const words = useTranscript.getState().byMedia[mediaId]?.words ?? [];
  const { cuts, outside, outMs } = scopeOf(derivedOf(mediaId), words, range);
  return buildNotes({
    name: p.name ?? media.name.replace(/\.[^.]+$/, ""),
    mediaName: media.name,
    durationMs: sourceMs(mediaId),
    outMs,
    words,
    cuts,
    outside,
    sections: useEdits.getState().sections[mediaId] ?? [],
    journal: journalOf(mediaId),
    app: __APP_VERSION__,
    at: at.toISOString(),
  });
}

/** 成品旁邊、同一個名字：a.mp3 → a.剪輯經驗.json。 */
export const notesPath = (outPath: string): string => `${outPath.replace(/\.[^./\\]+$/, "")}.剪輯經驗.json`;

export interface SavedNotes {
  notes: CutNotes;
  path: string;
  /** 檔案的內容；上傳的就是同一份。 */
  text: string;
}

/** 整理並存檔。回傳內容與存在哪裡。 */
export async function saveNotes(mediaId: string, outPath: string, range: CutRange | null = null): Promise<SavedNotes> {
  const notes = notesOf(mediaId, range);
  if (!notes) throw new Error("找不到這個錄音");
  const path = notesPath(outPath);
  const text = `${JSON.stringify(notes, null, 1)}\n`;
  await api.writeTextFile(path, text);
  return { notes, path, text };
}
