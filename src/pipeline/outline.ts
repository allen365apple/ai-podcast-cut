// 最後更新：2026-12-28 21:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：還沒塗過顏色的，分析完自動照章節切開上色
// 分析章節：把整份逐字稿交給 AI，要回大段與小重點。
import { api, errMessage } from "../api";
import { outputLanguageLine } from "../analysis/lang";
import { basisOf, normalizeOutline, OUTLINE_SCHEMA, OUTLINE_SYSTEM, outlinePrompt, transcriptKey } from "../analysis/outline";
import { aiOutputLanguage, t } from "../i18n";
import { useEdits } from "../store/edits";
import { newJobId, useJobs } from "../store/jobs";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { agentBackend, aiState, primaryModel, useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { toast } from "../ui";
import { chapterize } from "./chapterize";

/** 一集 90 分鐘實測約一分鐘；慢的模型給足時間，不要讀到一半被砍掉。 */
/** 推理強度開到最高，一集可能要十幾分鐘。 */
const TIMEOUT_MS = 1_800_000;

const running = new Set<string>();

/** 確定沒有 AI 可以用（沒裝或沒登入）。還沒查完不算。 */
function noAi(): boolean {
  const st = aiState(agentBackend(), useSettings.getState());
  return st === "missing" || st === "login" || st === "unset";
}

/**
 * 分析一次。同一個檔案同時只跑一份；失敗不自動重試，讀完整集是要花使用者額度的。
 *
 * `auto` = 逐字稿剛準備好時自己跑的那一次：沒有 AI 就安靜跳過，失敗也只留在面板上。
 * `free` = 不看使用者塗的顏色，AI 自己從頭分；結果另外存，照顏色分的那份留著。
 */
export async function runOutline(mediaId: string, opts: { auto?: boolean; free?: boolean } = {}): Promise<void> {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr?.sentences.length || running.has(mediaId)) return;
  // 同一份逐字稿已經分過就不再自動重分：花額度，邊界也會跟已經剪掉的對不上
  if (opts.auto && (noAi() || outlineOf(mediaId))) return;
  running.add(mediaId);
  const id = newJobId();
  const { upsert } = useJobs.getState();
  let canceled = false;
  upsert({ id, kind: "outline", mediaId, step: t("AI 正在讀逐字稿"), pct: null, status: "running", cancel: () => void ((canceled = true), running.delete(mediaId)) });
  try {
    const lang = outputLanguageLine(aiOutputLanguage(tr.language));
    const painted = useEdits.getState().sections[mediaId] ?? [];
    // 沒塗顏色的時候本來就是 AI 自己分，存在原本的位置
    const free = !!opts.free && painted.length > 0;
    const sections = free ? [] : painted;
    const raw = await api.claudeStructured(outlinePrompt(tr, lang, sections), OUTLINE_SCHEMA, primaryModel(), OUTLINE_SYSTEM, TIMEOUT_MS, agentBackend());
    if (canceled) return;
    const now = useTranscript.getState().byMedia[mediaId];
    // 等的時候逐字稿被換掉了：句子編號對不上，這份不能用
    if (!now || transcriptKey(now) !== transcriptKey(tr)) {
      upsert({ id, status: "canceled", endedAt: Date.now() });
      running.delete(mediaId);
      // 換上的那一份還沒有人讀過，接著讀它。記號交給它，收尾時別拿掉
      canceled = true;
      return runOutline(mediaId, opts);
    }
    const outline = normalizeOutline(raw, now, { basis: basisOf(sections, now) });
    if (!outline) throw new Error(t("AI 沒有分出章節，再試一次"));
    const store = useOutline.getState();
    if (free) store.setFree(mediaId, outline);
    else {
      // 照顏色重分之前，原本 AI 自己分的那份先留到旁邊，之後還切得回去看
      const old = outlineOf(mediaId);
      if (outline.basis && old && !old.basis && !freeOutlineOf(mediaId)) store.setFree(mediaId, old);
      store.set(mediaId, outline);
      // 還沒塗過顏色：分好就直接照章節切開、上色，不用自己一段一段塗
      if (!useEdits.getState().sections[mediaId]?.length) {
        const n = chapterize(mediaId, outline);
        if (n) toast.success(t("照章節切成 {n} 段、上好顏色了", { n }));
      }
    }
    upsert({ id, status: "done", step: t("完成"), pct: 100, endedAt: Date.now() });
  } catch (e) {
    if (canceled) return;
    const error = errMessage(e);
    upsert({ id, status: "error", step: t("失敗"), error, endedAt: Date.now() });
    if (!opts.auto) toast.error(error);
  } finally {
    if (!canceled) running.delete(mediaId);
  }
}
