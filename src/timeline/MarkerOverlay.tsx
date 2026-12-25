// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：切開就是兩塊，可以點選、多選、拉邊緣
// 標記圖釘：畫在時間尺上，點一下跳過去、拖曳可以移動、右鍵有選單。
//
// 與拍線 / 播放線不同，這一層要吃滑鼠事件，所以用 DOM 而不是 canvas。
// 只畫可視範圍內的（40 分鐘的節目可以有上百個標記，全部掛 DOM 會拖慢捲動）。
import { useEffect, useRef, useState } from "react";
import type { Marker } from "../analysis/types";
import { MARKER_KIND_LABEL } from "../analysis/types";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { pxPerSecOf, useTimeline } from "../store/timeline";
import { formatMs } from "../time";
import { isCutAt, toOut, toSrc } from "./axis";

const COLORS: Record<Marker["kind"], string> = {
  standard: "bg-fg/60",
  chapter: "bg-accent",
  todo: "bg-warning",
};

export default function MarkerOverlay({
  markers,
  onMove,
  onMenu,
}: {
  markers: Marker[];
  onMove: (id: string, ms: number) => void;
  onMenu: (marker: Marker, x: number, y: number) => void;
}) {
  const t = useT();
  const px = useTimeline(pxPerSecOf);
  const viewStartMs = useTimeline((s) => s.viewStartMs);
  const width = useTimeline((s) => s.viewWidth);
  const axis = useTimeline((s) => s.axis);
  const snapMs = useTimeline((s) => s.snapMs);
  const seek = usePlayback((s) => s.seek);
  const [drag, setDrag] = useState<{ id: string; startX: number; startMs: number; ms: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  useEffect(() => {
    if (!drag) return;
    const onMoveEv = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setDrag({ ...d, ms: toSrc(axis, Math.max(0, toOut(axis, d.startMs) + ((e.clientX - d.startX) / px) * 1000)) });
    };
    const onUp = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d || Math.abs(d.ms - d.startMs) < 1) return;
      onMove(d.id, snapMs(d.ms));
    };
    window.addEventListener("mousemove", onMoveEv);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMoveEv);
      window.removeEventListener("mouseup", onUp);
    };
  }, [drag, px, axis, onMove, snapMs]);

  if (!markers.length) return null;

  return (
    <div className="absolute inset-x-0 top-0 h-4 z-[4]" style={{ pointerEvents: "none" }}>
      {markers.map((m) => {
        const ms = drag?.id === m.id ? drag.ms : m.ms;
        const at = toOut(axis, ms);
        const x = ((at - viewStartMs) / 1000) * px;
        // 標在剪掉的地方：跟著那一段一起不見，放回來就又出現
        if (x < -12 || x > width + 12 || isCutAt(axis, ms)) return null;
        const label = `${MARKER_KIND_LABEL[m.kind]}　${formatMs(at, { millis: false })}${m.title ? "　" + m.title : ""}`;
        return (
          <button
            key={m.id}
            type="button"
            title={t("{label}（拖曳移動 · 右鍵更多）", { label })}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              setDrag({ id: m.id, startX: e.clientX, startMs: m.ms, ms: m.ms });
            }}
            onClick={(e) => {
              e.stopPropagation();
              seek(m.ms);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onMenu(m, e.clientX, e.clientY);
            }}
            className="absolute top-0 -translate-x-1/2 flex flex-col items-center cursor-grab active:cursor-grabbing"
            style={{ left: x, pointerEvents: "auto" }}
          >
            <span className={`block w-2 h-2 rotate-45 ${COLORS[m.kind]} ${m.kind === "todo" && m.done ? "opacity-40" : ""}`} />
            <span className={`block w-px h-2.5 ${COLORS[m.kind]} opacity-60`} />
          </button>
        );
      })}
    </div>
  );
}
