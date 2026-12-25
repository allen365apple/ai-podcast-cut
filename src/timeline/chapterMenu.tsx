// 最後更新：2026-12-26 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：章節顏色選單
// 章節顏色的選單：右鍵和選取列共用。用過的顏色後面寫著它是哪個章節。
import { Eraser } from "lucide-react";
import { t } from "../i18n";
import { useProject } from "../store/project";
import { COLORS, colorOf } from "../tracks/colors";
import type { MenuItem } from "../ui/MenuPanel";
import { paintSelected, sectionsOf } from "./actions";

export function chapterColorItems(): MenuItem[] {
  const id = useProject.getState().activeMediaId;
  const list = id ? sectionsOf(id) : [];
  return [
    ...COLORS.map<MenuItem>((c, i) => ({
      label: (
        <span className="flex min-w-0 items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: colorOf(i) }} />
          <span>{t(c.name)}</span>
          <span className="max-w-40 truncate text-fg/45">{[...new Set(list.filter((s) => s.color === i && s.title).map((s) => s.title))].join("、")}</span>
        </span>
      ),
      dataId: `chapter-color-${i}`,
      onClick: () => paintSelected(i),
    })),
    { separator: true },
    { label: t("拿掉章節顏色"), icon: Eraser, onClick: () => paintSelected(null) },
  ];
}
