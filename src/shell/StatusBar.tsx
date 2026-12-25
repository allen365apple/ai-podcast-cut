// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉停用功能的狀態
import { useEffect } from "react";
import { useSettings } from "../store/settings";

/** 視窗聚焦時每 30 秒重探一次（ffmpeg / AI）。 */
export function useProbeLoop(): void {
  const probeAll = useSettings((s) => s.probeAll);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hasFocus()) void probeAll();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [probeAll]);
}
