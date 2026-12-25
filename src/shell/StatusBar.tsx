// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
import { useEffect } from "react";
import { Check, CircleDot } from "lucide-react";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useSettings } from "../store/settings";
import { formatMs } from "../time";
import { toOut } from "../timeline/axis";
import Icon from "../ui/Icon";
import { isDraftPath } from "../web/session";

/** 視窗聚焦時每 30 秒重探一次（ffmpeg / claude）。兩個殼各掛一份。 */
export function useProbeLoop(): void {
  const probeAll = useSettings((s) => s.probeAll);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hasFocus()) void probeAll();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [probeAll]);
}

/** 簡易模式的狀態列：時間與存檔狀態。專業模式併進工具列。 */
export default function StatusBar() {
  const t = useT();
  useProbeLoop();
  const currentMs = usePlayback((s) => s.currentMs);
  const axis = useTimeline((s) => s.axis);
  const dirty = useProject((s) => s.dirty);
  const path = useProject((s) => s.path);
  const state = dirty ? t("未儲存") : isDraftPath(path) ? t("已自動暫存") : t("已儲存");

  return (
    <div className="flex h-7 min-w-0 items-center border-t border-fg/10 bg-panel px-3 text-xs text-fg/50">
      <span className="mono">{formatMs(toOut(axis, currentMs))}</span>
      <span className={`ml-auto ${dirty ? "text-warning" : ""}`} title={path && !isDraftPath(path) ? `${state}\n${path}` : state}>
        <Icon icon={dirty ? CircleDot : Check} size={14} />
      </span>
    </div>
  );
}
