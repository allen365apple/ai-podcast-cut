// 最後更新：2026-12-31 05:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選單的順序搬到這裡；多一份「每個指令在選單的哪裡」給 AI 助手講位置
import { t } from "../i18n";
import type { MenuItem } from "../ui/MenuPanel";
import { PICK_FIRST } from "./guards";
import { command, commandsIn, runCommandObject } from "./registry";
import { formatShortcut } from "./shortcut";
import type { Command, CommandGroup, Surface } from "./types";

/**
 * 指令 → 選單項目。工具列下拉、右鍵、（之後的）選單列都從這裡產生，
 * 所以「停用原因放 tooltip」「quick 排在 dialog 前面」「section 之間畫線」只寫一次。
 */

/** 命令面板右側的群組標籤。 */
export const GROUP_LABEL: Record<CommandGroup, string> = {
  file: "檔案",
  edit: "編輯",
  select: "選取",
  playback: "播放",
  effect: "效果",
  repair: "修復",
  tool: "工具",
  ai: "AI",
  view: "檢視",
  help: "說明",
};

/** ☰ 選單的順序（一般桌面軟體的慣例）。沒有任何指令的群組不畫。效果與修復搬到右上角的「效果」面板，這裡不重複。 */
export const MENU_GROUPS: CommandGroup[] = ["file", "edit", "select", "playback", "tool", "ai", "view", "help"];

export interface ToMenuOpts {
  /** 用簡易模式的白話標籤。 */
  simpleLabel?: boolean;
  /** 不顯示快捷鍵提示。 */
  noShortcut?: boolean;
  /** 這個原因的停用項目直接不畫（例如選取選單裡「先選一段」是廢話）。 */
  hideWhy?: readonly string[];
  /** 覆蓋標籤。 */
  label?: string;
}

export function commandLabel(c: Command, simple = false): string {
  const key = simple && c.simpleLabel ? c.simpleLabel : c.title;
  return t(key, c.titleParams);
}

export function commandToMenuItem(c: Command, opts: ToMenuOpts = {}): MenuItem | null {
  const en = c.enabled();
  if (!en.ok && en.why && opts.hideWhy?.includes(en.why)) return null;
  const full = opts.label ?? commandLabel(c, opts.simpleLabel);
  const label = shortLabel(full);
  const kids = c.children?.();
  return {
    label,
    icon: c.icon,
    shortcut: opts.noShortcut || !c.shortcuts?.length ? undefined : formatShortcut(c.shortcuts[0]),
    checked: c.checked?.(),
    muted: !en.ok,
    title: en.ok ? (opts.simpleLabel && c.simpleHint ? t(c.simpleHint) : label === full ? undefined : full) : t(en.why),
    dataId: c.id,
    children: kids ? () => kids.map((k) => commandToMenuItem(k, { noShortcut: true })).filter((x): x is MenuItem => !!x) : undefined,
    onClick: kids ? undefined : () => void runCommandObject(c, "menu"),
  };
}

/** 「贅字管理（依詞整群處理）」：選單只寫前面，括號裡的留給提示框。命令面板照樣搜得到全名。 */
function shortLabel(s: string): string {
  return s.replace(/（[^）]*）/g, "").trim() || s;
}

/** 一串指令 → 依 section 插分隔線的選單；頭尾與連續的分隔線會被收掉。 */
export function commandsToMenu(cmds: Command[], opts: ToMenuOpts = {}): MenuItem[] {
  const out: MenuItem[] = [];
  let lastSection: string | undefined;
  let first = true;
  for (const c of cmds) {
    const it = commandToMenuItem(c, opts);
    if (!it) continue;
    if (!first && c.section !== lastSection) out.push({ separator: true });
    out.push(it);
    lastSection = c.section;
    first = false;
  }
  return collapseSeparators(out);
}

export function collapseSeparators(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const it of items) {
    if (it.separator) {
      if (!out.length || out[out.length - 1].separator) continue;
      out.push(it);
    } else out.push(it);
  }
  while (out.length && out[out.length - 1].separator) out.pop();
  return out;
}

