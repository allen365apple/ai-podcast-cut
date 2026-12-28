// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：開關可以停用、可以帶說明
export interface SwitchProps {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  /** 游標指上去的說明（例如為什麼不能按）。 */
  title?: string;
}

/** 開關：馬上生效的設定用這個；要按確定才算的用勾選框。 */
export default function Switch({ label, on, onChange, disabled, title }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-4 w-7 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 disabled:cursor-not-allowed disabled:opacity-40 ${on ? "bg-accent" : "bg-fg/20 enabled:hover:bg-fg/30"}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full transition-transform ${on ? "translate-x-3 bg-on-accent" : "bg-fg/80"}`} />
    </button>
  );
}
