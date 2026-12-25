// 最後更新：2026-12-26 01:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：內容改用設定畫面那一份，拿掉「更多 AI 設定」
// 工具列上選 AI 的小選單。內容跟設定畫面的「AI」是同一份。
import { useEffect, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { aiName, aiState, useSettings } from "../store/settings";
import AiBackendSettings from "../dialogs/AiBackendSettings";
import { Icon } from "../ui/index";

const DOT = { ready: "bg-success", login: "bg-warning", missing: "bg-danger", unset: "bg-danger", checking: "bg-fg/30" } as const;

export default function ModelMenu() {
  const t = useT();
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const claude = useSettings((x) => x.claude);
  const codex = useSettings((x) => x.codex);
  const agy = useSettings((x) => x.agy);
  const llm = useSettings((x) => x.llm);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const state = aiState(backend, { claude, codex, agy, llm });
  return (
    <span ref={ref} className="relative flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("選 AI")}
        title={`${t("選 AI")}\n${t(aiName(backend))}`}
        className={`relative grid h-9 w-9 place-items-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${open ? "bg-fg/10 text-fg" : "text-fg/65 hover:bg-fg/10 hover:text-fg"}`}
      >
        <Icon icon={Bot} size={18} />
        <span className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${DOT[state]}`} aria-hidden />
      </button>
      {open && (
        <div role="dialog" aria-label={t("選 AI")} className="absolute right-0 top-10 z-40 w-80 rounded-md border border-fg/10 bg-elevated p-2 shadow-e3">
          <AiBackendSettings />
        </div>
      )}
    </span>
  );
}
