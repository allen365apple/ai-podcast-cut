// 最後更新：2026-12-28 20:54（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：匯入別的軟體的剪接（選檔 → 對位 → 問一聲 → 換掉主軌的剪接，一筆復原）
// 匯入別的軟體的剪接：把 DaVinci、Premiere 剪到一半的進度接過來繼續剪。
// 只帶剪接點（哪幾段留著、順序）、淡化、XML 裡的片段音量。那邊的效果、EQ、壓縮器不帶：在這裡的「聲音」面板重設。
import { api, errMessage } from "../api";
import { t } from "../i18n";
import { selectActiveMedia, useProject } from "../store/project";
import { formatMs } from "../time";
import { editTimeline, timelineOf } from "../tracks/current";
import { mainOf } from "../tracks/model";
import { pickOpenFile, toast, uiConfirm } from "../ui";
import { ForeignError, readForeign, type ForeignSource } from "./foreign";
import { place, sourcesToMeasure, type Placed } from "./place";

const baseName = (p: string) => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);
const dirOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);
const parentOf = (dir: string) => dirOf(dir.slice(0, -1));

/**
 * 來源檔可能在哪：對方檔案裡寫的位置，或跟這份錄音、時間軸檔放在一起（換了電腦路徑就不一樣）。
 * 這份錄音如果是接分軌時拆出來的，它在「…分軌」資料夾裡，原始檔在上一層。
 */
export function whereToLook(s: ForeignSource, near: readonly string[]): string[] {
  const dirs = near.flatMap((p) => [dirOf(p), parentOf(dirOf(p))]).filter(Boolean);
  return [...new Set([...(s.path ? [s.path] : []), ...dirs.map((d) => d + s.name)])];
}

/** 量每個來源檔實際多長。找不到的不放進結果。 */
async function measure(sources: readonly ForeignSource[], near: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const s of sources) {
    const tries = whereToLook(s, near);
    const found = await api.pathsExist(tries).catch(() => tries.map(() => false));
    const path = tries.find((_, i) => found[i]);
    if (!path) continue;
    const ms = await api.mediaProbe(path).then((p) => p.duration_ms, () => 0);
    if (ms > 0) out[s.id] = ms;
  }
  return out;
}

/** 問使用者的那段話：要匯入什麼、會換掉什麼、哪些沒帶過來。 */
export function summary(name: string, p: Placed, sourceMs: number): string {
  const lines = [t("「{name}」有 {n} 段，剪完 {out}（剪掉 {cut}）。", { name, n: p.clips.length, out: formatMs(p.keptMs, { millis: false }), cut: formatMs(Math.max(0, sourceMs - p.keptMs), { millis: false }) }), t("主軌現在的剪接會換成這一份，可以復原。")];
  if (p.others) lines.push(t("・另外 {n} 條軌的剪法不一樣，沒有匯入", { n: p.others }));
  if (p.skipped) lines.push(t("・{n} 段沒有匯入（用的是別的檔案，或有變速）", { n: p.skipped }));
  if (p.gaps) lines.push(t("・中間有 {n} 個空白，匯入後前後會接起來", { n: p.gaps }));
  if (p.fades) lines.push(t("・{n} 個淡化照那邊的長度帶過來（其他接點這裡會自動淡接）", { n: p.fades }));
  if (p.lostFades) lines.push(t("・{n} 個淡化帶不過來（旁邊的片段沒有匯入，或頭尾沒有多的聲音可以疊）", { n: p.lostFades }));
  lines.push(t("・那邊的效果、EQ、壓縮器不會帶過來"));
  return lines.join("\n");
}

/** 選一個時間軸檔，把裡面的剪接套到現在這份錄音的主軌。 */
export async function importTimeline(): Promise<void> {
  const media = selectActiveMedia(useProject.getState());
  if (!media?.probe) return;
  const file = await pickOpenFile([{ name: t("時間軸檔（XML / DRT）"), extensions: ["xml", "drt"] }]);
  if (!file) return;
  try {
    const f = readForeign(await api.timelineFileRead(file), baseName(file).replace(/\.[^.]+$/, ""));
    const target = { mediaId: media.id, name: media.name, durationMs: media.probe.duration_ms };
    const lens = await measure(sourcesToMeasure(f, target), [media.path, file]);
    const placed = place(f, target, lens);
    if (!(await uiConfirm(summary(f.name, placed, target.durationMs), { title: t("匯入別的軟體的剪接"), confirmText: t("匯入") }))) return;
    // 問的時候使用者可能換了一集
    if (useProject.getState().activeMediaId !== media.id) return;
    const before = mainOf(timelineOf(media.id)).locked;
    if (before) return void toast.error(t("主軌鎖住了，先解鎖再匯入"));
    editTimeline(media.id, "匯入剪接", (tl) => ({ ...tl, tracks: tl.tracks.map((x, i) => (i === 0 ? { ...x, clips: placed.clips } : x)), removed: undefined }));
    toast.success(t("匯入了 {n} 段", { n: placed.clips.length }));
  } catch (e) {
    toast.error(e instanceof ForeignError ? t(e.message, e.args) : errMessage(e));
  }
}
