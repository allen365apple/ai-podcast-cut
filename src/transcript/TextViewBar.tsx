// 最後更新：2026-12-29 06:36（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：三種排法的按鈕包成一組（三選一），跟右邊各自開關的按鈕分開
import { useCallback, useState } from "react";
import { AArrowDown, AArrowUp, ALargeSmall, AlignLeft, BookMarked, Focus, FoldVertical, List, Search, UnfoldVertical, type LucideIcon } from "lucide-react";
import { formatShortcut } from "../commands/shortcut";
import { useT } from "../i18n";
import { dragHandle, Grip } from "../shell/DockPanel";
import { openDialog } from "../store/dialogs";
import { TEXT_GAP, TEXT_SIZE, useUi, type TextView } from "../store/ui";
import { LineGapIcon } from "../ui/icons";
import { IconButton, Popover, Slider } from "../ui/index";

const VIEWS: { id: TextView; icon: LucideIcon; label: string }[] = [
  { id: "focus", icon: Focus, label: "一句一行，只亮現在這句" },
  { id: "line", icon: List, label: "一句一行" },
  { id: "para", icon: AlignLeft, label: "一段一段" },
];

type Knob = "gap" | "size";
/** 兩顆點了才有滑桿的鈕。step 是滑桿一格，jump 是兩邊的小鈕按一下。 */
const KNOBS: Record<Knob, { icon: LucideIcon; label: string; less: LucideIcon; lessLabel: string; more: LucideIcon; moreLabel: string; range: { min: number; max: number }; step: number; jump: number; unit: string }> = {
  gap: { icon: LineGapIcon, label: "行距", less: FoldVertical, lessLabel: "行距小一點", more: UnfoldVertical, moreLabel: "行距大一點", range: TEXT_GAP, step: 5, jump: 10, unit: "%" },
  size: { icon: ALargeSmall, label: "字的大小", less: AArrowDown, lessLabel: "字小一點", more: AArrowUp, moreLabel: "字大一點", range: TEXT_SIZE, step: 1, jump: 2, unit: "" },
};

function useKnob(kind: Knob): [number, (v: number) => void] {
  const value = useUi((s) => (kind === "gap" ? s.textGap : s.textSize));
  const set = useUi((s) => (kind === "gap" ? s.setTextGap : s.setTextSize));
  return [value, set];
}

/** 按了不搶焦點：接著按空白鍵還是播放。滑桿本身要拿得到焦點才拖得動。 */
const keepFocus = (e: React.MouseEvent) => {
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
};

/** 逐字稿上方那一條：標題，左邊選怎麼排，右邊是搜尋、行距、字的大小。後兩個只改看的樣子，不動剪輯。還沒有逐字稿（bare）只有標題和詞表。 */
export default function TextViewBar({ bare = false }: { bare?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState<{ kind: Knob; at: DOMRect } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const toggle = useCallback((kind: Knob, at: DOMRect) => setOpen((o) => (o?.kind === kind ? null : { kind, at })), []);
  return (
    <>
      <div {...dragHandle("transcript")} className="flex h-9 shrink-0 cursor-grab select-none items-center gap-0.5 border-b border-fg/8 pl-1 pr-2 active:cursor-grabbing" data-testid="view-bar" onMouseDown={keepFocus}>
        <Grip />
        <span className="ml-0.5 mr-2 shrink-0 text-[13px] font-medium text-fg/80">{t("逐字稿")}</span>
        {bare ? <span className="flex-1" /> : <Controls open={open?.kind ?? null} onToggle={toggle} />}
        {!bare && <span className="mx-1.5 h-4 w-px shrink-0 bg-fg/10" aria-hidden />}
        <IconButton icon={BookMarked} label={t("詞表：人名、專有名詞的正確寫法，辨識完自動改")} onClick={() => openDialog("glossary")} data-testid="open-glossary" />
      </div>
      {/* 放在那一條的外面：那一條整條都是拖曳把手，放裡面的話拉滑桿會變成在拖面板 */}
      {open && !bare && (
        <Popover anchor={open.at} label={t(KNOBS[open.kind].label)} onClose={close}>
          <KnobSlider kind={open.kind} />
        </Popover>
      )}
    </>
  );
}

function Controls({ open, onToggle }: { open: Knob | null; onToggle: (kind: Knob, at: DOMRect) => void }) {
  const t = useT();
  const view = useUi((s) => s.textView);
  const setView = useUi((s) => s.setTextView);
  const searching = useUi((s) => s.transcriptSearch);
  const setSearching = useUi((s) => s.setTranscriptSearch);
  return (
    <>
      {/* 三選一：包成一組，跟右邊各自開關的按鈕分得出來 */}
      <span className="flex shrink-0 items-center gap-0.5 rounded-md bg-inset p-0.5" data-testid="view-modes">
        {VIEWS.map((v) => (
          <IconButton key={v.id} icon={v.icon} label={t(v.label)} box="h-6 w-7" active={view === v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)} data-view={v.id} />
        ))}
      </span>
      <span className="flex-1" />
      <IconButton icon={Search} label={`${t("在逐字稿裡找字")}（${formatShortcut("Ctrl+F")}）`} active={searching} aria-pressed={searching} onClick={() => setSearching(!searching)} data-testid="open-search" />
      <KnobButton kind="gap" open={open === "gap"} onToggle={onToggle} />
      <KnobButton kind="size" open={open === "size"} onToggle={onToggle} />
    </>
  );
}

function KnobButton({ kind, open, onToggle }: { kind: Knob; open: boolean; onToggle: (kind: Knob, at: DOMRect) => void }) {
  const t = useT();
  const k = KNOBS[kind];
  const [value] = useKnob(kind);
  return <IconButton icon={k.icon} label={`${t(k.label)} ${value}${k.unit}`} active={open} aria-haspopup="dialog" aria-expanded={open} onClick={(e) => onToggle(kind, e.currentTarget.getBoundingClientRect())} data-knob={kind} />;
}

function KnobSlider({ kind }: { kind: Knob }) {
  const t = useT();
  const k = KNOBS[kind];
  const [value, set] = useKnob(kind);
  return (
    <div className="flex items-center gap-1 py-1 pl-1 pr-2" onMouseDown={keepFocus} data-knob-panel={kind}>
      <IconButton icon={k.less} label={t(k.lessLabel)} disabled={value <= k.range.min} onClick={() => set(value - k.jump)} />
      <Slider label={`${t(k.label)} ${value}${k.unit}`} min={k.range.min} max={k.range.max} step={k.step} value={value} onChange={set} className="w-36" />
      <IconButton icon={k.more} label={t(k.moreLabel)} disabled={value >= k.range.max} onClick={() => set(value + k.jump)} />
      <span className="mono w-9 shrink-0 text-right text-[11px] tabular-nums text-fg/55">
        {value}
        {k.unit}
      </span>
    </div>
  );
}
