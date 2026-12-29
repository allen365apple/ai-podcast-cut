// 最後更新：2026-12-26 04:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸工具列與縮放拉桿
export interface SliderProps {
  /** 無障礙標籤，也是滑過去的提示。 */
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
  className?: string;
}

/** 滑桿。放開就把焦點還回去，不然接著按空白鍵、方向鍵會變成在動滑桿。 */
export default function Slider({ label, value, min, max, step = 1, disabled = false, onChange, className = "w-28" }: SliderProps) {
  return (
    <span className="inline-flex items-center" title={label}>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => e.currentTarget.blur()}
        className={`${className} ${disabled ? "opacity-40" : ""}`}
      />
    </span>
  );
}
