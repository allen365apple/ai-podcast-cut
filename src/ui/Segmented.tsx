// 最後更新：2026-12-25 22:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增 tight；作用中的文字改用主題的對比色
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import Icon from "./Icon";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: LucideIcon;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  /** 撐滿容器寬度，各段平均分配。 */
  full?: boolean;
  /** 圖示＋數字那種窄格：左右留白縮小。 */
  tight?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * 分段切換（role=radiogroup）：取代各對話框手刻的「兩三顆並排切換鈕」。
 * 作用中段只比底色亮一階；強調色留給主要動作與選取範圍。
 * 保留原生 radio 語意，鍵盤 Tab 可進、方向鍵由瀏覽器處理。
 */
export default function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  full = false,
  tight = false,
  ariaLabel,
  className = "",
}: SegmentedProps<T>) {
  const h = size === "sm" ? "h-7 text-[13px]" : "h-8 text-sm";
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={
        `inline-flex items-center gap-0.5 p-0.5 rounded-md bg-inset border border-fg/10 ` +
        (full ? "w-full " : "") +
        className
      }
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            title={o.title}
            aria-label={o.label === "" ? o.title : undefined}
            onClick={() => onChange(o.value)}
            className={
              `inline-flex items-center justify-center gap-1.5 ${tight ? "px-1" : o.label === "" ? "px-2" : "px-3"} rounded whitespace-nowrap ${h} ` +
              (full ? "flex-1 " : "") +
              `font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none ` +
              `focus-visible:outline-2 focus-visible:outline-accent/60 ` +
              (active
                ? "bg-fg/15 text-fg"
                : "text-fg/60 hover:text-fg hover:bg-fg/10")
            }
          >
            {o.icon && <Icon icon={o.icon} size={14} />}
            {o.label !== "" && o.label}
          </button>
        );
      })}
    </div>
  );
}