export function groupMenu(group: CommandGroup, surface: Surface = "menu", opts: ToMenuOpts = {}): MenuItem[] {
  return commandsToMenu(commandsIn(group, surface), opts);
}

/** 一個指令在 ☰ 選單的哪裡：一層一層的字，跟畫面上寫的一樣。 */
export interface MenuPath {
  id: string;
  /** 每一層的識別（畫面上那一列的 data-cmd），最後一個是它自己。 */
  steps: string[];
  labels: string[];
  shortcut?: string;
  /** 現在不能用的原因。 */
  why?: string;
  /** 勾著沒。 */
  on?: boolean;
}

/** ☰ 選單裡的每一項。跟選單同一個來源，不會少也不會過時。 */
export function menuPaths(): MenuPath[] {
  return MENU_GROUPS.flatMap((g) =>
    commandsIn(g, "menu").flatMap((c) => {
      const at = (x: Command, steps: string[], labels: string[]): MenuPath[] => {
        const it = commandToMenuItem(x);
        if (!it) return [];
        const [s, l] = [[...steps, x.id], [...labels, String(it.label)]];
        const kids = x.children?.();
        if (kids) return kids.flatMap((k) => at(k, s, l));
        const can = x.enabled();
        return [{ id: x.id, steps: s, labels: l, shortcut: it.shortcut, ...(can.ok ? {} : { why: t(can.why) }), ...(it.checked === undefined ? {} : { on: it.checked }) }];
      };
      return at(c, [`menu.${g}`], [t(GROUP_LABEL[g])]);
    }),
  );
}

function byIds(ids: string[], opts: ToMenuOpts = {}): MenuItem[] {
  const out: MenuItem[] = [];
  for (const id of ids) {
    const c = command(id);
    if (!c) continue;
    const it = commandToMenuItem(c, opts);
    if (it) out.push(it);
  }
  return out;
}

/** 一個指令的選單項目，塞進別的右鍵選單用；指令不在就是空的。 */
export const menuOf = (id: string): MenuItem[] => byIds([id]);

/** 選取選單裡「先選一段」是廢話 —— 選單本身就隱含有選取，這些原因的項目直接不畫。 */
const SELECTION_WHY = [PICK_FIRST, "先選一段剪掉的", "只能用在主要的錄音上"] as const;

/** 波形上有選取時的右鍵選單。 */
export function selectionMenuItems(): MenuItem[] {
  const opts: ToMenuOpts = { hideWhy: SELECTION_WHY };
  // 效果與修復不放這裡：右上角的「效果」面板一看就有，右鍵只留剪接用的
  return collapseSeparators([
    ...byIds(["playback.playSelection"], opts),
    { separator: true },
    ...byIds(["edit.cut", "edit.moveTo", "edit.copy", "edit.paste", "edit.duplicate"], opts),
    { separator: true },
    ...byIds(["edit.restore", "edit.keepOnly"], opts),
    { separator: true },
    ...byIds(["select.zoom", "select.clear"], opts),
  ]);
}

/** 工具列「更多 ▾」：效果 ▸ / 修復 ▸ 兩個子選單 + 檢視 / 工具 / 說明。 */
export function moreMenuItems(): MenuItem[] {
  const effect = groupMenu("effect", "menu");
  const repair = groupMenu("repair", "menu");
  const items: MenuItem[] = [];
  if (effect.length) items.push({ label: t("效果"), children: effect });
  if (repair.length) items.push({ label: t("修復"), children: repair });
  items.push({ separator: true });
  items.push(...groupMenu("view", "menu"));
  items.push({ separator: true });
  items.push(...groupMenu("tool", "menu"));
  items.push({ separator: true });
  items.push(...groupMenu("help", "menu"));
  return collapseSeparators(items);
}

/** 工具列「AI 與交付 ▾」：AI 群組 + 檔案群組裡 section 是「交付」的那幾條。 */
export function aiMenuItems(): MenuItem[] {
  const ai = commandsIn("ai", "menu");
  const deliver = commandsIn("file", "menu").filter((c) => c.section === "交付");
  return collapseSeparators([...commandsToMenu(ai), { separator: true }, ...commandsToMenu(deliver)]);
}
