// 最後更新：2026-12-28 20:26（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：開關小一號（24×14），可以點的範圍不變小
export interface SwitchProps {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  /** 游標指上去的說明（例如為什麼不能按）。 */
  title?: string;
}

/** 開關：馬上生效的設定用這個；要按確定才算的用勾選框。本體小，可以點的範圍往外多 6px。 */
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
      className={`relative h-3.5 w-6 shrink-0 rounded-full transition-colors before:absolute before:-inset-1.5 focus-visible:outline-2 focus-visible:outline-accent/60 disabled:cursor-not-allowed disabled:opacity-40 ${on ? "bg-accent" : "bg-fg/20 enabled:hover:bg-fg/30"}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-2.5 w-2.5 rounded-full transition-transform ${on ? "translate-x-2.5 bg-on-accent" : "bg-fg/80"}`} />
    </button>
  );
}
