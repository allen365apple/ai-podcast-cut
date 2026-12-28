// 最後更新：2026-12-29 07:42（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：AI 對話被別的分頁蓋住時，按一下是翻到前面
// 工具列右上角的機器人：開關最右邊的 AI 對話窗格。小圓點是現在選的 AI 能不能用。
// 選哪一家、哪個模型在窗格的輸入框下面（assistant/AiPanel.tsx）。
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { aiLabel, choiceOf, EFFORT_LABEL } from "../llm/models";
import { aiName, aiState, isApiBackend, useSettings } from "../store/settings";
import { flipPanel, useDock } from "../store/dock";
import { useUi } from "../store/ui";
import { Icon } from "../ui/index";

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
  const { model, effort } = choiceOf(backend, s, live);
  const api = isApiBackend(backend);
  return (
    <button
      type="button"
      onClick={() => flipPanel("ai", on, useUi.getState().setAiOpen)}
      aria-pressed={open}
      aria-label={t("AI 對話")}
      title={`${t("AI 對話")}\n${t("跟你接的 AI 聊這一集，或請它動手剪")}\n${aiLabel(t(aiName(backend)), api ? null : model?.name, effort ? t(EFFORT_LABEL[effort] ?? effort) : null)}`}
      className={`relative grid h-9 w-9 shrink-0 place-items-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${open ? "bg-fg/10 text-fg" : "text-fg/65 hover:bg-fg/10 hover:text-fg active:bg-fg/[0.14]"}`}
      data-testid="ai-toggle"
    >
      <Icon icon={Bot} size={18} />
      <span className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${DOT[state]}`} aria-hidden />
    </button>
  );
}
