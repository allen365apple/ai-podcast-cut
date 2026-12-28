// 最後更新：2026-12-29 02:34（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：重寫時把上一版和挑的標題一起給 AI；章節時間用逐字稿上真正的標記
// 只在使用者按了、確認過用哪個 AI 才跑（讀完整集要花他的額度）；失敗不自動重試。
import { api, errMessage } from "../api";
import { buildCues } from "../analysis/captions";
import { outputLanguageLine } from "../analysis/lang";
import { applySections } from "../analysis/outline";
import { assemble, chapterHints, hintTimes, landHints, normalizeShownotes, SHOWNOTES_SCHEMA, SHOWNOTES_SYSTEM, shownotesPrompt, teaserAtStart, timedTranscript, type ChapterHint } from "../analysis/shownotes";
import { aiOutputLanguage, t } from "../i18n";
import { choiceOf } from "../llm/models";
import { shownChapters } from "../store/chapters";
import { openDialog } from "../store/dialogs";
import { useEdits } from "../store/edits";
import { newJobId, useJobs } from "../store/jobs";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { agentBackend, aiName, primaryModel, useSettings } from "../store/settings";
import { packOrGeneric, publishOf, usePublish } from "../store/shownotes";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { useUi as useToasts } from "../ui";

/** 跟分析章節一樣：推理強度開到最高，一集可能要十幾分鐘。 */
const TIMEOUT_MS = 1_800_000;

const busy = (mediaId: string, on: boolean) => usePublish.setState((s) => ({ running: { ...s.running, [mediaId]: on } }));

/** 剪輯時分好的章節（面板上現在列的那一份），換成成品時間。沒分析過就是空的。 */
export function hintsOf(mediaId: string): ChapterHint[] {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr) return [];
  const main = outlineOf(mediaId);
  const painted = useEdits.getState().sections[mediaId] ?? [];
  const view = useOutline.getState().view[mediaId] ?? "color";
  const { parts } = shownChapters(main, freeOutlineOf(mediaId), painted, view, applySections(main, painted, tr));
  return chapterHints(parts, tr, derivedOf(mediaId).keeps);
}

function by(): string {
  const backend = agentBackend();
  const s = useSettings.getState();
  const { model } = choiceOf(backend, s.s, s.models[backend]);
  return [t(aiName(backend)), model?.name].filter(Boolean).join("・");
}

/** 寫一次。`feedback` = 對上一版的修改意見。同一個檔案同時只跑一份。 */
export async function runShownotes(mediaId: string, feedback = ""): Promise<void> {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr?.sentences.length || usePublish.getState().running[mediaId]) return;
  const push = useToasts.getState().pushToast;
  const { keeps } = derivedOf(mediaId);
  const found = hintsOf(mediaId);
  const timed = timedTranscript(buildCues({ words: tr.words, sentences: tr.sentences, keeps }), hintTimes(found));
  const hints = landHints(found, timed.forced);
  if (!timed.text) {
    push("error", t("剪完之後沒有留下任何一句話，沒有東西可以寫。"));
    return;
  }
  busy(mediaId, true);
  const id = newJobId();
  const { upsert } = useJobs.getState();
  let canceled = false;
  upsert({ id, kind: "shownotes", mediaId, step: t("AI 正在寫上架文案"), pct: null, status: "running", cancel: () => void ((canceled = true), busy(mediaId, false)) });
  try {
    const pack = packOrGeneric();
    const { meta, result: old, picked } = publishOf(mediaId);
    const who = by();
    const prompt = shownotesPrompt({ pack, meta, timed, feedback, languageLine: outputLanguageLine(aiOutputLanguage(tr.language)), teaser: !!teaserAtStart(keeps), hints, previous: old ? { result: old, picked } : null });
    const raw = await api.claudeStructured(prompt, SHOWNOTES_SCHEMA, primaryModel(), SHOWNOTES_SYSTEM, TIMEOUT_MS, agentBackend());
    if (canceled) return;
    const draft = normalizeShownotes(raw);
    if (!draft) throw new Error(t("AI 回來的內容不完整（沒有標題或簡介），請再試一次。"));
    usePublish.getState().setResult(mediaId, assemble(draft, meta, pack, timed.marks, { by: who, say: t }));
    upsert({ id, status: "done", step: t("完成"), pct: 100, endedAt: Date.now() });
    push("success", t("上架文案寫好了"), { action: { label: t("看一下"), onClick: () => openDialog("publish") }, ttlMs: 9000 });
  } catch (e) {
    if (canceled) return;
    const error = errMessage(e);
    upsert({ id, status: "error", step: t("失敗"), error, endedAt: Date.now() });
    push("error", error);
  } finally {
    if (!canceled) busy(mediaId, false);
  }
}
