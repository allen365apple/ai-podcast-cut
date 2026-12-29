// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音面板
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { SR } from "../../engine/mix";
import { heardSpectrum } from "../../engine/player";
import { useT } from "../../i18n";
import { eqCurve } from "../rack";
import { LIMITS, packSound, type SoundSpec } from "../spec";
import { regrab, tuneBand } from "../tune";
import { NumberBox, signed, useFrame, useWidth } from "./controls";

const TALL = 104;
/** 上下各多留一點，拉到底的點才看得到。 */
const REACH = 15;
const [LO, HI] = [20, 20_000];
const BANDS = ["低音", "中低", "中高", "高音"];
/** 頻譜：底下是 -85 dB，頂端是 -25 dB。 */
const FLOOR = -85;
const SPAN = 60;

const xOf = (hz: number, w: number) => (Math.log(hz / LO) / Math.log(HI / LO)) * w;
const hzOf = (x: number, w: number) => LO * (HI / LO) ** (x / w);
const yOf = (db: number) => TALL / 2 - (db / REACH) * (TALL / 2);
const clamp = (v: number, [lo, hi]: readonly [number, number, number]) => Math.max(lo, Math.min(hi, v));
/** 兩位有效數字，拖的時候才不會停在 3487 Hz 這種地方。 */
const tidy = (hz: number) => Number(hz.toPrecision(2));

/** EQ：四個點直接拖，背景是現在聲音的頻譜。 */
export default function EqGraph({ spec }: { spec: SoundSpec }) {
  const t = useT();
  const [ref, w] = useWidth<HTMLDivElement>(280);
  const spectrum = useRef<SVGPathElement>(null);
  const bins = useRef(new Float32Array(2048));
  const [picked, setPicked] = useState<number | null>(null);
  const bands = spec.eq.bands;

  useFrame((playing) => {
    if (!playing || !heardSpectrum(bins.current)) return void spectrum.current?.setAttribute("d", "");
    let d = `M0,${TALL}`;
    for (let x = 0; x <= w; x += 4) {
      // 每一點取它那一小段頻率裡最大的，高頻才不會抖成一片
      const [a, b] = [hzOf(x - 2, w), hzOf(x + 2, w)].map((hz) => Math.min(2047, Math.max(1, Math.round((hz / SR) * 4096))));
      let top = -200;
      for (let k = a; k <= b; k++) top = Math.max(top, bins.current[k]);
      d += `L${x},${(TALL - Math.max(0, Math.min(1, (top - FLOOR) / SPAN)) * TALL).toFixed(1)}`;
    }
    spectrum.current?.setAttribute("d", `${d}L${w},${TALL}Z`);
  });

  // 滾輪調寬窄。React 的 onWheel 擋不住捲動，要自己掛
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const i = Number((e.target as Element).getAttribute("data-band") ?? -1);
      if (i < 0) return;
      e.preventDefault();
      tuneBand(i, { q: clamp(Math.round(bands[i].q * Math.exp(-e.deltaY / 300) * 100) / 100, LIMITS.q) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [ref, bands]);

  const move = (i: number) => (e: PointerEvent<SVGCircleElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const b = ref.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(w, e.clientX - b.left));
    const db = ((TALL / 2 - (e.clientY - b.top)) / (TALL / 2)) * REACH;
    tuneBand(i, { hz: clamp(tidy(hzOf(x, w)), LIMITS.hz), db: clamp(Math.round(db * 2) / 2, LIMITS.db) });
  };

  const xs = Array.from({ length: Math.floor(w / 3) + 1 }, (_, i) => i * 3);
  const curve = eqCurve(packSound(spec), xs.map((x) => hzOf(x, w)));
  const line = xs.map((x, i) => `${x},${yOf(Math.max(-REACH * 2, curve[i])).toFixed(1)}`).join(" ");

  return (
    <>
      <div ref={ref} className="relative overflow-hidden rounded-sm bg-well" style={{ height: TALL }}>
        <svg width={w} height={TALL} className="block touch-none">
          <path ref={spectrum} className="fill-fg/12" />
          {[100, 1000, 10_000].map((hz) => (
            <g key={hz}>
              <line x1={xOf(hz, w)} x2={xOf(hz, w)} y1={0} y2={TALL} className="stroke-fg/8" />
              <text x={xOf(hz, w) + 3} y={TALL - 4} className="mono fill-fg/35 text-[9px]">
                {hz >= 1000 ? `${hz / 1000}k` : hz}
              </text>
            </g>
          ))}
          <line x1={0} x2={w} y1={TALL / 2} y2={TALL / 2} className="stroke-fg/15" />
          <polyline points={line} fill="none" className="stroke-accent" strokeWidth={1.75} />
          {bands.map((b, i) => (
            <circle
              key={i}
              data-band={i}
              cx={xOf(b.hz, w)}
              cy={yOf(b.db)}
              r={picked === i ? 7 : 5.5}
              className="cursor-grab fill-elevated stroke-accent active:cursor-grabbing"
              strokeWidth={2}
              onPointerEnter={() => setPicked(i)}
              onPointerLeave={() => setPicked(null)}
              onPointerDown={(e) => {
                regrab();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={move(i)}
              onDoubleClick={() => {
                regrab();
                tuneBand(i, { db: 0 });
              }}
            />
          ))}
        </svg>
        {picked !== null && (
          <span className="mono pointer-events-none absolute right-1.5 top-1 text-[10px] tabular-nums text-fg/70">
            {bands[picked].hz} Hz　{signed(bands[picked].db, 1)} dB　Q {bands[picked].q.toFixed(1)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-4 gap-1 pt-1.5" title={t("圖上的點可以直接拖\n點兩下歸零，滾輪調寬窄")}>
        {bands.map((b, i) => (
          <div key={i} className={`rounded-sm text-center ${picked === i ? "bg-fg/8" : ""}`}>
            <span className="text-[11px] text-fg/55">{t(BANDS[i])}</span>
            <NumberBox label={`${t(BANDS[i])} dB`} value={b.db} range={LIMITS.db} digits={1} unit="dB" className="h-5" onChange={(db) => tuneBand(i, { db })} />
            <NumberBox label={`${t(BANDS[i])} Hz`} value={b.hz} range={LIMITS.hz} unit="Hz" className="h-5" onChange={(hz) => tuneBand(i, { hz })} />
          </div>
        ))}
      </div>
    </>
  );
}
