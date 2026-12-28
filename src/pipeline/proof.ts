// 最後更新：2026-12-29 01:32（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：請 AI 校對——跑一次、把 AI 的清單留著給檢查視窗用
// 請 AI 校對這一集。只在使用者按了、確認過用哪個 AI 才跑（讀完整集要花他的額度）。
import { create } from "zustand";
import { api, errMessage } from "../api";
import { outputLanguageLine } from "../analysis/lang";
import { normalizeProof, PROOF_SCHEMA, PROOF_SYSTEM, proofPrompt, type Suggestion } from "../analysis/proof";
import { aiOutputLanguage, t } from "../i18n";
import { openDialog } from "../store/dialogs";
import { newJobId, useJobs } from "../store/jobs";
import { agentBackend, primaryModel } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { useUi as useToasts } from "../ui";
import { glossary } from "./glossary";

/** 跟分析章節一樣：推理強度開到最高，一集可能要十幾分鐘。 */
const TIMEOUT_MS = 1_800_000;

interface ProofStore {
  /** AI 上一次提的清單（還沒處理掉的）。只在記憶體裡，重開就沒有。 */
  lists: Record<string, Suggestion[]>;
  running: Record<string, boolean>;
  set: (mediaId: string, list: Suggestion[]) => void;
  drop: (mediaId: string, wrong: string) => void;
}

export const useProof = create<ProofStore>((set) => ({
  lists: {},
  running: {},
  set: (mediaId, list) => set((s) => ({ lists: { ...s.lists, [mediaId]: list } })),
  drop: (mediaId, wrong) => set((s) => ({ lists: { ...s.lists, [mediaId]: (s.lists[mediaId] ?? []).filter((x) => x.wrong !== wrong) } })),
}));

const busy = (mediaId: string, on: boolean) => useProof.setState((s) => ({ running: { ...s.running, [mediaId]: on } }));

/** 跑一次。同一個檔案同時只跑一份；失敗不自動重試。 */
export async function runProof(mediaId: string, note = ""): Promise<void> {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr?.sentences.length || useProof.getState().running[mediaId]) return;
  busy(mediaId, true);
  const id = newJobId();
  const { upsert } = useJobs.getState();
  let canceled = false;
  upsert({ id, kind: "proof", mediaId, step: t("AI 正在校對逐字稿"), pct: null, status: "running", cancel: () => void ((canceled = true), busy(mediaId, false)) });
  try {
    const lang = outputLanguageLine(aiOutputLanguage(tr.language));
    const raw = await api.claudeStructured(proofPrompt(tr, glossary(), lang, note), PROOF_SCHEMA, primaryModel(), PROOF_SYSTEM, TIMEOUT_MS, agentBackend());
    if (canceled) return;
    const list = normalizeProof(raw);
    useProof.getState().set(mediaId, list);
    upsert({ id, status: "done", step: t("完成"), pct: 100, endedAt: Date.now() });
    const push = useToasts.getState().pushToast;
    if (!list.length) push("info", t("AI 沒有找到明顯聽錯的字"));
    else push("success", t("AI 列了 {n} 個可能聽錯的寫法", { n: list.length }), { action: { label: t("看一下"), onClick: () => openDialog("glossaryCheck") }, ttlMs: 9000 });
  } catch (e) {
    if (canceled) return;
    const error = errMessage(e);
    upsert({ id, status: "error", step: t("失敗"), error, endedAt: Date.now() });
    useToasts.getState().pushToast("error", error);
  } finally {
    if (!canceled) busy(mediaId, false);
  }
}
