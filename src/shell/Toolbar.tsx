// 最後更新：2026-12-29 06:36（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：頂列左右兩邊的按鈕間距改成一樣；按鈕補上按下去的樣子，不能按的不再有滑過的反應
import { commandLabel } from "../commands/menuModel";
import { command, runCommand, useCommandTick } from "../commands/registry";
import { formatShortcut } from "../commands/shortcut";
import type { Command } from "../commands/types";
import { STUDIO_LOGO, STUDIO_NAME } from "../brand";
import { useT } from "../i18n";
import { useProject } from "../store/project";
import Icon from "../ui/Icon";
import { isDraftPath } from "../web/session";
import MenuBar from "./MenuBar";
import ModelMenu from "./ModelMenu";
import { useProbeLoop } from "./StatusBar";

/** 每一組中間畫一條線。輸出是唯一的主要動作，單獨放最右邊。 */
const GROUPS = [["file.open", "file.save"]];

/** 不同類的按鈕中間那條小灰線。 */
const LINE = <span className="mx-1 h-5 w-px shrink-0 bg-fg/10" aria-hidden />;

const BOX = "relative grid h-9 w-9 shrink-0 place-items-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-accent/60";

/** 上方工具列：全部從指令註冊表長出來，沒有 props。 */
export default function Toolbar() {
  const t = useT();
  useCommandTick();
  useProbeLoop();
  const dirty = useProject((s) => s.dirty);
  const path = useProject((s) => s.path);

  const tipOf = (c: Command): string => {
    const en = c.enabled();
    const key = c.shortcuts?.length ? `（${formatShortcut(c.shortcuts[0])}）` : "";
    if (!en.ok) return `${commandLabel(c)}${key}\n${t(en.why)}`;
    if (c.id !== "file.save") return `${commandLabel(c)}${key}`;
    const state = dirty ? t("未儲存") : isDraftPath(path) ? t("已自動暫存") : path;
    return `${commandLabel(c)}${key}${state ? `\n${state}` : ""}`;
  };

  const button = (id: string, primary = false) => {
    const c = command(id);
    if (!c?.icon) return null;
    const ok = c.enabled().ok;
    return (
      <button
        key={id}
        type="button"
        // 不用 disabled：滑過去要看得到為什麼不能按，按下去 runCommand 也會說
        aria-disabled={!ok}
        aria-label={commandLabel(c)}
        title={tipOf(c)}
        data-cmd={id}
        onClick={() => void runCommand(id, "toolbar")}
        className={`${BOX} ${ok ? (primary ? "bg-accent text-on-accent hover:bg-accent/90 active:bg-accent/80" : "text-fg/65 hover:bg-fg/10 hover:text-fg active:bg-fg/[0.14]") : primary ? "cursor-default bg-accent text-on-accent opacity-40" : "cursor-default text-fg/65 opacity-40"} ${ok && c.checked?.() ? "bg-fg/10" : ""}`}
      >
        <Icon icon={c.icon} size={18} />
        {c.badge?.() && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-warning" aria-hidden />}
      </button>
    );
  };

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-fg/10 bg-bar px-1.5">
      <span className="flex shrink-0 items-center gap-2 pl-1" data-testid="brand">
        <img src={STUDIO_LOGO} alt="" draggable={false} className="h-7 w-7 rounded-md" />
        <span className="hidden whitespace-nowrap text-[13px] font-medium text-fg/85 md:inline">{STUDIO_NAME}</span>
      </span>
      {LINE}
      <MenuBar />
      {GROUPS.map((g) => (
        <span key={g[0]} className="flex items-center gap-1">
          {LINE}
          {g.map((id) => button(id))}
        </span>
      ))}
      <span className="ml-auto flex items-center gap-1">
        {/* 開面板的一組，設定的一組，中間用線隔開 */}
        {button("view.sound")}
        {button("view.effects")}
        {button("view.railToggle")}
        {LINE}
        {button("view.webWindow")}
        <ModelMenu />
        {button("file.export", true)}
        {button("file.publish")}
      </span>
    </div>
  );
}
