// 最後更新：2026-12-25 22:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增時間軸左邊的軌道名稱欄
import { LANE_LABEL } from "../analysis/overlays";
import { useT } from "../i18n";
import { LANE_H } from "./OverlayLanes";

/** 時間軸左邊的軌道名稱，高度跟右邊的每一條軌道對齊。 */
export default function TrackHeaders({ rulerH, captionH, waveH }: { rulerH: number; captionH: number; waveH: number }) {
  const t = useT();
  const rows: [string, string, number][] = [
    ["ST1", t("字幕"), captionH],
    ["A1", t("人聲"), waveH],
    ["A2", t(LANE_LABEL.music), LANE_H],
    ["A3", t(LANE_LABEL.sfx), LANE_H],
  ];
  return (
    <div className="w-[88px] shrink-0 select-none border-r border-fg/10" style={{ paddingTop: rulerH }}>
      {rows.map(([id, name, h]) => (
        <div key={id} className="flex items-center gap-1.5 border-t border-fg/10 px-1.5" style={{ height: h }}>
          <span className="w-8 rounded-sm border border-danger/60 bg-danger/15 text-center text-[10px] font-semibold leading-4 text-fg/85">{id}</span>
          <span className="truncate text-[11px] text-fg/65">{name}</span>
        </div>
      ))}
    </div>
  );
}
