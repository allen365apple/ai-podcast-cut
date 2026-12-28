// 最後更新：2026-12-28 21:27（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：確認 AI 的視窗說明這次會做什麼
// 分析章節之前先確認用哪個 AI：讀完整集會用到使用者自己的額度，每次都讓他看一眼再開始。
// 中間就是工具列「選 AI」的那一份，在這裡換了之後到處都跟著換。
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { choiceOf, EFFORT_LABEL } from "../llm/models";
import { runOutline } from "../pipeline/outline";
import { useEdits } from "../store/edits";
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
  // 同一顆「分析」在三種情況做的事不一樣，開始之前講清楚
  const painted = useEdits((x) => (x.sections[mediaId]?.length ?? 0) > 0);
  const what = !painted
    ? t("AI 讀完整集，自己分成幾大段和小重點。分好會照章節把時間軸切開、每段上不同的顏色。")
    : free
      ? t("不看顏色，AI 自己從頭分一份。時間軸先不動，要用這一份再按旁邊的刷子。")
      : t("你分好的段落和顏色不動，AI 只補上名字和裡面的小重點。想讓 AI 重新分段，先切到「AI 自己分」。");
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
      <p className="border-b border-fg/10 px-5 py-2.5 text-xs leading-relaxed text-fg/65" data-testid="ai-pick-what">
        {what}
      </p>
      <AiBackendSettings />
    </Modal>
  );
}
