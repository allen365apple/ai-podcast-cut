// 最後更新：2026-12-28 18:22（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：在時間軸上點一下也會關掉 AI 選單
// 工具列上選 AI 的小選單。內容跟設定畫面的「AI」是同一份。
import { useEffect, useRef } from "react";
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { aiName, aiState, useSettings } from "../store/settings";
import AiBackendSettings from "../dialogs/AiBackendSettings";
import { choiceOf, EFFORT_LABEL } from "../llm/models";
import { useUi } from "../store/ui";
import { Icon } from "../ui/index";

const DOT = { ready: "bg-success", login: "bg-warning", missing: "bg-danger", unset: "bg-danger", checking: "bg-fg/30" } as const;

export default function ModelMenu() {
  const t = useT();
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const claude = useSettings((x) => x.claude);
  const codex = useSettings((x) => x.codex);
  const agy = useSettings((x) => x.agy);
  const llm = useSettings((x) => x.llm);
  const s = useSettings((x) => x.s);
  const live = useSettings((x) => x.models[backend]);
  const open = useUi((x) => x.aiMenu);
  const setOpen = useUi((x) => x.setAiMenu);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  const state = aiState(backend, { claude, codex, agy, llm });
  const { model, effort } = choiceOf(backend, s, live);
  return (
    <span ref={ref} className="relative flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("選 AI")}
        title={`${t("選 AI")}\n${t(aiName(backend))}${model ? `・${model.name}` : ""}${model && effort ? `・${t(EFFORT_LABEL[effort] ?? effort)}` : ""}`}
        className={`relative grid h-9 w-9 place-items-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${open ? "bg-fg/10 text-fg" : "text-fg/65 hover:bg-fg/10 hover:text-fg"}`}
      >
        <Icon icon={Bot} size={18} />
        <span className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${DOT[state]}`} aria-hidden />
      </button>
      {open && (
        <div role="dialog" aria-label={t("選 AI")} className="absolute right-0 top-10 z-40 w-[26rem] rounded-md border border-fg/10 bg-elevated shadow-e3">
          <AiBackendSettings />
        </div>
      )}
    </span>
  );
}
