// 最後更新：2027-01-02 05:37（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：章節不多時，描述欄照剪輯時分好的那一份
// 只在使用者按了、確認過用哪個 AI 才跑（讀完整集要花他的額度）；失敗不自動重試。
import { api, errMessage } from "../api";
import { buildCues } from "../analysis/captions";
import { outputLanguageLine } from "../analysis/lang";
import { applySections } from "../analysis/outline";
import { findFixes, tally } from "../analysis/glossary";
import { assemble, chapterHints, chapterLines, CHAPTERS_AS_IS, polishedLines, hintTimes, landHints, namesUsed, normalizeShownotes, SHOWNOTES_SCHEMA, SHOWNOTES_SYSTEM, shownotesPrompt, teaserAtStart, teaserWords, timedTranscript, titledHints, withEpisode, type ChapterHint, type Suspect, type Timed } from "../analysis/shownotes";
import { aiOutputLanguage, t } from "../i18n";
import { choiceOf } from "../llm/models";
import { shownChapters } from "../store/chapters";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { newJobId, useJobs } from "../store/jobs";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { agentBackend, aiName, primaryModel, useSettings } from "../store/settings";
import { packOrGeneric, publishOf, usePublish } from "../store/shownotes";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { span, type Keep } from "../tracks/derive";
import { useUi as useToasts } from "../ui";
import { glossary } from "./glossary";

/** 跟分析章節一樣：推理強度開到最高，一集可能要十幾分鐘。 */
const TIMEOUT_MS = 1_800_000;

const busy = (mediaId: string, on: boolean) => usePublish.setState((s) => ({ running: { ...s.running, [mediaId]: on } }));

/** 這一集是哪一段：照最近一次輸出的範圍，沒有就是整條時間軸。時間從那一段的開頭算起，才對得上成品檔。 */
function episodeOf(mediaId: string): { keeps: Keep[]; outMs: number } {
  const { from, to, keeps } = span(derivedOf(mediaId), publishOf(mediaId).output?.range);
  return { keeps, outMs: Math.max(0, to - from) };
}

/** 剪輯時分好的章節（面板上現在列的那一份），換成成品時間。沒分析過就是空的。 */
function hintsOf(mediaId: string, keeps: Keep[]): ChapterHint[] {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr) return [];
  const main = outlineOf(mediaId);
  const painted = useEdits.getState().sections[mediaId] ?? [];
  const view = useOutline.getState().view[mediaId] ?? "color";
  const { parts } = shownChapters(main, freeOutlineOf(mediaId), painted, view, applySections(main, painted, tr));
  return chapterHints(parts, tr, keeps);
}

const SUSPECTS_MAX = 40;

/** 剪輯台手上、上架用得到的東西。畫面上列的和交給 AI 的是同一份。 */
export interface Handoff {
  timed: Timed;
  /** 章節，時間已經對到逐字稿上的標記。標題是剪輯台原本的（上架台改的另外套）。 */
  hints: ChapterHint[];
  /** 開頭的精華：到成品的哪裡結束、說了什麼。沒有精華是 null。 */
  teaser: { endMs: number; text: string } | null;
  /** 詞表上、這一集出現過的正確寫法。 */
  names: string[];
  /** 照詞表看可能聽錯、還留在成品裡的寫法。 */
  suspects: Suspect[];
  /** 這一集現在多長。 */
  outMs: number;
}

/** 沒有逐字稿回 null。只讀不寫；整集算一次大約幾十毫秒。 */
export function handoffOf(mediaId: string): Handoff | null {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr?.sentences.length) return null;
  const { keeps, outMs } = episodeOf(mediaId);
  const cues = buildCues({ words: tr.words, sentences: tr.sentences, keeps });
  const found = hintsOf(mediaId, keeps);
  const timed = timedTranscript(cues, hintTimes(found));
  const head = teaserAtStart(keeps);
  const words = glossary();
  // 被剪掉的那幾句不用管
  const kept = (ms: number) => keeps.some((k) => ms >= k.srcStartMs && ms < k.srcEndMs);
  return {
    timed,
    hints: landHints(found, timed.forced),
    teaser: head ? { endMs: head.endMs, text: teaserWords(cues, head.endMs) } : null,
    names: namesUsed(cues.map((c) => c.text).join(" "), words.map((e) => e.right)),
    suspects: words.length ? tally(findFixes(tr, words).filter((f) => kept(f.startMs))).slice(0, SUSPECTS_MAX) : [],
    outMs,
  };
}

const nameOf = (mediaId: string): string => useProject.getState().media.find((m) => m.id === mediaId)?.name ?? "";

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
  const hand = handoffOf(mediaId);
  if (!hand) return;
  const { timed } = hand;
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
    const { meta: typed, result: old, picked, chapterTitles } = publishOf(mediaId);
    // 沒填集數就用檔名認出來的；封面上的集數也跟著這個
    const meta = withEpisode(typed, nameOf(mediaId));
    const who = by();
    const prompt = shownotesPrompt({
      pack,
      meta,
      timed,
      feedback,
      languageLine: outputLanguageLine(aiOutputLanguage(tr.language)),
      teaser: !!hand.teaser,
      teaserText: hand.teaser?.text ?? "",
      hints: titledHints(hand.hints, chapterTitles),
      names: hand.names,
      suspects: hand.suspects,
      previous: old ? { result: old, picked } : null,
    });
    const raw = await api.claudeStructured(prompt, SHOWNOTES_SCHEMA, primaryModel(), SHOWNOTES_SYSTEM, TIMEOUT_MS, agentBackend());
    if (canceled) return;
    const draft = normalizeShownotes(raw);
    if (!draft) throw new Error(t("AI 回來的內容不完整（沒有標題或簡介），請再試一次。"));
    // AI 有時候還是會少寫一段、多寫一段：不多的時候段數和時間以剪輯台的為準
    if (hand.hints.length && hand.hints.length <= CHAPTERS_AS_IS) {
      const lines = chapterLines(hand.hints, { titles: chapterTitles, first: hand.teaser ? pack.teaser : pack.plain, start: hand.teaser ? t("精華片段") : t("開場") });
      draft.chapters = polishedLines(lines, draft.chapters, chapterTitles);
    }
    usePublish.getState().setResult(mediaId, assemble(draft, meta, pack, timed.marks, { by: who, say: t }));
    upsert({ id, status: "done", step: t("完成"), pct: 100, endedAt: Date.now() });
    push("success", t("上架文案寫好了"));
  } catch (e) {
    if (canceled) return;
    const error = errMessage(e);
    upsert({ id, status: "error", step: t("失敗"), error, endedAt: Date.now() });
    push("error", error);
  } finally {
    if (!canceled) busy(mediaId, false);
  }
}
