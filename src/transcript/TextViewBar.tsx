// 最後更新：2026-12-28 17:17（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：逐字稿可以調字的大小，多了一句一行和只亮現在這句
import { AArrowDown, AArrowUp, AlignLeft, Focus, List, type LucideIcon } from "lucide-react";
import { useT } from "../i18n";
import { TEXT_SIZE, useUi, type TextView } from "../store/ui";
import { IconButton, Slider } from "../ui/index";

const STEP = 2;
const VIEWS: { id: TextView; icon: LucideIcon; label: string }[] = [
  { id: "para", icon: AlignLeft, label: "一段一段" },
  { id: "line", icon: List, label: "一句一行" },
  { id: "focus", icon: Focus, label: "一句一行，只亮現在這句" },
];

/** 逐字稿上方那一條：左邊選怎麼排，右邊調字的大小。只改看的樣子，不動剪輯。 */
export default function TextViewBar() {
  const t = useT();
  const view = useUi((s) => s.textView);
  const size = useUi((s) => s.textSize);
  const setView = useUi((s) => s.setTextView);
  const setSize = useUi((s) => s.setTextSize);
  return (
    <div
      className="flex h-9 shrink-0 items-center gap-0.5 border-b border-fg/8 px-2"
      data-testid="view-bar"
      // 按了不搶焦點：接著按空白鍵還是播放
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {VIEWS.map((v) => (
        <IconButton key={v.id} icon={v.icon} label={t(v.label)} active={view === v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)} data-view={v.id} />
      ))}
      <span className="flex-1" />
      <IconButton icon={AArrowDown} label={t("字小一點")} disabled={size <= TEXT_SIZE.min} onClick={() => setSize(size - STEP)} />
      <Slider label={`${t("字的大小")} ${size}`} min={TEXT_SIZE.min} max={TEXT_SIZE.max} value={size} onChange={setSize} />
      <IconButton icon={AArrowUp} label={t("字大一點")} disabled={size >= TEXT_SIZE.max} onClick={() => setSize(size + STEP)} />
    </div>
  );
}
