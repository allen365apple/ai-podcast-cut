// 最後更新：2026-12-28 17:28（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：預設只亮現在這句、加行距、每一列前面有播放鈕、縮放以播放線為中心
import { AArrowDown, AArrowUp, AlignLeft, Focus, FoldVertical, List, UnfoldVertical, type LucideIcon } from "lucide-react";
import { useT } from "../i18n";
import { TEXT_GAP, TEXT_SIZE, useUi, type TextView } from "../store/ui";
import { IconButton, Slider } from "../ui/index";

const STEP = 2;
const VIEWS: { id: TextView; icon: LucideIcon; label: string }[] = [
  { id: "focus", icon: Focus, label: "一句一行，只亮現在這句" },
  { id: "line", icon: List, label: "一句一行" },
  { id: "para", icon: AlignLeft, label: "一段一段" },
];
const GAP_STEP = 10;

/** 逐字稿上方那一條：左邊選怎麼排，右邊調行距和字的大小。只改看的樣子，不動剪輯。 */
export default function TextViewBar() {
  const t = useT();
  const view = useUi((s) => s.textView);
  const size = useUi((s) => s.textSize);
  const setView = useUi((s) => s.setTextView);
  const setSize = useUi((s) => s.setTextSize);
  const gap = useUi((s) => s.textGap);
  const setGap = useUi((s) => s.setTextGap);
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
      <IconButton icon={FoldVertical} label={t("行距小一點")} disabled={gap <= TEXT_GAP.min} onClick={() => setGap(gap - GAP_STEP)} />
      <Slider label={`${t("行距")} ${gap}%`} min={TEXT_GAP.min} max={TEXT_GAP.max} step={5} value={gap} onChange={setGap} className="w-20" />
      <IconButton icon={UnfoldVertical} label={t("行距大一點")} disabled={gap >= TEXT_GAP.max} onClick={() => setGap(gap + GAP_STEP)} />
      <span className="mx-1.5 h-4 w-px shrink-0 bg-fg/10" aria-hidden />
      <IconButton icon={AArrowDown} label={t("字小一點")} disabled={size <= TEXT_SIZE.min} onClick={() => setSize(size - STEP)} />
      <Slider label={`${t("字的大小")} ${size}`} min={TEXT_SIZE.min} max={TEXT_SIZE.max} value={size} onChange={setSize} className="w-20" />
      <IconButton icon={AArrowUp} label={t("字大一點")} disabled={size >= TEXT_SIZE.max} onClick={() => setSize(size + STEP)} />
    </div>
  );
}
