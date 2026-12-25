// 最後更新：2026-12-26 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：標記與章節共用的小視窗
// 標記與章節共用的小視窗：一行字、八個顏色、刪除。關掉的時候才存字，打字中途不會塞滿復原。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { useT } from "../i18n";
import { COLORS, colorOf } from "../tracks/colors";
import { IconButton, Input } from "../ui/index";

export const TAG_PANEL_W = 276;

export interface TagPanelProps {
  label: string;
  title: string;
  placeholder: string;
  color: number;
  left: number;
  top: number;
  removeLabel: string;
  onTitle: (title: string) => void;
  onColor: (color: number) => void;
  onRemove: () => void;
  onClose: () => void;
  /** 垃圾桶左邊多放的按鈕。 */
  children?: ReactNode;
}

export default function TagPanel({ label, title, placeholder, color, left, top, removeLabel, onTitle, onColor, onRemove, onClose, children }: TagPanelProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(title);
  const close = useRef(() => {});
  close.current = () => {
    if (text.trim() !== title) onTitle(text.trim());
    onClose();
  };
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close.current();
    };
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, []);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      className="pointer-events-auto absolute z-20 rounded-md border border-fg/10 bg-elevated p-2 shadow-e3"
      style={{ left, top, width: TAG_PANEL_W }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) close.current();
        if (e.key === "Escape") onClose();
      }}
    >
      <Input autoFocus value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      <div className="mt-2 flex items-center gap-1.5">
        {COLORS.map((c, i) => (
          <button
            key={c.name}
            type="button"
            title={t(c.name)}
            aria-label={t(c.name)}
            aria-pressed={color === i}
            onClick={() => onColor(i)}
            className={`h-[18px] w-[18px] shrink-0 rounded-full ${color === i ? "outline outline-2 outline-offset-2 outline-fg/80" : ""}`}
            style={{ background: colorOf(i) }}
          />
        ))}
        <span className="flex-1" />
        {children}
        <IconButton
          icon={Trash2}
          label={removeLabel}
          iconSize={14}
          box="h-6 w-6"
          onClick={() => {
            onClose();
            onRemove();
          }}
        />
      </div>
    </div>
  );
}
