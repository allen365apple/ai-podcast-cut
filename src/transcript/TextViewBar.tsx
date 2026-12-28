// 最後更新：2026-12-29 01:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：逐字稿標題列最右邊多一顆詞表
import { AArrowDown, AArrowUp, AlignLeft, BookMarked, Focus, FoldVertical, List, UnfoldVertical, type LucideIcon } from "lucide-react";
import { useT } from "../i18n";
import { dragHandle, Grip } from "../shell/DockPanel";
import { openDialog } from "../store/dialogs";
import { TEXT_GAP, TEXT_SIZE, useUi, type TextView } from "../store/ui";
import { IconButton, Slider } from "../ui/index";

const STEP = 2;
const VIEWS: { id: TextView; icon: LucideIcon; label: string }[] = [
  { id: "focus", icon: Focus, label: "一句一行，只亮現在這句" },
  { id: "line", icon: List, label: "一句一行" },
  { id: "para", icon: AlignLeft, label: "一段一段" },
];
const GAP_STEP = 10;

/** 逐字稿上方那一條：標題，左邊選怎麼排，右邊調行距和字的大小。只改看的樣子，不動剪輯。還沒有逐字稿（bare）只有標題和詞表。 */
export default function TextViewBar({ bare = false }: { bare?: boolean }) {
  const t = useT();
  return (
    <div
      {...dragHandle("transcript")}
      className="flex h-9 shrink-0 cursor-grab select-none items-center gap-0.5 border-b border-fg/8 pl-1 pr-2 active:cursor-grabbing"
      data-testid="view-bar"
      // 按了不搶焦點：接著按空白鍵還是播放
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      <Grip />
      <span className="ml-0.5 mr-2 shrink-0 text-[13px] font-medium text-fg/80">{t("逐字稿")}</span>
      {bare ? <span className="flex-1" /> : <Controls />}
      {!bare && <span className="mx-1.5 h-4 w-px shrink-0 bg-fg/10" aria-hidden />}
      <IconButton icon={BookMarked} label={t("詞表：人名、專有名詞的正確寫法，辨識完自動改")} onClick={() => openDialog("glossary")} data-testid="open-glossary" />
    </div>
  );
}

function Controls() {
  const t = useT();
  const view = useUi((s) => s.textView);
  const size = useUi((s) => s.textSize);
  const setView = useUi((s) => s.setTextView);
  const setSize = useUi((s) => s.setTextSize);
  const gap = useUi((s) => s.textGap);
  const setGap = useUi((s) => s.setTextGap);
  return (
    <>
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
    </>
  );
}
