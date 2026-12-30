// 最後更新：2026-12-31 06:04（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：少了多久不到 1 秒的寫到小數
import { findPauses, PAUSE_LIMITS, PAUSE_OVER_MS, PAUSE_TO_MS, pauseCut, pauseSrc, saidInside, tightenWords, type Pause } from "../analysis/pauses";
import { t as tr } from "../i18n";
import type { Transcript } from "../analysis/types";
import { keepable, useEdits, type Side } from "../store/edits";
import { useTranscript } from "../store/transcript";
import { useProject } from "../store/project";
import { formatDuration, formatLen } from "../time";
import { derivedOf, timelineOf } from "../tracks/current";
import { endOf, lenOf, type Timeline } from "../tracks/model";
import * as ops from "../tracks/ops";
import { change } from "./editTools";
import { bool, given, lengthLine, mergeSince, needMain, num, open, pastNow, ToolError, where, WHERE, type Args, type ToolOut, type ToolSpec } from "./kit";

/** 比這短的是音效：放在停頓裡多半是故意的，不縮。配樂鋪在下面沒關係，它會接著放。 */
const SFX_MS = 10_000;
/** 清單最多列幾個。 */
const LIST_MAX = 40;

/** 對話的卡片上寫出前幾處。 */
const SHOWN = 8;

const sec = (ms: number) => `${Number((ms / 1000).toFixed(1))} 秒`;

/** 那裡有別的錄音在講話，或特地放了音效。 */
const busy = (tl: Timeline, p: Pause) =>
  tl.tracks.slice(1).some((x) => !x.muted && x.clips.some((c) => !c.muted && c.startMs < p.endMs && endOf(c) > p.startMs && (x.kind === "voice" || lenOf(c) < SFX_MS)));

/**
 * 成品裡停了 overMs 以上的地方；said 是量起來很安靜、逐字稿上卻有一整句話的，可能是很小聲的話。
 * 主要錄音還沒分析完回 null。
 */
export function pausesOf(mediaId: string, overMs: number): { list: Pause[]; said: Pause[] } | null {
  const { local, byMedia } = useTranscript.getState();
  if (!local[mediaId]) return null;
  const tl = timelineOf(mediaId);
  const all = tl.tracks[0].muted ? [] : findPauses(tl.tracks[0].clips, (id) => local[id], overMs).filter((p) => !busy(tl, p));
  const said = all.filter((p) => saidInside(p, mediaId, byMedia[mediaId]));
  return { list: all.filter((p) => !said.includes(p)), said };
}

/** [第幾個, 原本從, 原本到, 改成從, 改成到]，只記有動到的。 */
type Moved = [number, number, number, number, number][];
interface Times {
  words: Moved;
  sentences: Moved;
}
type Span = { startMs: number; endMs: number };

/** 字的時間換過去、換回來。整份逐字稿很大，只記動到的那幾個字；中途換過逐字稿就不動。 */
function timeSide(mediaId: string, x: Times): Side {
  const turn = (back: boolean) => () => {
    const t = useTranscript.getState().byMedia[mediaId];
    if (!t) return;
    const at = (m: Moved[number]) => (back ? { was: [m[3], m[4]], to: [m[1], m[2]] } : { was: [m[1], m[2]], to: [m[3], m[4]] });
    const fits = (list: readonly Span[], ms: Moved) => ms.every((m) => list[m[0]]?.startMs === at(m).was[0] && list[m[0]].endMs === at(m).was[1]);
    if (!fits(t.words, x.words) || !fits(t.sentences, x.sentences)) return;
    const put = <T extends Span>(list: readonly T[], ms: Moved): T[] => {
      const next = [...list];
      for (const m of ms) next[m[0]] = { ...next[m[0]], startMs: at(m).to[0], endMs: at(m).to[1] };
      return next;
    };
    useTranscript.getState().setTranscript(mediaId, { ...t, words: put(t.words, x.words), sentences: put(t.sentences, x.sentences) });
  };
  return { undo: turn(true), redo: turn(false), keep: () => ({ kind: "word-times", data: x }) };
}
keepable("word-times", timeSide);

function retime(mediaId: string, was: Transcript, now: Transcript): void {
  const diff = (a: readonly Span[], b: readonly Span[]): Moved => a.flatMap((x, i) => (x === b[i] ? [] : [[i, x.startMs, x.endMs, b[i].startMs, b[i].endMs] as Moved[number]]));
  useTranscript.getState().setTranscript(mediaId, now);
  useEdits.getState().note(mediaId, "縮短停頓", timeSide(mediaId, { words: diff(was.words, now.words), sentences: diff(was.sentences, now.sentences) }));
}

const seconds = (args: Args, key: string, or: number, min: number): number => {
  const v = num(args[key], key);
  if (v === undefined) return or;
  if (v * 1000 < min) throw new ToolError(`${key} 最短是 ${min / 1000} 秒：再短就是正常講話的停頓和吸氣，剪掉會很趕。`);
  return Math.round(v * 1000);
};

