// 最後更新：2027-01-02 04:46（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：教學怎麼開始、換課、跳過、收起來、結束
import { api } from "../api";
import { useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { isWeb } from "../web/env";
import { onLeave, practicing } from "./flag";
import { lessonOf, lessonsOf } from "./lessons";
import { bringHabits, enterPractice, leavePractice, resetPractice } from "./practice";
import { ack, mark, openGuide, useGuide, type Road } from "./progress";

const g = () => useGuide.getState();

// 練習到一半去開別的檔案：練習場收掉，不接回原本的專案
onLeave(async () => {
  await leavePractice(false);
  g().patch({ road: null, lesson: null });
});

/** 走一條路；已經做好的課直接打勾跳過。 */
export async function start(road: Road): Promise<void> {
  const marks = Object.fromEntries(Object.entries(g().marks).filter(([k]) => lessonOf(k)?.road !== road));
  g().patch({ marks, seen: true });
  const list = lessonsOf(road);
  for (const l of list) if (l.already?.()) mark(l.id, "done");
  const first = list.find((l) => !l.already?.());
  if (first) await go(first.id);
}

export async function go(id: string): Promise<void> {
  const l = lessonOf(id);
  if (!l) return;
  if (l.road === "practice") {
    if (!(await enterPractice())) return;
    resetPractice();
  } else await leavePractice();
  const { acks, marks } = g();
  // 從清單再做一次：之前打的勾、按過的「知道了」都不算
  const { [id]: _was, ...rest } = marks;
  g().patch({ acks: acks.filter((x) => !x.startsWith(`${id}.`)), marks: rest });
  l.start?.();
  g().enter(l.road, id);
}

/** 這一課結束，換下一課；後面都做完就是一條路走完。 */
export async function finishLesson(how: "done" | "skip"): Promise<void> {
  const { lesson, road } = g();
  if (!lesson || !road) return;
  mark(lesson, how);
  const list = lessonsOf(road);
  const rest = list.slice(list.findIndex((l) => l.id === lesson) + 1);
  for (const l of rest) {
    if (g().marks[l.id]) continue;
    if (l.already?.()) {
      mark(l.id, "done");
      continue;
    }
    return go(l.id);
  }
  g().patch({ road: null, lesson: null, screen: road === "first" ? "first-end" : "practice-end" });
}

/** 跳過：練習場和標了 skip 的只跳這一步，其他的跳整課。 */
export function skip(step: { id: string; skip?: boolean }, last: boolean): void {
  const l = lessonOf(g().lesson);
  if (!l) return;
  if (l.road === "practice") return last ? void finishLesson(g().step === 0 ? "skip" : "done") : g().patch({ step: g().step + 1 });
  if (step.skip) return ack(step.id);
  void finishLesson("skip");
}

/** 不做了。上面那顆膠囊也收掉，要再看從 ☰ 打開。 */
export async function endGuide(say = false): Promise<void> {
  await leavePractice();
  g().patch({ seen: true, road: null, lesson: null, folded: false, screen: say ? "where" : null });
}

/** 第一次打開剪輯台：沒有上次的專案、沒有開過檔、也沒有暫存檔，才自己跳出來。 */
export async function welcomeFirstTime(last: string | null): Promise<void> {
  // 練到一半關掉的：版面、字級先放回去
  if (!practicing()) bringHabits();
  if (!isWeb() || last || g().seen || g().road || g().screen) return;
  if (useSettings.getState().s.recent_projects.length || useProject.getState().media.length) return;
  const dir = (await api.appPaths()).config_dir;
  const [drafts] = await api.pathsExist([`${dir}/web-drafts`]);
  if (!drafts && !useProject.getState().media.length) openGuide();
}
