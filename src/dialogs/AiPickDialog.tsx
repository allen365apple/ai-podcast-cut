// 最後更新：2026-12-28 21:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：分析章節前先確認用哪個 AI；辨識完不再自己接著分章節
// 分析章節之前先確認用哪個 AI：讀完整集會用到使用者自己的額度，每次都讓他看一眼再開始。
// 中間就是工具列「選 AI」的那一份，在這裡換了之後到處都跟著換。
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { choiceOf, EFFORT_LABEL } from "../llm/models";
import { runOutline } from "../pipeline/outline";
import { aiName, aiState, useSettings } from "../store/settings";
import { Button, Modal } from "../ui/index";
import AiBackendSettings from "./AiBackendSettings";

export default function AiPickDialog({ mediaId, free = false, onClose }: { mediaId: string; free?: boolean; onClose: () => void }) {
  const t = useT();
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const s = useSettings((x) => x.s);
  const live = useSettings((x) => x.models[backend]);
  const ready = useSettings((x) => aiState(backend, x) === "ready");
  const { model, effort } = choiceOf(backend, s, live);
  const picked = [t(aiName(backend)), model?.name, model && effort ? t(EFFORT_LABEL[effort] ?? effort) : null].filter(Boolean).join("・");
  const start = () => {
    onClose();
    void runOutline(mediaId, { free });
  };
  return (
    <Modal
      title={t("用哪個 AI 分析章節？")}
      icon={Bot}
      size="md"
      onClose={onClose}
      bodyClassName=""
      footer={
        <>
          <span className="mr-auto min-w-0 truncate text-xs text-fg/55" data-testid="ai-pick-choice" title={t("讀完整集大約一分鐘，推理越強越久\n會用到你自己的 AI 額度")}>
            {picked}
          </span>
          <Button onClick={onClose}>{t("取消")}</Button>
          <Button variant="primary" disabled={!ready} title={ready ? undefined : t("先在上面登入或設定好這個 AI")} onClick={start} data-testid="ai-pick-start">
            {t("開始分析")}
          </Button>
        </>
      }
    >
      <AiBackendSettings />
    </Modal>
  );
}
