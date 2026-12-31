// 最後更新：2026-12-31 05:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選單的順序搬到 menuModel，AI 助手講位置用同一份
import { useRef, useState } from "react";
import { Menu } from "lucide-react";
import { GROUP_LABEL, groupMenu, MENU_GROUPS } from "../commands/menuModel";
import { useCommandTick } from "../commands/registry";
import { useT } from "../i18n";
import Icon from "../ui/Icon";
import MenuPanel, { type MenuItem } from "../ui/MenuPanel";

/** 所有指令的入口：一顆 ☰，內容全部由指令註冊表的 group / section 長出來。 */
export default function MenuBar() {
  const t = useT();
  useCommandTick();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const items: MenuItem[] = MENU_GROUPS.filter((g) => groupMenu(g, "menu").length > 0).map((g) => ({
    label: t(GROUP_LABEL[g]),
    dataId: `menu.${g}`,
    children: () => groupMenu(g, "menu"),
  }));

  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("選單")}
        title={t("選單")}
        data-testid="menubar"
        className={`grid h-9 w-9 shrink-0 place-items-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${open ? "bg-fg/10 text-fg" : "text-fg/65 hover:bg-fg/10 hover:text-fg active:bg-fg/[0.14]"}`}
      >
        <Icon icon={Menu} size={18} />
      </button>
      {open && ref.current && <MenuPanel anchor={{ rect: ref.current.getBoundingClientRect(), side: "bottom" }} items={items} onClose={() => setOpen(false)} minWidthClass="min-w-36" />}
    </>
  );
}
