// 最後更新：2026-12-28 15:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取的按鈕接在左邊同一排，拿掉重複的剪掉、章節顏色和只保留
// 右鍵裡的章節顏色選單。用過的顏色後面寫著它是哪個章節。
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
