// 最後更新：2026-12-30 14:06（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：輸出時在成品旁邊存一份字幕檔
// 時間照這一次輸出的成品算：只輸出入點到出點，就只有那一段、從 0 開始。
import type { CutRange } from "../analysis/cuts";
import { buildCues, toSrt } from "../analysis/captions";
import { api } from "../api";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { span } from "../tracks/derive";

const KEY = "aicut:srt";
/** 自己存過的字幕檔：再輸出一次可以蓋掉；別人放的不行。 */
const MINE = "aicut:srtMine";
const MINE_MAX = 100;

/** 上次有沒有勾「一起輸出字幕檔」。沒選過就是要。 */
export function readSrt(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

export function rememberSrt(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // 存不了就下次再勾
  }
}

function mine(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(MINE) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 這一次輸出的字幕（SRT 的內容）。這一段沒有人說話是空字串；沒有逐字稿是 null。 */
export function srtOf(mediaId: string, range: CutRange | null): string | null {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr?.words.length) return null;
  return toSrt(buildCues({ words: tr.words, sentences: tr.sentences, keeps: span(derivedOf(mediaId), range).keeps }));
}

/**
 * 存在哪裡：成品旁邊、同一個名字（a.mp3 → a.srt）。
 * 那裡已經有一份不是我們存的（例如錄音原本的字幕），就換個名字，不蓋掉它。
 */
export async function srtPath(outPath: string): Promise<string> {
  const base = outPath.replace(/\.[^./\\]+$/, "");
  const names = [base, `${base}_字幕`, ...Array.from({ length: 8 }, (_, i) => `${base}_字幕${i + 2}`)].map((x) => `${x}.srt`);
  const there = await api.pathsExist(names);
  const own = new Set(mine());
  // 專案裡用著的檔案再怎樣都不碰
  const used = new Set(useProject.getState().media.map((m) => m.path.toLowerCase()));
  const free = names.find((p, i) => !used.has(p.toLowerCase()) && (!there[i] || own.has(p)));
  if (!free) throw new Error("no free name");
  return free;
}

/** 存好回傳存在哪裡。 */
export async function saveSrt(outPath: string, text: string): Promise<string> {
  const path = await srtPath(outPath);
  await api.writeTextFile(path, text);
  try {
    localStorage.setItem(MINE, JSON.stringify([...mine().filter((p) => p !== path), path].slice(-MINE_MAX)));
  } catch {
    // 記不住的話，下次會另外存一個名字，不會蓋錯
  }
  return path;
}
