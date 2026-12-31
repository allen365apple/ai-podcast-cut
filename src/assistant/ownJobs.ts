// 最後更新：2026-12-31 03:25（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：記住哪些工作是 AI 開始的，它只能取消自己的
// 背景工作（語音辨識、加分軌）是誰開始的。只在記憶體裡：重新整理之後工作也不在了。
import { useJobs, type JobKind } from "../store/jobs";

const own = new Set<string>();
export const isOwnJob = (id: string): boolean => own.has(id);

/** 按下去會開始工作的選單指令，和它開始的是哪一種。 */
export const STARTS: Readonly<Record<string, JobKind>> = { "ai.analyze": "analyze", "file.importTranscript": "analyze", "file.addStems": "stems" };

/** AI 按了一個指令：到它跑完為止，新冒出來的那一種工作算 AI 的。視窗還開著、人還沒按確定時，工作還沒開始，所以要一路看著。 */
export function claim(kind: JobKind, run: () => unknown): unknown {
  const had = new Set(useJobs.getState().jobs.map((j) => j.id));
  const look = () => useJobs.getState().jobs.forEach((j) => j.kind === kind && !had.has(j.id) && own.add(j.id));
  const stop = useJobs.subscribe(look);
  let out: unknown;
  try {
    out = run();
  } catch (e) {
    stop();
    throw e;
  }
  if (out instanceof Promise) void out.then(stop, stop);
  else stop();
  return out;
}
