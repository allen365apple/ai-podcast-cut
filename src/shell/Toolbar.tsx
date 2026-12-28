// 最後更新：2026-12-29 07:47（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：頂列：左邊放這一集的名字與存檔狀態；開面板的四顆包成一組；輸出是唯一的實心按鈕，放最右邊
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
import { PANEL_OFF, PANEL_ON, PANEL_SWITCH } from "./toolbarStyle";
import { useProbeLoop } from "./StatusBar";

/** 不同類的按鈕中間那條小灰線。 */
const LINE = <span className="mx-1 h-5 w-px shrink-0 bg-fg/10" aria-hidden />;

const BOX = "relative grid h-8 w-9 shrink-0 place-items-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent/60";

/** 檔名去掉副檔名。 */
const bare = (name: string) => name.replace(/\.[A-Za-z0-9]{2,5}$/, "");

/** 上方工具列：全部從指令註冊表長出來，沒有 props。 */
export default function Toolbar() {
  const t = useT();
  useCommandTick();
  useProbeLoop();
  const dirty = useProject((s) => s.dirty);
  const path = useProject((s) => s.path);
  // 這一集的名字：現在開著的那個音檔
  const episode = useProject((s) => s.media.find((m) => m.id === s.activeMediaId)?.name);

  const tipOf = (c: Command): string => {
    const en = c.enabled();
    const key = c.shortcuts?.length ? `（${formatShortcut(c.shortcuts[0])}）` : "";
    if (!en.ok) return `${commandLabel(c)}${key}\n${t(en.why)}`;
    if (c.id !== "file.save") return `${commandLabel(c)}${key}`;
    const state = dirty ? t("未儲存") : isDraftPath(path) ? t("已自動暫存") : path;
    return `${commandLabel(c)}${key}${state ? `\n${state}` : ""}`;
  };

  /** 開面板的開關：樣子跟旁邊的 AI 對話那顆一樣。 */
  const panel = (id: string) => {
    const c = command(id);
    if (!c?.icon) return null;
    const ok = c.enabled().ok;
    const on = ok && !!c.checked?.();
    return (
      <button key={id} type="button" aria-disabled={!ok} aria-pressed={on} aria-label={commandLabel(c)} title={tipOf(c)} data-cmd={id} onClick={() => void runCommand(id, "toolbar")} className={`${PANEL_SWITCH} ${!ok ? "cursor-default text-fg/60 opacity-40" : on ? PANEL_ON : PANEL_OFF}`}>
        <Icon icon={c.icon} size={17} />
      </button>
    );
  };

  const button = (id: string) => {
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
        className={`${BOX} ${ok ? "text-fg/65 hover:bg-fg/10 hover:text-fg active:bg-fg/[0.14]" : "cursor-default text-fg/65 opacity-40"} ${ok && c.checked?.() ? "bg-fg/10" : ""}`}
      >
        <Icon icon={c.icon} size={18} />
      </button>
    );
  };

  const save = command("file.save");
  const out = command("file.export");
  const canOut = !!out?.enabled().ok;
  const state = dirty ? t("未儲存") : isDraftPath(path) ? t("已自動暫存") : "";

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-fg/10 bg-bar px-1.5">
      {/* 左邊：這是哪一集、存了沒。還沒開音檔的時候放剪輯台的名字；開檔在媒體那一塊的「＋」和選單裡，這裡不重複 */}
      <span className="flex min-w-0 shrink items-center gap-2 pl-1" data-testid="brand">
        <img src={STUDIO_LOGO} alt={STUDIO_NAME} title={STUDIO_NAME} draggable={false} className="h-7 w-7 shrink-0 rounded-md" />
        {episode && save ? (
          <button type="button" title={tipOf(save)} aria-label={`${bare(episode)} · ${commandLabel(save)}`} data-cmd="file.save" data-testid="episode" onClick={() => void runCommand("file.save", "toolbar")} className="flex min-w-0 items-baseline gap-2 rounded-md px-1.5 py-1 text-left transition-colors duration-150 hover:bg-fg/10 active:bg-fg/[0.14] focus-visible:outline-2 focus-visible:outline-accent/60">
            <span className="min-w-0 max-w-[22rem] truncate text-[13px] font-semibold text-fg">{bare(episode)}</span>
            {state && (
              <span className={`flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] ${dirty ? "text-warning" : "text-fg/55"}`}>
                {dirty && <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden />}
                {state}
              </span>
            )}
          </button>
        ) : (
          <span className="hidden whitespace-nowrap text-[13px] font-medium text-fg/85 md:inline">{STUDIO_NAME}</span>
        )}
      </span>
      {LINE}
      <MenuBar />
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {/* 開面板的一組包在一起；小視窗、上架台是另一組；輸出是唯一的主要動作，放最右邊 */}
        <span className="flex items-center gap-0.5 rounded-md bg-inset p-0.5" data-testid="panel-switches">
          {panel("view.sound")}
          {panel("view.effects")}
          {panel("view.railToggle")}
          <ModelMenu />
        </span>
        {LINE}
        {button("view.webWindow")}
        {button("file.publish")}
        {out && (
          <button type="button" aria-disabled={!canOut} aria-label={commandLabel(out)} title={tipOf(out)} data-cmd="file.export" onClick={() => void runCommand("file.export", "toolbar")} className={`ml-1 flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-accent pl-2.5 pr-3 text-[13px] font-semibold text-on-accent transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent/60 ${canOut ? "hover:bg-accent/90 active:bg-accent/80" : "cursor-default opacity-40"}`}>
            {out.icon && <Icon icon={out.icon} size={16} />}
            {t("輸出")}
          </button>
        )}
      </span>
    </div>
  );
}
