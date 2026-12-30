// 最後更新：2026-12-31 01:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：圖示旁邊寫上「AI 助手」、收著的時候也是亮的，一眼找得到
// 工具列右上角的機器人：開關最右邊的 AI 對話窗格。小圓點是現在選的 AI 能不能用。
// 選哪一家、哪個模型在窗格的輸入框下面（assistant/AiPanel.tsx）。
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { aiLabel, choiceOf, EFFORT_LABEL } from "../llm/models";
import { aiName, aiState, isApiBackend, useSettings } from "../store/settings";
import { useChat } from "../store/chat";
import { flipPanel, useDock } from "../store/dock";
import { useUi } from "../store/ui";
import { Icon } from "../ui/index";
import { PANEL_OFF, PANEL_ON, PANEL_SWITCH } from "./toolbarStyle";

const DOT = { ready: "bg-success", login: "bg-warning", missing: "bg-danger", unset: "bg-danger", checking: "bg-fg/30" } as const;

export default function ModelMenu() {
  const t = useT();
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const state = useSettings((x) => aiState(backend, x));
  const s = useSettings((x) => x.s);
  const live = useSettings((x) => x.models[backend]);
  const on = useUi((x) => x.aiOpen);
  // 開著、但被同一欄別的分頁蓋住：不算亮著，按一下是翻到前面
  const open = useDock((x) => on && !x.back.includes("ai"));
  // 收起來的時候它還在回：小圓點閃著，才知道沒有停
  const busy = useChat((x) => !!x.running) && !open;
  const { model, effort } = choiceOf(backend, s, live);
  const api = isApiBackend(backend);
  return (
    <button
      type="button"
      onClick={() => flipPanel("ai", on, useUi.getState().setAiOpen)}
      aria-pressed={open}
      aria-label={t("AI 助手")}
      title={`${t("AI 助手")}\n${t("跟你接的 AI 聊這一集，或請它動手剪")}\n${aiLabel(t(aiName(backend)), api ? null : model?.name, effort ? t(EFFORT_LABEL[effort] ?? effort) : null)}`}
      className={`${PANEL_SWITCH} !w-auto px-2 ${open ? PANEL_ON : `${PANEL_OFF} !text-fg`}`}
      data-testid="ai-toggle"
      data-ai-entry
    >
      <span className="flex items-center gap-1 whitespace-nowrap text-[13px] font-medium" data-ai-face>
        <Icon icon={Bot} size={17} />
        <span data-ai-word>{t("AI 助手")}</span>
        <span className={`h-1.5 w-1.5 rounded-full ${DOT[state]} ${busy ? "animate-pulse" : ""}`} aria-hidden />
      </span>
    </button>
  );
}
