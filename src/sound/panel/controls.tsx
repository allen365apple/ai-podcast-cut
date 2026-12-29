// 最後更新：2026-12-29 05:12（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：一塊面板可以設成關著也看得到內容
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { subscribeTick, TICK_PRIORITY } from "../../preview/ticker";
import { usePlayback } from "../../store/playback";
import { Icon, Slider, Switch } from "../../ui/index";
import { regrab } from "../tune";

type Range = readonly [number, number, number];

const clamp = (v: number, [lo, hi]: Range) => Math.max(lo, Math.min(hi, v));
/** 負號用跟數字一樣寬的那個。 */
export const signed = (v: number, digits = 0) => v.toFixed(digits).replace(/^-(?=0(\.0*)?$)/, "").replace("-", "−");

/** 看得到也打得進去的數字。方向鍵一次一格，Esc 不改。 */
export function NumberBox({ label, value, range, digits = 0, unit, onChange, className = "h-6" }: { label: string; value: number; range: Range; digits?: number; unit?: string; onChange: (v: number) => void; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const quit = useRef(false);
  const commit = (raw: string) => {
    const v = parseFloat(raw.replace("−", "-"));
    if (Number.isFinite(v) && v.toFixed(digits) !== value.toFixed(digits)) onChange(clamp(v, range));
  };
  return (
    <label className={`flex min-w-0 items-center rounded-xs border border-transparent px-1 focus-within:border-accent/60 focus-within:bg-inset hover:bg-fg/5 ${className}`}>
      <input
        aria-label={label}
        inputMode="decimal"
        value={draft ?? signed(value, digits)}
        onFocus={(e) => {
          quit.current = false;
          regrab();
          setDraft(signed(value, digits));
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          if (!quit.current) commit(e.target.value);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            quit.current = true;
            e.currentTarget.blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const v = clamp(value + (e.key === "ArrowUp" ? range[2] : -range[2]), range);
            onChange(v);
            setDraft(signed(v, digits));
          }
        }}
        className="mono w-full min-w-0 bg-transparent text-right text-xs tabular-nums text-fg/90 outline-none"
      />
      {unit && <span className="ml-0.5 shrink-0 text-[11px] text-fg/45">{unit}</span>}
    </label>
  );
}

/** 一條滑桿：名稱、拉桿、數字。名稱點兩下還原。tight：拉桿放到下面一行，給窄的地方用。 */
export function Row({ label, tip, value, range, digits, unit, home, tight = false, onChange }: { label: string; tip: string; value: number; range: Range; digits?: number; unit: string; home: number; tight?: boolean; onChange: (v: number) => void }) {
  const name = (
    <span
      className="cursor-default select-none truncate text-xs text-fg/65"
      onDoubleClick={() => {
        regrab();
        onChange(home);
      }}
    >
      {label}
    </span>
  );
  const bar = (
    <span className="flex [&>span]:w-full" onPointerDownCapture={regrab}>
      <Slider label={label} value={value} min={range[0]} max={range[1]} step={range[2]} onChange={onChange} className="w-full" />
    </span>
  );
  const box = <NumberBox label={label} value={value} range={range} digits={digits} unit={unit} onChange={onChange} className={tight ? "h-[18px] w-[4.25rem]" : "h-6"} />;
  if (tight)
    return (
      <div title={tip}>
        <div className="flex items-center justify-between">
          {name}
          {box}
        </div>
        <div className="-mt-1">{bar}</div>
      </div>
    );
  return (
    <div className="grid h-7 grid-cols-[2.75rem_minmax(0,1fr)_3.75rem] items-center gap-2" title={tip}>
      {name}
      {bar}
      {box}
    </div>
  );
}

/** 這次開著的期間，哪幾塊被收起來了。面板關掉再開還記得。 */
const folded: Record<string, boolean> = {};

/** 面板裡的一塊：左邊箭頭收合，右邊開關。關著只剩標題；always：關著裡面也照樣看得到（裡面有不歸這個開關管的東西）。 */
export function Module({ id, title, tip, on, onToggle, side, always = false, children }: { id: string; title: string; tip?: string; on: boolean; onToggle?: (on: boolean) => void; side?: ReactNode; always?: boolean; children?: ReactNode }) {
  const [shut, setShut] = useState(!!folded[id]);
  const can = (on || always) && !!children;
  const open = can && !shut;
  const fold = () => {
    if (!can) return;
    folded[id] = !shut;
    setShut(!shut);
  };
  return (
    <section data-testid={`sound-${id}`} className="border-t border-fg/10 px-3 py-1.5">
      <header className="flex h-6 items-center gap-2">
        <button type="button" aria-expanded={can ? open : undefined} title={tip ? `${title}\n${tip}` : undefined} onClick={fold} className={`flex h-6 min-w-0 flex-1 items-center gap-1 text-left text-[13px] font-medium ${on ? "text-fg" : can ? "text-fg/55" : "cursor-default text-fg/55"}`} data-testid="sound-fold">
          <Icon icon={open ? ChevronDown : ChevronRight} size={14} className={can ? "text-fg/45" : "text-fg/20"} />
          {title}
        </button>
        <span className="flex items-center gap-1.5">{side}</span>
        {onToggle && <Switch label={title} on={on} onChange={onToggle} />}
      </header>
      {open && <div className="pb-0.5 pt-1">{children}</div>}
    </section>
  );
}

/** 播放時每一格跑一次；停下來跑最後一次（playing = false），好把畫面收乾淨。 */
export function useFrame(draw: (playing: boolean) => void): void {
  const playing = usePlayback((s) => s.playing);
  const fn = useRef(draw);
  useEffect(() => {
    fn.current = draw;
  });
  useEffect(() => {
    if (!playing) return fn.current(false);
    return subscribeTick(() => fn.current(true), TICK_PRIORITY.draw);
  }, [playing]);
}

/** 元件現在多寬。 */
export function useWidth<T extends Element>(start: number): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(start);
  useEffect(() => {
    if (!ref.current) return;
    const o = new ResizeObserver(([e]) => setW(Math.max(80, Math.round(e.contentRect.width))));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, w];
}
