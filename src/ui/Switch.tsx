// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：開關
export interface SwitchProps {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/** 開關：馬上生效的設定用這個；要按確定才算的用勾選框。 */
export default function Switch({ label, on, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-4 w-7 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${on ? "bg-accent" : "bg-fg/20 hover:bg-fg/30"}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full transition-transform ${on ? "translate-x-3 bg-on-accent" : "bg-fg/80"}`} />
    </button>
  );
}
