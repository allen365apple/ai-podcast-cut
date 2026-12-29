// 最後更新：2026-12-29 17:15（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：存檔時把內容一起回傳，上傳用同一份
// 從各個 store 湊齊資料、整理成剪輯經驗、寫檔。整理本身是 report.ts 的純函式。
import { api } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf, sourceMs } from "../tracks/current";
import { buildNotes, type CutNotes } from "./report";
import { journalOf } from "./store";

const KEY = "aicut:cutNotes";

/** 上次有沒有勾「存下剪輯經驗」。每台電腦各自記。 */
export function readKeep(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberKeep(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // 存不了就下次再勾
  }
}

/** 這一集現在的剪輯經驗。沒有這個錄音回 null。 */
export function notesOf(mediaId: string, at: Date = new Date()): CutNotes | null {
  const p = useProject.getState();
  const media = p.media.find((m) => m.id === mediaId);
  if (!media) return null;
  const d = derivedOf(mediaId);
  return buildNotes({
    name: p.name ?? media.name.replace(/\.[^.]+$/, ""),
    mediaName: media.name,
    durationMs: sourceMs(mediaId),
    outMs: d.outMs,
    words: useTranscript.getState().byMedia[mediaId]?.words ?? [],
    cuts: d.cuts,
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
export async function saveNotes(mediaId: string, outPath: string): Promise<SavedNotes> {
  const notes = notesOf(mediaId);
  if (!notes) throw new Error("找不到這個錄音");
  const path = notesPath(outPath);
  const text = `${JSON.stringify(notes, null, 1)}\n`;
  await api.writeTextFile(path, text);
  return { notes, path, text };
}
