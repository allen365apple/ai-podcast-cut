// 最後更新：2027-01-02 04:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接上的那一段錄音，逐字稿也照詞表改
// 照詞表改逐字稿：剛辨識好的自動改；已經開著的由使用者在「詞表檢查」按了才改。
import { create } from "zustand";
import { applyFixes, findFixes, fromSettings, tally, type Entry, type Fix, type Tally } from "../analysis/glossary";
import type { Transcript } from "../analysis/types";
import { t } from "../i18n";
import { openDialog } from "../store/dialogs";
import { useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { useUi as useToasts } from "../ui";

/** 最近一次照詞表改了什麼。改字不進復原紀錄，所以留著改之前的那一份，讓「改回去」做得到（只在記憶體裡）。 */
interface Run {
  before: Transcript;
  after: Transcript;
  changes: Tally[];
  count: number;
}

export const useGlossaryRun = create<{ runs: Record<string, Run>; put: (mediaId: string, run: Run | null) => void }>((set) => ({
  runs: {},
  put: (mediaId, run) =>
    set((s) => {
      const runs = { ...s.runs };
      if (run) runs[mediaId] = run;
      else delete runs[mediaId];
      return { runs };
    }),
}));

export function glossary(): Entry[] {
  const s = useSettings.getState().s;
  return fromSettings(s.hotwords, s.corrections);
}

/**
 * 剛辨識好（或剛匯入、剛從這台電腦載入）的逐字稿：不用看上下文的錯字直接改掉。
 * 回改好的那一份，還有幾處要人看（要看上下文的、字數塞不進去的）。
 */
export function fixFresh(mediaId: string, tr: Transcript): { transcript: Transcript; changed: number; asks: number } {
  const fixes = findFixes(tr, glossary());
  const sure = fixes.filter((f) => !f.ask && f.next);
  const r = applyFixes(tr, sure);
  useGlossaryRun.getState().put(mediaId, r.count ? { before: tr, after: r.transcript, changes: tally(sure), count: r.count } : null);
  return { transcript: r.transcript, changed: r.count, asks: fixes.length - sure.length };
}

/** 後來才接上的那一段：一樣照詞表改好。不記「改回去」，那記的是整份逐字稿。 */
export const fixPart = (tr: Transcript): Transcript => applyFixes(tr, findFixes(tr, glossary()).filter((f) => !f.ask && f.next)).transcript;

/** 辨識完跟使用者說一聲改了什麼；有要他看的就給一顆按鈕。 */
export function sayFixed(changed: number, asks: number): void {
  if (!changed && !asks) return;
  const text = changed && asks ? t("照詞表改了 {n} 處，另外 {m} 處要你看一下", { n: changed, m: asks }) : changed ? t("照詞表改了 {n} 處", { n: changed }) : t("詞表上有 {m} 處要你看一下", { m: asks });
  useToasts.getState().pushToast("success", text, { action: { label: t("看一下"), onClick: () => openDialog("glossaryCheck") }, ttlMs: 9000 });
}

/** 在開著的逐字稿上改這幾處（fixes 要是照現在這份逐字稿找出來的）。回改了幾處。 */
export function fixNow(mediaId: string, fixes: readonly Fix[]): number {
  const cur = useTranscript.getState().byMedia[mediaId];
  if (!cur) return 0;
  const r = applyFixes(cur, fixes);
  if (!r.count) return 0;
  useTranscript.getState().setTranscript(mediaId, r.transcript);
  useProject.getState().markDirty();
  const run = useGlossaryRun.getState().runs[mediaId];
  const done = tally(fixes.filter((f) => f.next));
  // 接在上一次後面的，併成同一次：「改回去」一次回到最早那一份
  useGlossaryRun.getState().put(mediaId, run && run.after === cur ? { before: run.before, after: r.transcript, changes: [...run.changes, ...done], count: run.count + r.count } : { before: cur, after: r.transcript, changes: done, count: r.count });
  return r.count;
}

/** 照詞表改的那一次能不能改回去：逐字稿在那之後沒有再被動過才行。 */
export function revertable(mediaId: string, cur: Transcript | undefined): Run | null {
  const run = useGlossaryRun.getState().runs[mediaId];
  return run && cur && run.after === cur ? run : null;
}

export function revertRun(mediaId: string): boolean {
  const run = revertable(mediaId, useTranscript.getState().byMedia[mediaId]);
  if (!run) return false;
  useTranscript.getState().setTranscript(mediaId, run.before);
  useProject.getState().markDirty();
  useGlossaryRun.getState().put(mediaId, null);
  return true;
}
