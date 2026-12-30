// 最後更新：2026-12-31 05:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：右鍵選單登記起來，AI 助手才講得出裡面有什麼
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArchiveRestore, Bot, Eraser, Flag, FoldHorizontal, ListPlus, Palette, Play, Slice, SquareDashed, Trash, Undo2, VolumeX, WandSparkles, ZoomIn } from "lucide-react";
import { clearSelectedLane, dropEmptyLanes, laneState, patchSelectedLane } from "../stems/actions";
import { emptyStems, lanesOf } from "../stems/model";
import { askClips, askLane, askSeam } from "../assistant/ask";
import { effectLabel, type AudioEffect } from "../analysis/effects";
import { joinSpot } from "../analysis/join";
import type { Marker } from "../analysis/types";
import { openSettings } from "../commands/appActions";
import { menuOf, selectionMenuItems } from "../commands/menuModel";
import { formatShortcut } from "../commands/shortcut";
import { ownXfade, xfadeFit } from "../engine/mix";
import { playRange } from "../engine/player";
import { useT } from "../i18n";
import { restoreAnalysis } from "../pipeline/analyze";
import { runJoin } from "../pipeline/join";
import { ensureLocalAnalysis } from "../pipeline/waveform";
import { useEdits } from "../store/edits";
import { selectActiveMedia, useProject } from "../store/project";
import { hasMarks, pxPerSecOf, useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { formatMs } from "../time";
import * as T from "../timeline/actions";
import { chapterColorItems } from "../timeline/chapterMenu";
import EmptyTimeline from "../timeline/EmptyTimeline";
import OverviewStrip from "../timeline/OverviewStrip";
import Timeline, { type WaveMenuInfo } from "../timeline/Timeline";
import { laneLabel } from "../timeline/TrackHeaders";
import TimelineBars from "../timeline/TimelineBars";
import WaveContextMenu, { type MenuItem } from "../timeline/WaveContextMenu";
import { sourceMs, useDerived } from "../tracks/current";
import { toSrc } from "../tracks/derive";
import { continuous, endOf, findClip, type Clip } from "../tracks/model";
import { XfadeIcon } from "../ui/icons";
import { useRightClick } from "../ui/rightClick";

const EMPTY_E: AudioEffect[] = [];
const EMPTY_MK: Marker[] = [];
/** 聽接點時前後各播多久。 */
const AROUND_MS = 2000;

/** 時間軸那一塊：播放列、時間軸工具、時間軸、總覽，以及時間軸的右鍵選單。多高由版面決定，時間軸拿扣掉上下幾列之後剩下的。 */
export default function Workspace() {
  const t = useT();
  const active = useProject(selectActiveMedia);
  const mediaId = active?.id ?? null;
  const d = useDerived(mediaId);
  const transcript = useTranscript((s) => (mediaId ? s.byMedia[mediaId] ?? null : null));
  const local = useTranscript((s) => s.local);
  const media = useProject((s) => s.media);
  const effects = useEdits((s) => (mediaId ? s.effects[mediaId] ?? EMPTY_E : EMPTY_E));
  const markers = useEdits((s) => (mediaId ? s.markers[mediaId] ?? EMPTY_MK : EMPTY_MK));
  const [menu, setMenu] = useState<WaveMenuInfo | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mediaId]);

  // 看全長時不用總覽，那一條的高度給時間軸：放大縮小時，上面的按鈕跟逐字稿才不會跟著跳
  const whole = useTimeline((s) => (s.viewWidth / pxPerSecOf(s)) * 1000 >= d.outMs - 1);

  // 用到的每個音檔都要有波形。算不出來會留在工作清單，畫面上看得到
  const stems = useEdits((s) => (mediaId ? s.stems[mediaId] : undefined));
  const used = useMemo(() => [...new Set([mediaId, ...d.tl.tracks.flatMap((x) => x.clips.map((c) => c.mediaId)), ...(stems?.list ?? []).flatMap((x) => (x.mediaId ? [x.mediaId] : []))])], [mediaId, d.tl, stems]);
  useEffect(() => {
    for (const m of media) if (m.probe && used.includes(m.id) && !local[m.id]) void ensureLocalAnalysis(m.id).catch(() => {});
  }, [media, used, local]);

  useEffect(() => {
    if (active?.analysis === "ready") void restoreAnalysis(active.id);
  }, [active?.id, active?.analysis]);

  // 講「按右鍵有什麼」的時候，用播放線附近那一段當例子
  const likely = useRef<() => MenuItem[]>(() => []);
  useRightClick("clip", mediaId ? { where: t("時間軸的片段上"), items: () => likely.current(), el: () => boxRef.current } : null);

  if (!active || !mediaId) return <EmptyTimeline />;

  const fit: MenuItem = { label: t("符合畫面"), icon: ZoomIn, shortcut: formatShortcut("Shift+Z"), onClick: useTimeline.getState().toggleFit };

  /** 接點：聽、放回來、AI 接順；只是切開的可以接回去。 */
  const seamItems = (left: Clip): MenuItem[] => {
    const f = findClip(d.tl, left.id);
    const right = f?.track.clips[f.index + 1];
    if (!f || !right) return [];
    const ms = endOf(left);
    const hear: MenuItem = { label: t("聽接起來的樣子"), icon: Play, onClick: () => playRange(Math.max(0, ms - AROUND_MS), Math.min(d.outMs, ms + AROUND_MS)) };
    // 交叉淡化：沒有就可以加，加過的可以拿掉
    const fade: MenuItem[] = endOf(left) > right.startMs
      ? [{ label: t("拿掉交叉淡化"), icon: Eraser, shortcut: useTimeline.getState().seam === right.id ? "Delete" : undefined, onClick: () => void T.setXfade(right.id, null) }]
      : ownXfade(left, right)
        ? [{ label: t("拿掉交叉淡化"), icon: Eraser, shortcut: useTimeline.getState().seam === right.id ? "Delete" : undefined, onClick: () => void T.setXfade(right.id, null) }]
        : xfadeFit(left, right, sourceMs)
          ? [{ label: t("加上交叉淡化"), icon: XfadeIcon, shortcut: "T", onClick: () => void T.addXfade([right.id]) }]
          : [];
    if (continuous(left, right)) return [hear, ...fade, { label: t("接回去"), icon: Undo2, onClick: () => void T.mergeClips(left.id) }];
    const cut = f.trackIndex === 0 && left.mediaId === mediaId && right.mediaId === mediaId ? d.cuts.find((c) => c.startMs === left.outMs && c.endMs === right.inMs) : undefined;
    if (!cut) return [hear, ...fade];
    return [
      hear,
      ...fade,
      ...(cut.join
        ? [{ label: t("還原接點"), icon: Undo2, onClick: () => T.revertJoin(mediaId, cut) }]
        : transcript && joinSpot(transcript, d.cuts, cut)
          ? [{ label: t("讓 AI 接順"), icon: WandSparkles, onClick: () => void runJoin(mediaId, cut.id) }]
          : []),
      { label: t("放回來（{len}）", { len: formatMs(cut.endMs - cut.startMs, { millis: false }) }), icon: ArchiveRestore, onClick: () => void T.restoreRange(mediaId, cut) },
    ];
  };

  /** 「問 AI」：把點到的東西（時間碼、哪一軌、那裡的字幕）放進 AI 助手的輸入框。 */
  const ask = (run: () => unknown): MenuItem[] => [{ label: t("問 AI"), icon: Bot, title: t("把這一段交給 AI 助手，接著打字問它"), dataId: "ask-ai", onClick: () => void run() }, { separator: true }];

  /** 每一種右鍵選單最後都有：有分軌的「拆開來修」、標著入點出點時的「清除」。 */
  const menuItems = (info: WaveMenuInfo): MenuItem[] => {
    const items = baseItems(info);
    return [
      ...items,
      ...(stems?.list.length && !info.seam ? menuOf("edit.unlinkLanes") : []),
      ...(hasMarks() ? menuOf("select.clearMarks") : []),
    ];
  };
  const baseItems = (info: WaveMenuInfo): MenuItem[] => {
    const seam = info.seam ? seamItems(info.seam) : [];
    if (seam.length) return [...ask(() => askSeam(mediaId, info.seam!.id)), ...seam];
    // 分軌拆開來修，點在其中一條上：只有那一條的事
    const lane = info.lane ? useTimeline.getState().lane : null;
    if (lane) {
      const st = laneState(mediaId, lane);
      const lanes = lanesOf(mediaId, stems);
      const which = lanes.find((l) => l.id === lane.lane);
      return [
        ...ask(() => askLane(mediaId, lane, which ? laneLabel(t, lanes, which) : "")),
        { label: st.muted ? t("這一段取消靜音") : t("只有這一條的這一段靜音"), icon: VolumeX, shortcut: st.muted ? undefined : "Delete", onClick: () => void patchSelectedLane(st.muted ? "clear" : null, st.muted ? "還原這一條的這一段" : "靜音這一條的這一段") },
        { label: t("這一段回到沒改過"), icon: ArchiveRestore, shortcut: "R", disabled: !st.any, onClick: () => void clearSelectedLane() },
        { label: t("只播這一段"), icon: Play, onClick: () => playRange(lane.startMs, lane.endMs) },
        { separator: true },
        // 切一刀、下標記是整個片段的事，拆開的時候一樣要找得到
        ...(info.clip ? [{ label: t("在這裡切一刀"), icon: Slice, onClick: () => void T.splitClip(info.clip!.id, info.ms) } as MenuItem] : []),
        { label: t("在這裡下標記"), icon: Flag, onClick: () => (useTimeline.getState().flashAt(info.ms, true), void useEdits.getState().addMarker(mediaId, toSrc(d, info.ms))) },
        { separator: true },
        fit,
      ];
    }
    const empties = emptyStems(stems).length;
    // 空的聲道不會每次都有，有的時候才出現
    const tidy = empties ? [{ label: t("拿掉空的聲道（{n}）", { n: empties }), icon: Eraser, onClick: () => dropEmptyLanes(mediaId) } as MenuItem] : [];
    const extra = [{ label: t("在這裡下標記"), icon: Flag, onClick: () => (useTimeline.getState().flashAt(info.ms, true), void useEdits.getState().addMarker(mediaId, toSrc(d, info.ms))) } as MenuItem];
    if (!info.clip) {
      return [
        ...(info.gap ? [{ label: t("收掉空白"), icon: FoldHorizontal, shortcut: "Delete", onClick: () => void T.closeGap(info.gap!.track, info.gap!) } as MenuItem, { separator: true } as MenuItem] : []),
        { label: t("全選"), icon: SquareDashed, shortcut: formatShortcut("Ctrl+A"), onClick: T.selectAll },
        ...extra,
        { label: t("新增音軌"), icon: ListPlus, onClick: () => T.addTrack() },
        ...tidy,
        { separator: true },
        fit,
      ];
    }
    const clip = info.clip;
    const fx = info.effectId ? effects.find((x) => x.id === info.effectId) : undefined;
    // 點在選起來的其中一段上，問的是選的全部
    const picked = useTimeline.getState().clips;
    return [
      ...ask(() => askClips(mediaId, picked.includes(clip.id) ? picked : [clip.id])),
      ...selectionMenuItems(),
      { separator: true },
      ...(T.selectedSource().length ? [{ label: t("章節顏色"), icon: Palette, children: chapterColorItems } as MenuItem] : []),
      ...(fx ? [{ label: t("移除「{name}」", { name: effectLabel(fx) }), icon: Trash, onClick: () => useEdits.getState().removeEffect(mediaId, fx.id) } as MenuItem] : []),
      { label: t("在這裡切一刀"), icon: Slice, onClick: () => void T.splitClip(clip.id, info.ms) },
      ...extra,
      ...tidy,
      { separator: true },
      fit,
    ];
  };

  likely.current = () => baseItems({ x: 0, y: 0, ms: 0, clip: d.tl.tracks[0].clips[0] ?? null, seam: null, gap: null, lane: false, effectId: null });

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-panel" data-testid="timeline-panel">
      <TimelineBars />
      <div ref={boxRef} className="relative min-h-0 flex-1 bg-well border-b border-fg/10" data-testid="timeline-box">
        {height > 0 && <Timeline
          mediaId={mediaId}
          d={d}
          height={height}
          transcript={transcript}
          effects={effects}
          markers={markers}
          onContextMenu={setMenu}
          onRetry={() => void ensureLocalAnalysis(mediaId).catch(() => {})}
          onOpenSettings={(focus) => openSettings(focus ?? null)}
        />}
        {menu && <WaveContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(null)} />}
      </div>
      {!whole && <OverviewStrip mediaId={mediaId} />}
    </div>
  );
}
