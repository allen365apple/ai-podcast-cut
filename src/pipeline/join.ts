// 最後更新：2026-12-29 17:22（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：接順時讓 AI 參考剪輯守則
// 接順：問 AI 這個接點前面停在哪、後面從哪接，直接套用（一筆 undo，按 ⌘Z 或再按一次就回去）。
import { api, errMessage } from "../api";
import { JOIN_SCHEMA, JOIN_SYSTEM, joinPrompt, joinSpot, normalizeJoin } from "../analysis/join";
import { outputLanguageLine } from "../analysis/lang";
import { aiOutputLanguage, t } from "../i18n";
import { newJobId, useJobs } from "../store/jobs";
import { useOutline } from "../store/outline";
import { agentBackend, primaryModel } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { applyJoin } from "../timeline/actions";
import { habits } from "../journal/guide";
import { noteJoin } from "../journal/store";
import { derivedOf } from "../tracks/current";
import { toast } from "../ui";

const TIMEOUT_MS = 600_000;

export async function runJoin(mediaId: string, cutId: string): Promise<void> {
  const { joining, setJoining } = useOutline.getState();
  const tr = useTranscript.getState().byMedia[mediaId];
  const cuts = () => derivedOf(mediaId).cuts;
  const find = () => cuts().find((c) => c.id === cutId);
  const cut = find();
  const spot = tr && cut ? joinSpot(tr, cuts(), cut) : null;
  if (!tr || !spot || joining.has(cutId)) return;
  setJoining(cutId, true);
  const id = newJobId();
  const { upsert } = useJobs.getState();
  let canceled = false;
  upsert({ id, kind: "join", mediaId, step: t("AI 在找接點"), pct: null, status: "running", cancel: () => void ((canceled = true), setJoining(cutId, false)) });
  try {
    const raw = await api.claudeStructured(joinPrompt(tr, spot, outputLanguageLine(aiOutputLanguage(tr.language)) + habits()), JOIN_SCHEMA, primaryModel(), JOIN_SYSTEM, TIMEOUT_MS, agentBackend());
    if (canceled) return;
    upsert({ id, status: "done", step: t("完成"), pct: 100, endedAt: Date.now() });
    const plan = normalizeJoin(raw, tr, spot);
    const now = find();
    if (!plan) return void toast.info(t("AI 找不到更好的接點"));
    // 等的時候又改了這一段：照舊的樣子套用會蓋掉剛剛的修改
    if (!now) return void toast.info(t("這一段剛剛改過，沒有套用"));
    // AI 當下的提議留一份：之後人再調，才比得出差在哪
    noteJoin(mediaId, now, plan.same ? now : plan.range, plan.reason);
    if (plan.same) return void toast.success(t("原本的接法就很順"));
    applyJoin(mediaId, now, plan);
    toast.success(plan.reason || t("接順了"));
  } catch (e) {
    if (canceled) return;
    const error = errMessage(e);
    upsert({ id, status: "error", step: t("失敗"), error, endedAt: Date.now() });
    toast.error(error);
  } finally {
    if (!canceled) setJoining(cutId, false);
  }
}
