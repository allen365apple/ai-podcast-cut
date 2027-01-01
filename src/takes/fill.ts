// 最後更新：2027-01-02 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補辨識前面那一段時，上架台改過的章節名字跟著移
// 接上的那一段還沒有逐字稿：只辨識那一段，併進原本的逐字稿。原本改過的字、章節都不動。
import { listen } from "@tauri-apps/api/event";
import { api, errMessage, type SpeechEvent } from "../api";
import { normalizeTranscript, type ServerTranscript } from "../analysis/normalize";
import type { Transcript } from "../analysis/types";
import { t } from "../i18n";
import { fixPart } from "../pipeline/glossary";
import type { StoredAnalysis } from "../pipeline/persist";
import { useEdits } from "../store/edits";
import { newJobId, useJobs } from "../store/jobs";
import { useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { sizeText, useSpeech } from "../store/speech";
import { usePublish } from "../store/shownotes";
import { useTranscript } from "../store/transcript";
import { toast } from "../ui";
import { pendingOf, validOutline, type Pending } from "./join";
import { joinOutlines, joinTranscripts, moveTitles, partOf, sentencesIn, cutOutline } from "./shift";

/** 把這一段的逐字稿放進去：前後兩邊照舊，章節也跟著句子的編號移。 */
export function putPart(id: string, hole: Pending, part: Transcript | null): void {
  const was = useTranscript.getState().byMedia[id];
  if (!was) return;
  const total = was.durationMs;
  const sides = [
    { startMs: 0, endMs: hole.startMs },
    { startMs: hole.endMs, endMs: total },
  ];
  const pieces = [
    { t: partOf(was, sides[0]), at: 0, from: sentencesIn(was, sides[0]) },
    { t: part, at: hole.startMs, from: null },
    { t: partOf(was, sides[1]), at: hole.endMs, from: sentencesIn(was, sides[1]) },
  ];
  const next = joinTranscripts(pieces.flatMap((p) => (p.t ? [{ t: p.t, at: p.at }] : [])), total) ?? was;
  const o = useOutline.getState();
  const sections = useEdits.getState().sections[id] ?? [];
  const weave = (x: ReturnType<typeof validOutline>, fits: boolean) =>
    x && joinOutlines(pieces.map((p) => ({ parts: p.from ? cutOutline(x.parts, ...p.from) : null, n: p.t?.sentences.length ?? 0, title: t("接上的這一段") })), next, sections, { madeAt: x.madeAt, ...(x.basis ? { basis: x.basis } : {}) }, fits);
  const [main, free] = [weave(validOutline(o.byMedia[id], was), true), weave(validOutline(o.free[id], was), false)];
  useTranscript.getState().setTranscript(id, next);
  o.set(id, main);
  o.setFree(id, free);
  const desk = usePublish.getState().byMedia[id];
  if (desk && part?.sentences.length) usePublish.setState((s) => ({ byMedia: { ...s.byMedia, [id]: { ...desk, chapterTitles: moveTitles(desk.chapterTitles, part.sentences.length, sentencesIn(was, sides[0])[1]) } } }));
  const { pending: _was, ...rec } = (useProject.getState().analysis[id] ?? {}) as StoredAnalysis;
  const left = pendingOf(id).filter((p) => p.startMs !== hole.startMs || p.endMs !== hole.endMs);
  useProject.getState().setAnalysis(id, { ...rec, transcript: next, ...(left.length ? { pending: left } : {}) });
}

/** 一段一段辨識還沒有逐字稿的地方。 */
export async function fillTranscript(id: string): Promise<void> {
  const media = () => useProject.getState().media.find((m) => m.id === id);
  const first = media();
  if (!first || first.analysis === "analyzing" || !pendingOf(id).length) return;
  const job = newJobId();
  let stop = false;
  const jobs = useJobs.getState();
  const step = (label: string, pct: number | null = null) => jobs.upsert({ id: job, step: label, pct });
  jobs.upsert({ id: job, kind: "analyze", mediaId: id, step: t("準備音檔"), pct: null, status: "running", phase: "transcribe", cancel: () => ((stop = true), void api.mediaCancel(job).catch(() => {})) });
  useProject.getState().updateMedia(id, { analysis: "analyzing", error: undefined });
  const un = await listen<SpeechEvent>("local-asr", ({ payload: p }) => {
    if (p.job_id !== job || stop) return;
    if (p.event === "engine") step(t("安裝語音辨識（只有第一次）"));
    else if (p.event === "download") step(t("下載模型 {done} / {total}", { done: sizeText(p.done_mb ?? 0), total: sizeText(p.total_mb ?? 0) }), p.pct ?? null);
    else if (p.event === "progress") step(t("辨識中…"), p.pct ?? null);
  });
  try {
    let words = 0;
    for (const hole of pendingOf(id)) {
      step(t("準備音檔"));
      const clip = await api.mediaClip(first.path, first.fingerprint, hole.startMs, hole.endMs);
      if (stop) break;
      step(t("辨識中…"));
      const doc = (await api.localAsrTranscribe(job, clip)) as ServerTranscript;
      // 辨識的時候復原了、又接了別的：這一段對不上了
      if (stop || media()?.path !== first.path) break;
      const part = fixPart(normalizeTranscript(doc));
      words += part.words.length;
      putPart(id, hole, part.words.length ? part : null);
    }
    jobs.upsert({ id: job, status: stop ? "canceled" : "done", step: stop ? t("已取消") : t("完成"), ...(stop ? {} : { pct: 100, message: t("{n} 字", { n: words }) }), endedAt: Date.now() });
  } catch (e) {
    jobs.upsert({ id: job, status: stop ? "canceled" : "error", step: stop ? t("已取消") : t("失敗"), ...(stop ? {} : { error: errMessage(e) }), endedAt: Date.now() });
    if (!stop) toast.error(errMessage(e));
  } finally {
    un();
    void useSpeech.getState().refresh();
    useProject.getState().updateMedia(id, { analysis: useTranscript.getState().byMedia[id] ? "ready" : "none" });
  }
}