function shortenPauses(mediaId: string, args: Args): ToolOut {
  const { tl, d } = open(mediaId);
  const over = seconds(args, "over_seconds", PAUSE_OVER_MS, PAUSE_LIMITS.over);
  const to = seconds(args, "to_seconds", Math.min(PAUSE_TO_MS, Math.round(over * 0.5)), PAUSE_LIMITS.to);
  if (to >= over) throw new ToolError("to_seconds 要比 over_seconds 短。");
  const all = pausesOf(mediaId, over);
  if (!all) throw new ToolError("這個錄音的波形還沒分析完，等一下再試。");
  const part = given(args.from) || given(args.start) || given(args.end) ? where(mediaId, args) : null;
  const near = (ps: Pause[]) => (part ? ps.filter((p) => part.runs.some((r) => p.startMs < r.endMs && p.endMs > r.startMs)) : ps);
  const [list, said] = [near(all.list), near(all.said)];
  const text = useTranscript.getState().byMedia[mediaId];
  const rule = `停 ${sec(over)}以上才算`;
  const whereSay = part ? part.say : "整集";
  const left = said.length ? `\n另外 ${said.length} 處很安靜，但逐字稿上那裡有一整句話，沒有算進去：${said.slice(0, 10).map((p) => formatDuration(p.startMs)).join("、")}。請他自己聽一下。` : "";
  const rows = (ps: readonly Pause[]) => ps.slice(0, LIST_MAX).map((p) => `${formatDuration(p.startMs)} 停了 ${sec(p.endMs - p.startMs)}`).join("\n") + (ps.length > LIST_MAX ? `\n…還有 ${ps.length - LIST_MAX} 處` : "");
  if (!list.length) {
    const next = over > 1000 ? pausesOf(mediaId, 1000)?.list.length : 0;
    const hint = next ? `停 1 秒以上的有 ${next} 處，可以問他要不要縮。` : "";
    if (bool(args.list_only)) return { label: tr("找太長的停頓：{n} 處", { n: 0 }), text: `${whereSay}沒有這麼長的停頓（${rule}）。${hint}${left}` };
    throw new ToolError(`${whereSay}沒有這麼長的停頓（${rule}）。${hint}${left}`);
  }
  if (bool(args.list_only)) return { label: tr("找太長的停頓：{n} 處", { n: list.length }), text: `${whereSay}有 ${list.length} 處停頓（${rule}），還沒有剪：\n${rows(list)}${left}` };

  needMain(tl);
  const cuts = list.flatMap((p) => {
    const cut = pauseCut(p, to);
    return cut ? [{ p, cut }] : [];
  });
  const before = pastNow();
  // 先收字的時間再剪：兩筆併成一筆，復原一次就都回去
  const gone = cuts.flatMap(({ p, cut }) =>
    pauseSrc(p, cut).flatMap((x) => {
      const quiet = p.parts.find((y) => y.mediaId === x.mediaId && y.startMs <= x.startMs && y.endMs >= x.endMs);
      return x.mediaId === mediaId && quiet ? [{ cut: x, quiet }] : [];
    }),
  );
  if (text) {
    const tight = tightenWords(text, gone);
    if (tight !== text) retime(mediaId, text, tight);
  }
  const main = tl.tracks[0].id;
  // 從後面往前剪，前面的時間才不會跑掉
  const now = change(mediaId, "縮短停頓", (x) => [...cuts].reverse().reduce((y, { cut }) => ops.cutOnTrack(y, main, cut.startMs, cut.endMs), x), "沒有變化。");
  mergeSince(before, "縮短停頓");
  useProject.getState().markDirty();
  const saved = d.outMs - now.outMs;
  return {
    edit: true,
    label: tr("縮短 {n} 處停頓（少了 {len}）：{at}", { n: cuts.length, len: formatLen(saved), at: cuts.slice(0, SHOWN).map((x) => formatDuration(x.p.startMs)).join("、") + (cuts.length > SHOWN ? "…" : "") }),
    text: `${whereSay}縮短了 ${cuts.length} 處停頓（${rule}），每一處都留 ${sec(to)}，總共少了 ${sec(saved)}。按一次復原就全部回去。剪之前的位置：\n${rows(cuts.map((x) => x.p))}${left}\n${lengthLine(derivedOf(mediaId))}`,
  };
}

const SEC = { type: "number", minimum: 0 } as const;

export const PAUSE_TOOL: ToolSpec = {
  name: "shorten_pauses",
  description: `把太長的停頓、空白一次縮短（一筆復原）。看的是剪完之後的聲音，程式量的，不用自己找。over_seconds 停多久以上才縮（不給是 ${PAUSE_OVER_MS / 1000} 秒），to_seconds 縮到多長（不給是 ${PAUSE_TO_MS / 1000} 秒，最短 ${PAUSE_LIMITS.to}）：使用者講了秒數就照他的。只留下停頓的頭尾，字的尾音和吸氣都不會切到；有音效或別的錄音在響的停頓不動。預設整集，只要某一段就給 from、to 或 start、end。list_only: true 只列出在哪裡、不剪。做完告訴他改了幾處、少了幾秒，和你用的秒數。`,
  inputSchema: { type: "object", properties: { over_seconds: SEC, to_seconds: SEC, list_only: { type: "boolean" }, ...WHERE }, additionalProperties: false },
  run: shortenPauses,
};
