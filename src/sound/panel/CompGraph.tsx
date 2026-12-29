// 最後更新：2026-12-29 05:12（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：曲線圖畫出補償抬多高、限制器壓在哪
import { useRef, type PointerEvent } from "react";
import { heardLevels } from "../../engine/player";
import { useT } from "../../i18n";
import { compCurve } from "../rack";
import { LIMITS, type SoundSpec } from "../spec";
import { regrab, tuneComp } from "../tune";
import { signed, useFrame } from "./controls";

const LOW = -60;
const SIZE = 108;
/** 旁邊那條量「壓了多少」，滿格是這麼多 dB。 */
const FULL = 18;

const at = (db: number) =>
  ((Math.max(LOW, Math.min(0, db)) - LOW) / -LOW) * SIZE;
const STEPS = Array.from({ length: 61 }, (_, i) => LOW + i);

/**
 * 動態曲線：橫的是進來多大聲，直的是出去多大聲。亮點是現在的聲音，拖曳可以改臨界值。
 * 補償把整條線往上抬，限制器的上限是上面那條橫線，線碰到它就平了。
 */
export default function CompGraph({ comp, gainDb, ceilingDb }: { comp: SoundSpec["comp"]; gainDb: number; ceilingDb: number }) {
  const t = useT();
  const box = useRef<SVGSVGElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const seen = useRef({ low: 0, at: 0 });
  /** 進來 x dB，出去幾 dB：壓縮（開著才算）→ 補償 → 限制器。 */
  const out = (x: number, squeezed = comp.on ? compCurve(x, comp.threshold, comp.ratio) : x) => Math.min(ceilingDb, squeezed + gainDb);

  useFrame((playing) => {
    const r = playing ? heardLevels() : null;
    dot.current?.setAttribute("opacity", r && r.input > LOW ? "1" : "0");
    if (r) {
      dot.current?.setAttribute("cx", String(at(r.input)));
      dot.current?.setAttribute("cy", String(SIZE - at(out(r.input, r.input + r.squeeze))));
    }
    if (bar.current)
      bar.current.style.transform = `scaleY(${r ? Math.min(1, -r.squeeze / FULL) : 0})`;
    // 數字留最近 0.4 秒壓最多的，不然跳得太快看不清楚
    const now = performance.now();
    const s = seen.current;
    if (!r || r.squeeze <= s.low || now - s.at > 400) {
      seen.current = { low: r?.squeeze ?? 0, at: now };
      if (text.current)
        text.current.textContent = r ? signed(r.squeeze, 1) : "";
    }
  });

  const drag = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const b = box.current!.getBoundingClientRect();
    const db = LOW + ((e.clientX - b.left) / b.width) * -LOW;
    tuneComp("臨界值", {
      threshold: Math.max(
        LIMITS.threshold[0],
        Math.min(LIMITS.threshold[1], Math.round(db * 2) / 2),
      ),
    });
  };

  const path = STEPS.map(
    (x) =>
      `${at(x).toFixed(1)},${(SIZE - at(out(x))).toFixed(1)}`,
  ).join(" ");
  return (
    <div className="flex shrink-0 gap-1.5">
      <span
        className="flex"
        title={t(
          "壓縮曲線\n往右是進來的音量，往上是出去的音量\n轉彎的地方是臨界值，之後越平壓得越多\n補償把整條線往上抬；上面的橫線是限制器，碰到就平了",
        )}
      >
        <svg
          ref={box}
          width={SIZE}
          height={SIZE}
          aria-label={t("壓縮曲線")}
          className="cursor-ew-resize touch-none rounded-sm bg-well"
          onPointerDown={(e) => {
            regrab();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag(e);
          }}
          onPointerMove={drag}
        >
          <g className="stroke-fg/8">
            {[-40, -20].map((v) => (
              <g key={v}>
                <line x1={at(v)} x2={at(v)} y1={0} y2={SIZE} />
                <line x1={0} x2={SIZE} y1={SIZE - at(v)} y2={SIZE - at(v)} />
              </g>
            ))}
          </g>
          <line
            x1={0}
            y1={SIZE}
            x2={SIZE}
            y2={0}
            className="stroke-fg/15"
            strokeDasharray="2 3"
          />
          <line
            x1={at(comp.threshold)}
            x2={at(comp.threshold)}
            y1={0}
            y2={SIZE}
            className={comp.on ? "stroke-accent/45" : "stroke-fg/15"}
          />
          <line
            data-testid="sound-ceiling-line"
            x1={0}
            x2={SIZE}
            y1={SIZE - at(ceilingDb)}
            y2={SIZE - at(ceilingDb)}
            className="stroke-accent/45"
          />
          <polyline
            points={path}
            fill="none"
            className="stroke-accent"
            strokeWidth={1.75}
          />
          <circle ref={dot} r={3.5} opacity={0} className="fill-fg" />
        </svg>
      </span>
      <span
        className="relative w-6"
        style={{ height: SIZE }}
        title={t("現在壓了幾 dB")}
      >
        <span className="absolute inset-x-1.5 top-0 bottom-4 overflow-hidden rounded-xs bg-well">
          <span
            ref={bar}
            className="block h-full origin-top bg-warning"
            style={{ transform: "scaleY(0)" }}
          />
        </span>
        <span
          ref={text}
          className="mono absolute inset-x-0 bottom-0 text-center text-[10px] leading-3 tabular-nums text-fg/60"
        />
      </span>
    </div>
  );
}
