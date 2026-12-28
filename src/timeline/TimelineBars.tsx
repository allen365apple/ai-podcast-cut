// 最後更新：2026-12-29 00:10（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：時間軸上面的播放列和工具列，夠寬就排成一行
import { useLayoutEffect, useRef, useState } from "react";
import TransportBar, { MonitorControls, PlayControls } from "../preview/TransportBar";
import { dragHandle, Grip } from "../shell/DockPanel";
import { Line } from "./SelectionBar";
import TimelineToolbar, { EditTools, ViewTools } from "./TimelineToolbar";

/**
 * 排成一行要的寬度：播放 320＋剪輯 205＋響度與跟隨 140＋磁吸與縮放 275，
 * 再留 400 多給選取之後接出來的那排按鈕和快轉時多出來的倍數。
 * 只看寬度，不看有沒有選東西：選取、播放的時候行數不會變，時間軸不會上下跳。
 */
export const ONE_ROW_MIN = 1400;

/** 時間軸上面的按鈕：夠寬排成一行，多出來的高度給波形；窄的時候（旁邊開著別的面板）分兩行，選取的按鈕才不會被切掉。 */
export default function TimelineBars() {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= ONE_ROW_MIN);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="shrink-0">
      {wide ? (
        <div {...dragHandle("timeline")} className="flex h-10 min-w-0 items-center gap-0.5 border-b border-fg/10 bg-panel pl-1 pr-2" data-testid="transport" data-one-row>
          <Grip />
          <span className="flex shrink-0 items-center gap-1">
            <PlayControls />
          </span>
          <Line />
          <EditTools />
          <span className="flex shrink-0 items-center gap-1">
            <MonitorControls />
          </span>
          <Line />
          <ViewTools />
        </div>
      ) : (
        <>
          <TransportBar />
          <TimelineToolbar />
        </>
      )}
    </div>
  );
}
