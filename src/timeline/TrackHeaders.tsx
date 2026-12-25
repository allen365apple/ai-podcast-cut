// 最後更新：2026-12-25 22:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：軌道名稱改成圖示，欄位變窄
import { LANE_LABEL } from "../analysis/overlays";
import { Captions, Mic, Music, Volume2, type LucideIcon } from "lucide-react";
import { useT } from "../i18n";
import Icon from "../ui/Icon";
import { LANE_H } from "./OverlayLanes";

/** 時間軸左邊的軌道名稱，高度跟右邊的每一條軌道對齊。 */
export default function TrackHeaders({ rulerH, captionH, waveH }: { rulerH: number; captionH: number; waveH: number }) {
  const t = useT();
  const rows: [string, string, LucideIcon, number][] = [
    ["ST1", t("字幕"), Captions, captionH],
    ["A1", t("人聲"), Mic, waveH],
    ["A2", t(LANE_LABEL.music), Music, LANE_H],
    ["A3", t(LANE_LABEL.sfx), Volume2, LANE_H],
  ];
  return (
    <div className="w-16 shrink-0 select-none border-r border-fg/10" style={{ paddingTop: rulerH }}>
      {rows.map(([id, name, icon, h]) => (
        <div key={id} title={name} className="flex items-center justify-center gap-1.5 border-t border-fg/10" style={{ height: h }}>
          <span className="mono w-6 text-[11px] text-fg/50">{id}</span>
          <Icon icon={icon} size={16} className="text-fg/70" />
        </div>
      ))}
    </div>
  );
}
