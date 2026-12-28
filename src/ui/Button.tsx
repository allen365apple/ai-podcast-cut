// 最後更新：2026-12-29 07:52（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：多一種描邊的重點色按鈕
import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { Loader2 } from "lucide-react";
import Icon from "./Icon";

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger" | "dangerSolid";
export type ButtonSize = "sm" | "md";

const base =
  "inline-flex items-center justify-center gap-1.5 font-medium rounded select-none " +
  "transition-[background-color,box-shadow,transform,color,border-color] duration-100 " +
  "disabled:opacity-40 disabled:cursor-default focus-visible:outline-2 focus-visible:outline-accent/60";

const sizes: Record<ButtonSize, string> = {
  sm: "h-7 px-3 text-[13px]",
  md: "h-8 px-3.5 text-sm",
};

// primary 用 bg-accent + on-accent（主題依對比度選深或淺）；其餘用語意表面色，含 :active 按壓變深。
// accent 是描邊的重點色：面板裡「建議你按這顆」用它，實心的粉紅只留給整個畫面最主要的那一顆（輸出、自動調整）。
const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent/90 active:bg-accent/80",
  accent: "border border-accent/55 text-accent hover:bg-accent/10 active:bg-accent/[0.16]",
  secondary: "bg-fg/5 border border-fg/10 text-fg/90 hover:bg-fg/10 active:bg-fg/[0.14]",
  ghost: "text-fg/70 hover:bg-fg/10 active:bg-fg/[0.14]",
  danger: "bg-danger/15 text-danger hover:bg-danger/25 active:bg-danger/30",
  dangerSolid: "bg-danger text-white hover:bg-danger/90 active:bg-danger/80",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  loading?: boolean;
  full?: boolean;
}

export default function Button({
  variant = "secondary",
  size = "sm",
  icon,
  iconRight,
  loading = false,
  full = false,
  className = "",
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${full ? "w-full" : ""} ${className}`}
      {...rest}
    >
      {loading ? (
        <Icon icon={Loader2} size={14} className="animate-spin" />
      ) : icon ? (
        <Icon icon={icon} size={14} />
      ) : null}
      {children}
      {iconRight && !loading ? <Icon icon={iconRight} size={14} /> : null}
    </button>
  );
}
