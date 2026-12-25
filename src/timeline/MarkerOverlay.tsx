// 最後更新：2026-12-26 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：小視窗抽出去跟章節共用
// 標記圖釘：釘在時間尺上。點一下打開小視窗（備註、顏色、刪除），拖曳移動。
//
// 這一層要吃滑鼠事件，所以用 DOM 而不是 canvas；只畫看得到的。
import { useEffect, useRef, useState } from "react";
import type { Marker } from "../analysis/types";
import { seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { useEdits } from "../store/edits";
import { usePlayback } from "../store/playback";
import { pxPerSecOf, useTimeline } from "../store/timeline";
import { formatMs } from "../time";
import { colorOf } from "../tracks/colors";
import { toOut, toSrc, type Derived } from "../tracks/derive";
import { RULER_H, snapBy, snapPoints } from "./geometry";
import TagPanel, { TAG_PANEL_W } from "./TagPanel";

const SNAP_PX = 7;
const DRAG_PX = 3;

export default function MarkerOverlay({ mediaId, markers, d }: { mediaId: string; markers: Marker[]; d: Derived }) {
  const t = useT();
  const px = useTimeline(pxPerSecOf);
  const viewStartMs = useTimeline((s) => s.viewStartMs);
  const width = useTimeline((s) => s.viewWidth);
  const [drag, setDrag] = useState<{ id: string; ms: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const press = (e: React.PointerEvent, m: Marker) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = toOut(d, m.ms);
    let to: number | null = null;
    const snaps = useTimeline.getState().snap ? snapPoints(d.tl, () => false, [usePlayback.getState().outMs]) : [];
    const move = (ev: PointerEvent) => {
      if (to === null && Math.abs(ev.clientX - e.clientX) < DRAG_PX) return;
      const out = Math.min(d.outMs, Math.max(0, from + ((ev.clientX - e.clientX) / px) * 1000));
      to = toSrc(d, out + (snapBy(snaps, [out], (SNAP_PX / px) * 1000)?.by ?? 0));
      setDrag({ id: m.id, ms: to });
    };
    const end = (ev?: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      stop.current = null;
      setDrag(null);
      if (!ev) return;
      if (to !== null) return useEdits.getState().updateMarker(mediaId, m.id, { ms: Math.round(to) });
      seekSrc(m.ms);
      setOpen(m.id);
    };
    const cancel = () => end();
    stop.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
  };

  if (!markers.length) return null;
  const xOf = (ms: number) => ((toOut(d, ms) - viewStartMs) / 1000) * px;
  // 標在剪掉的地方：跟著那一段一起不見，放回來就又出現
  const gone = (ms: number) => d.cuts.some((c) => c.startMs <= ms && ms < c.endMs);
  const editing = markers.find((m) => m.id === open);

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-[7] h-4">
      {markers.map((m) => {
        const ms = drag?.id === m.id ? drag.ms : m.ms;
        const x = xOf(ms);
        if (x < -12 || x > width + 12 || gone(ms)) return null;
        return (
          <button
            key={m.id}
            type="button"
            data-marker={m.id}
            title={[formatMs(toOut(d, ms), { millis: false }), m.title].filter(Boolean).join("\n")}
            onPointerDown={(e) => press(e, m)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setOpen(m.id);
            }}
            className="pointer-events-auto absolute top-0 flex -translate-x-1/2 cursor-pointer flex-col items-center px-1"
            style={{ left: x }}
          >
            <span className="block h-2.5 w-2.5 rotate-45 rounded-[2px]" style={{ background: colorOf(m.color) }} />
            <span className="block h-2 w-px opacity-70" style={{ background: colorOf(m.color) }} />
          </button>
        );
      })}
      {editing && !gone(editing.ms) && (
        <TagPanel
          key={editing.id}
          label={t("標記")}
          title={editing.title}
          placeholder={t("備註")}
          color={editing.color ?? 0}
          left={Math.min(Math.max(4, xOf(editing.ms) - 20), Math.max(4, width - TAG_PANEL_W - 4))}
          top={RULER_H + 2}
          removeLabel={t("移除標記")}
          onTitle={(title) => useEdits.getState().updateMarker(mediaId, editing.id, { title })}
          onColor={(color) => useEdits.getState().updateMarker(mediaId, editing.id, { color })}
          onRemove={() => useEdits.getState().removeMarker(mediaId, editing.id)}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
