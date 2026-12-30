// 最後更新：2026-12-30 13:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：分成錄音、音效配樂兩區，各有標題列和「＋」；換順序只在自己那一區
import { useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, AudioLines, Captions, ChevronDown, ChevronRight, Ellipsis, Eraser, FoldHorizontal, Headphones, Lock, LockOpen, Mic, Music, Palette, Pencil, Plus, Rows3, SquareDashed, Trash2, TrendingDown, TriangleAlert, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { addStems } from "../commands/appActions";
import { menuOf } from "../commands/menuModel";
import { useT } from "../i18n";
import { useEdits } from "../store/edits";
import { useSolo } from "../store/solo";
import { useTimeline } from "../store/timeline";
import { dropEmptyLanes, listenTo, removeLanes, setLane } from "../stems/actions";
import { audible, GAIN as LANE_GAIN, lanesOf, MIX, type Lane } from "../stems/model";
import type { Timeline, Track } from "../tracks/model";
import { trackName } from "../tracks/names";
import { audioFrom } from "../tracks/zones";
import { emptyTracks, hasGaps } from "../tracks/ops";
import { uiConfirm } from "../ui";
import { Button, Icon, IconButton, Slider } from "../ui/index";
import * as T from "./actions";
import { follow } from "./follow";
import { CAPTION_H, DIVIDER_PX, HEAD_H, laneBands, laneSizes, pullLane, rowAt, RULER_H, STRIP_H, type Heads, type Row } from "./geometry";
import WaveContextMenu, { type MenuItem } from "./WaveContextMenu";

/** 這麼高才放得下兩行。 */
const TWO_LINES = 52;
/** 左邊這一欄窄到這個寬度以下，就先收起音量，把位子讓給名字和按鈕。 */
const GAIN_W = 150;
/** 分軌那幾條同一列還有 S、M、鎖，要寬一點才放得下。 */
const LANE_GAIN_W = 168;
const GAIN = { min: -30, max: 12 };

/** 時間軸左邊：每條軌的名字、靜音、閃避、鎖定與音量。拖名字換順序，拉分隔線改高度。 */
export default function TrackHeaders({ mediaId, tl, rows, heads, height, top, onDivider, onDividerReset }: { mediaId: string; tl: Timeline; rows: readonly Row[]; heads: Heads; height: number; top: number; onDivider: (e: ReactPointerEvent, i: number) => void; onDividerReset: (i: number) => void }) {
  const t = useT();
  const viewTop = useTimeline((s) => s.viewTop);
  const box = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const stems = useEdits((s) => s.stems[mediaId]);
  const solo = useSolo((s) => s.ids[mediaId]);
  /** 主錄音的分軌：混音加每支麥克風。 */
  const lanes = useMemo(() => lanesOf(mediaId, stems), [mediaId, stems]);
  const heard = useMemo(() => new Set(audible(lanes, solo).map((l) => l.id)), [lanes, solo]);
  /** 每條分軌想佔多高；收起來 = 只留混音。只是畫面的排法，跟聽不聽得到沒有關係。 */
  const laneH = useTimeline((s) => s.laneH[mediaId]);
  const headW = useTimeline((s) => s.headW);
  const folded = useTimeline((s) => s.laneFold.includes(mediaId));
  const sizes = useMemo(() => laneSizes(lanes.map((l) => l.id), laneH, folded), [lanes, laneH, folded]);
  const saveSizes = (next: readonly number[]) => useTimeline.getState().setLaneH(mediaId, Object.fromEntries(lanes.map((l, i) => [l.id, next[i]])));
  /** 拉兩條分軌中間的線。 */
  const laneDivider = (e: ReactPointerEvent, i: number) => {
    const rowH = rows[0]?.h;
    if (e.button !== 0 || !rowH) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const from = sizes;
    follow(
      e,
      (ev) => saveSizes(pullLane(rowH, from, i, ev.clientY - e.clientY)),
      () => {},
    );
  };
  const [laneMenu, setLaneMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [laneRenaming, setLaneRenaming] = useState<string | null>(null);
  /** 正在拖的軌道會放到第幾條。 */
  const [move, setMove] = useState<{ id: string; to: number } | null>(null);

  /** 這條軌可以排在第幾條到第幾條：只在自己那一區，主要錄音固定在最上面。 */
  const spanOf = (id: string): [number, number] => {
    const line = audioFrom(tl);
    return tl.tracks.findIndex((x) => x.id === id) < line ? [1, line - 1] : [line, tl.tracks.length - 1];
  };
  const reorder = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || rows[0]?.id === id) return;
    let to = -1;
    const [lo, hi] = spanOf(id);
    follow(
      e,
      (ev) => {
        if (to < 0 && Math.abs(ev.clientY - e.clientY) < 5) return;
        to = Math.min(hi, Math.max(lo, rowAt(rows, ev.clientY - box.current!.getBoundingClientRect().top - top + viewTop)));
        setMove({ id, to });
      },
      (ok) => {
        setMove(null);
        if (ok && to > 0) T.reorderTrack(id, to);
      },
    );
  };

  const remove = async (x: Track) => {
    if (x.locked) return T.sayLocked();
    if (!x.clips.length || (await uiConfirm(t("「{name}」上面還有 {n} 段聲音，要一起刪掉嗎？", { name: trackName(tl, x.id), n: x.clips.length }), { danger: true }))) T.removeTrack(x.id);
  };

  const items = (id: string): MenuItem[] => {
    const i = tl.tracks.findIndex((x) => x.id === id);
    const x = tl.tracks[i];
    if (!x) return [];
    const empty = emptyTracks(tl).length;
    const [lo, hi] = spanOf(id);
    return [
      { label: t("重新命名"), icon: Pencil, onClick: () => setRenaming(id) },
      { label: t("選取整條軌"), icon: SquareDashed, disabled: !x.clips.length, onClick: () => T.selectTrack(id) },
      ...(i ? [] : [{ label: t("收掉空白"), icon: FoldHorizontal, disabled: !hasGaps(x), onClick: T.closeAllGaps } as MenuItem]),
      ...(i ? [] : mainItems(x)),
      { separator: true },
      ...(i ? [{ label: t("上面加一條軌"), icon: Plus, onClick: () => T.addTrack({ id, where: "above" }) } as MenuItem] : []),
      { label: t("下面加一條軌"), icon: Plus, onClick: () => T.addTrack({ id, where: "below" }) },
      ...(i
        ? ([
            { separator: true },
            { label: t("往上移"), icon: ArrowUp, disabled: i <= lo, onClick: () => T.reorderTrack(id, i - 1) },
            { label: t("往下移"), icon: ArrowDown, disabled: i >= hi, onClick: () => T.reorderTrack(id, i + 1) },
            { separator: true },
            { label: t("刪除音軌"), icon: Trash2, danger: true, onClick: () => void remove(x) },
          ] as MenuItem[])
        : []),
      ...(empty ? [...(i ? [] : [{ separator: true } as MenuItem]), { label: t("刪除空的音軌（{n}）", { n: empty }), icon: Trash2, onClick: T.removeEmptyTracks } as MenuItem] : []),
    ];
  };

  const empties = lanes.filter((l) => !l.mediaId).length;
  const mics = lanes.filter((l) => l.id !== MIX && l.mediaId);
  /** 主軌才有的：分軌。有分軌時靜音、鎖定的按鈕讓位給每一條，改放這裡。 */
  const mainItems = (x: Track): MenuItem[] => [
    { separator: true },
    { label: t("加入分軌錄音…"), icon: AudioLines, onClick: () => void addStems() },
    ...(lanes.length
      ? ([
          ...(mics.length
            ? [
                { label: t("只聽混音"), icon: Headphones, disabled: heard.has(MIX) && !mics.some((l) => heard.has(l.id)), onClick: () => listenTo(mediaId, "mix") },
                { label: t("改聽各支麥克風"), icon: Headphones, disabled: !heard.has(MIX) && mics.every((l) => heard.has(l.id)), onClick: () => listenTo(mediaId, "mics") },
              ]
            : []),
          { label: t("拿掉空的聲道（{n}）", { n: empties }), icon: Eraser, disabled: !empties, onClick: () => dropEmptyLanes(mediaId) },
          { separator: true },
          { label: x.muted ? t("取消靜音") : t("靜音"), icon: x.muted ? Volume2 : VolumeX, onClick: () => T.setTrack(x.id, { muted: !x.muted }, "靜音音軌") },
          { label: x.locked ? t("解除鎖定") : t("鎖定"), icon: x.locked ? LockOpen : Lock, onClick: () => T.setTrack(x.id, { locked: !x.locked }, "鎖定音軌") },
          // 有分軌之後整條主軌的音量沒有拉桿了；之前調過的不能變成看不到的差距
          ...(x.gainDb ? [{ label: t("整條主軌的音量歸零（現在 {db} dB）", { db: `${x.gainDb > 0 ? "+" : ""}${x.gainDb}` }), icon: Volume2, onClick: () => T.setTrack(x.id, { gainDb: 0 }, "音軌音量") } as MenuItem] : []),
        ] as MenuItem[])
      : []),
  ];
  const laneItems = (id: string): MenuItem[] => {
    const l = lanes.find((x) => x.id === id);
    if (!l) return [];
    return [
      ...menuOf("edit.unlinkLanes"),
      { separator: true },
      { label: t("重新命名"), icon: Pencil, onClick: () => setLaneRenaming(id) },
      ...(id === MIX ? [] : [{ label: t("拿掉這一條"), icon: Trash2, danger: true, onClick: () => (l.locked ? T.sayLocked() : removeLanes(mediaId, [id], "拿掉分軌")) } as MenuItem]),
      { separator: true },
      { label: t("每一條一樣高"), icon: Rows3, disabled: !laneH || folded, onClick: () => useTimeline.getState().setLaneH(mediaId, null) },
      { separator: true },
      { label: t("拿掉空的聲道（{n}）", { n: empties }), icon: Eraser, disabled: !empties, onClick: () => dropEmptyLanes(mediaId) },
      { label: t("加入分軌錄音…"), icon: AudioLines, onClick: () => void addStems() },
    ];
  };

  const width = headW ?? (lanes.length ? 176 : 152);
  const widen = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    // 抓住指標，拖到別的東西上面游標也不會變
    e.currentTarget.setPointerCapture(e.pointerId);
    follow(e, (ev) => useTimeline.getState().setHeadW(width + ev.clientX - e.clientX), () => {});
  };

  const line = move && rows[move.to];
  return (
    <div ref={box} className="relative shrink-0 select-none overflow-hidden border-r border-fg/10" style={{ height, width }} data-testid="track-headers">
      <div className="absolute inset-x-0" style={{ top: top - viewTop }}>
        <ZoneHead top={heads.voice} icon={Mic} name={t("錄音")} add={t("新增錄音軌")} cmd="edit.addVoiceTrack" onAdd={() => T.addTrack(null, "voice")} />
        <ZoneHead top={heads.audio} icon={Music} name={t("音效配樂")} add={t("新增音軌")} cmd="edit.addTrack" onAdd={() => T.addTrack()} />
        {tl.tracks.map((x, i) =>
          i === 0 && lanes.length ? (
            <LaneHeads
              key={x.id}
              track={x}
              row={rows[0]}
              mediaId={mediaId}
              lanes={lanes}
              sizes={sizes}
              gain={width >= LANE_GAIN_W}
              onFold={() => useTimeline.getState().toggleLaneFold(mediaId)}
              onLaneDivider={laneDivider}
              onLaneReset={() => useTimeline.getState().setLaneH(mediaId, null)}
              heard={heard}
              solo={solo}
              renaming={laneRenaming}
              onRenaming={setLaneRenaming}
              onLaneMenu={(id, px, py) => setLaneMenu({ id, x: px, y: py })}
              onMenu={(px, py) => setMenu({ id: x.id, x: px, y: py })}
              onDivider={tl.tracks.length > 1 ? (e) => onDivider(e, 0) : undefined}
              onDividerReset={() => onDividerReset(0)}
            />
          ) : (
          <Head
            key={x.id}
            track={x}
            row={rows[i]}
            name={trackName(tl, x.id)}
            main={i === 0}
            gain={width >= GAIN_W}
            lifted={move?.id === x.id}
            renaming={renaming === x.id}
            onRename={(name) => {
              setRenaming(null);
              if (name !== null && name !== (x.name ?? "")) T.setTrack(x.id, { name }, "重新命名音軌");
            }}
            onEdit={() => setRenaming(x.id)}
            onMenu={(px, py) => setMenu({ id: x.id, x: px, y: py })}
            onGrab={(e) => reorder(e, x.id)}
            onDivider={i < tl.tracks.length - 1 ? (e) => onDivider(e, i) : undefined}
            onDividerReset={() => onDividerReset(i)}
          />
          ),
        )}
        {line && <div className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-accent" style={{ top: (move.to > tl.tracks.findIndex((x) => x.id === move.id) ? line.top + line.h : line.top) - 1 }} />}
      </div>
      <div className="absolute inset-x-0 top-0 bg-well" style={{ height: top }}>
        <div title={t("字幕")} className="absolute inset-x-0 flex items-center gap-2 border-y border-fg/10 px-2 text-fg/60" style={{ top: RULER_H, height: CAPTION_H }}>
          <Icon icon={Captions} size={15} />
        </div>
        {top > RULER_H + CAPTION_H && (
          <div title={t("章節")} className="absolute inset-x-0 bottom-0 flex items-center border-b border-fg/10 px-2 text-fg/60" style={{ height: STRIP_H }}>
            <Icon icon={Palette} size={14} />
          </div>
        )}
      </div>
      <div
        title={`${t("拉動改變寬度")}\n${t("按兩下還原")}`}
        role="separator"
        aria-orientation="vertical"
        data-testid="track-headers-edge"
        onPointerDown={widen}
        onDoubleClick={() => useTimeline.getState().setHeadW(null)}
        className="absolute inset-y-0 right-0 z-20 w-1 cursor-col-resize touch-none hover:bg-accent/50 active:bg-accent"
      />
      {menu && <WaveContextMenu x={menu.x} y={menu.y} items={items(menu.id)} onClose={() => setMenu(null)} />}
      {laneMenu && <WaveContextMenu x={laneMenu.x} y={laneMenu.y} items={laneItems(laneMenu.id)} onClose={() => setLaneMenu(null)} />}
    </div>
  );
}

/** 一區的標題列：這一區是什麼、在這一區多開一條軌。 */
function ZoneHead({ top, icon, name, add, cmd, onAdd }: { top: number; icon: LucideIcon; name: string; add: string; cmd: string; onAdd: () => void }) {
  return (
    <div className="absolute inset-x-0 flex items-center gap-1.5 border-b border-fg/10 bg-fg/6 pl-2 pr-1.5 text-fg/70" style={{ top, height: HEAD_H }}>
      <Icon icon={icon} size={13} />
      <span className="min-w-0 flex-1 truncate text-[11px] leading-none">{name}</span>
      <IconButton icon={Plus} label={add} iconSize={13} box="h-[18px] w-6" data-cmd={cmd} onClick={onAdd} />
    </div>
  );
}

function Head({
  track: x,
  row,
  name,
  main,
  gain,
  lifted,
  renaming,
  onRename,
  onEdit,
  onMenu,
  onGrab,
  onDivider,
  onDividerReset,
}: {
  track: Track;
  row: Row | undefined;
  name: string;
  main: boolean;
  /** 放得下音量才畫。 */
  gain: boolean;
  lifted: boolean;
  renaming: boolean;
  onRename: (name: string | null) => void;
  onEdit: () => void;
  onMenu: (x: number, y: number) => void;
  onGrab: (e: ReactPointerEvent) => void;
  /** 下面還有軌道才有分隔線可以拉。 */
  onDivider?: (e: ReactPointerEvent) => void;
  onDividerReset: () => void;
}) {
  const t = useT();
  /** 一次拖曳一個編號，整次只算一筆復原。 */
  const pull = useRef(0);
  if (!row) return null;
  const two = row.h >= TWO_LINES;
  const db = x.gainDb ?? 0;
  const toggle = (icon: LucideIcon, label: string, on: boolean, patch: Partial<Track>, what: string, tone = "") => (
    <IconButton icon={icon} label={label} active={on} iconSize={14} box="h-6 w-6" className={on ? tone : ""} data-track-action={what} onClick={() => T.setTrack(x.id, patch, what)} />
  );
  const buttons = (
    <>
      {toggle(x.muted ? VolumeX : Volume2, x.muted ? t("取消靜音") : t("靜音"), !!x.muted, { muted: !x.muted }, "靜音音軌", "!text-danger")}
      {x.kind === "audio" && toggle(TrendingDown, t("有人說話時自動變小聲"), !!x.duck, { duck: !x.duck }, "自動變小聲", "!text-accent")}
      {toggle(x.locked ? Lock : LockOpen, x.locked ? t("解除鎖定") : t("鎖定"), !!x.locked, { locked: !x.locked }, "鎖定音軌", "!text-warning")}
    </>
  );
  return (
    <div
      className={`absolute inset-x-0 flex flex-col justify-center border-b border-fg/10 px-1.5 ${lifted ? "bg-accent/12" : ""} ${x.muted ? "opacity-60" : ""}`}
      style={{ top: row.top, height: row.h }}
      data-track={x.id}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <div className="flex min-w-0 items-center">
        {renaming ? (
          <input
            autoFocus
            defaultValue={x.name ?? name}
            aria-label={t("重新命名")}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => onRename(e.currentTarget.value.trim() === name && !x.name ? null : e.currentTarget.value.trim())}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
              if (e.key === "Escape") onRename(null);
            }}
            className="h-6 min-w-0 flex-1 select-text rounded-sm border border-accent/60 bg-inset px-1.5 text-xs outline-none"
          />
        ) : (
          <span title={name} onPointerDown={onGrab} onDoubleClick={onEdit} className={`min-w-0 flex-1 truncate px-1 py-1 text-xs text-fg/80 ${main ? "" : "cursor-grab active:cursor-grabbing"}`}>
            {name}
          </span>
        )}
        {!two && buttons}
        {two && !renaming && (
          <IconButton
            icon={Ellipsis}
            label={t("更多")}
            iconSize={14}
            box="h-6 w-6"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onMenu(r.left, r.bottom + 2);
            }}
          />
        )}
      </div>
      {two && (
        <div className="flex items-center">
          {buttons}
          {gain && (
            <span className="ml-auto flex" onPointerDown={() => pull.current++} onDoubleClick={() => T.setTrack(x.id, { gainDb: 0 }, "音軌音量")}>
              <Slider label={`${t("音量")} ${db > 0 ? "+" : ""}${db} dB\n${t("按兩下歸零")}`} min={GAIN.min} max={GAIN.max} step={0.5} value={db} onChange={(v) => T.setTrack(x.id, { gainDb: v }, "音軌音量", `gain:${x.id}:${pull.current}`)} className="w-14" />
            </span>
          )}
        </div>
      )}
      {onDivider && <div title={`${t("拉動改變高度")}\n${t("按兩下還原")}`} onPointerDown={onDivider} onDoubleClick={onDividerReset} data-divider={x.id} className="absolute inset-x-0 z-[1] cursor-row-resize hover:bg-accent/50 active:bg-accent" style={{ bottom: -DIVIDER_PX, height: DIVIDER_PX * 2 }} />}
    </div>
  );
}

/** 分軌預設叫什麼：混音，或第幾支麥克風。 */
export function laneLabel(t: ReturnType<typeof useT>, lanes: readonly Lane[], l: Lane): string {
  if (l.name) return l.name;
  if (l.id === MIX) return t("混音");
  return t("麥克風 {n}", { n: lanes.filter((x) => x.id !== MIX).indexOf(l) + 1 });
}

/** 主錄音有分軌時的左邊：一條一行，名字、獨聽、靜音、音量。跟右邊的波形一條對一條（高度用同一份算法）。 */
function LaneHeads({
  track: x,
  row,
  mediaId,
  lanes,
  sizes,
  gain,
  onFold,
  onLaneDivider,
  onLaneReset,
  heard,
  solo = [],
  renaming,
  onRenaming,
  onLaneMenu,
  onMenu,
  onDivider,
  onDividerReset,
}: {
  track: Track;
  row: Row | undefined;
  mediaId: string;
  lanes: readonly Lane[];
  /** 每條想佔多高，0 = 收起來。 */
  sizes: readonly number[];
  /** 放得下音量才畫。 */
  gain: boolean;
  /** 混音前面的箭頭：麥克風全部收起來／展開。 */
  onFold: () => void;
  /** 拉第 i 條下面的線。 */
  onLaneDivider: (e: ReactPointerEvent, i: number) => void;
  onLaneReset: () => void;
  /** 現在聽得到的是哪幾條。 */
  heard: ReadonlySet<string>;
  solo?: readonly string[];
  renaming: string | null;
  onRenaming: (id: string | null) => void;
  onLaneMenu: (id: string, x: number, y: number) => void;
  onMenu: (x: number, y: number) => void;
  onDivider?: (e: ReactPointerEvent) => void;
  onDividerReset: () => void;
}) {
  const t = useT();
  const pull = useRef(0);
  if (!row) return null;
  // 混音和麥克風一起開：同一個人的聲音會疊兩次
  const doubled = heard.has(MIX) && lanes.some((l) => l.id !== MIX && heard.has(l.id));
  const letter = "!h-5 !w-5 !px-0 !text-[10px] !font-semibold shrink-0";
  const bands = laneBands(row.h, sizes);
  const folded = lanes.length > 1 && !(sizes[1] > 0);
  return (
    <div
      className={`absolute inset-x-0 border-b border-fg/10 ${x.muted ? "opacity-60" : ""}`}
      style={{ top: row.top, height: row.h }}
      data-track={x.id}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      {lanes.map((l, i) => {
        const name = laneLabel(t, lanes, l);
        const empty = !l.mediaId;
        const soloed = solo.includes(l.id);
        const place = { top: bands[i].y, height: bands[i].h };
        const menu = (e: ReactMouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          onLaneMenu(l.id, e.clientX, e.clientY);
        };
        if (!(sizes[i] > 0)) return null;
        return (
          <div key={l.id} data-lane={l.id} className={`absolute inset-x-0 flex items-center gap-0.5 pl-1.5 pr-1 ${i ? "border-t border-fg/[0.07]" : ""}`} style={place} onContextMenu={menu}>
            {l.id === MIX && lanes.length > 1 && (
              <IconButton
                icon={folded ? ChevronRight : ChevronDown}
                label={folded ? t("展開麥克風") : `${t("收起麥克風，只看混音")}\n${t("聲音照舊")}`}
                aria-expanded={!folded}
                iconSize={13}
                box="h-5 w-4"
                className="-ml-1"
                data-testid="lane-fold"
                onClick={onFold}
              />
            )}
            {renaming === l.id ? (
              <input
                autoFocus
                defaultValue={l.name || name}
                aria-label={t("重新命名")}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => {
                  const v = e.currentTarget.value.trim();
                  onRenaming(null);
                  if (v !== name) setLane(mediaId, l.id, { name: v }, "重新命名分軌");
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                  if (e.key === "Escape") onRenaming(null);
                }}
                className="h-5 min-w-0 flex-1 select-text rounded-sm border border-accent/60 bg-inset px-1 text-[11px] outline-none"
              />
            ) : (
              <span
                title={`${name}${empty ? `\n${t("空的聲道，沒有聲音")}` : l.id === MIX ? `\n${t("錄音機混好的那一軌")}` : l.channel ? `\n${t("錄音檔的第 {n} 聲道", { n: l.channel })}` : ""}\n${t("按兩下改名字")}`}
                onDoubleClick={() => onRenaming(l.id)}
                className={`min-w-0 flex-1 truncate px-0.5 text-[11px] ${heard.has(l.id) ? "text-fg/85" : "text-fg/40"}`}
              >
                {name}
              </span>
            )}
            {l.id === MIX && doubled && (
              <span title={t("混音和麥克風一起開，同一個人的聲音會疊兩次。\n留一邊就好：把混音關掉（M），或把麥克風關掉")} className="grid h-5 w-4 shrink-0 place-items-center text-warning" data-testid="lane-doubled">
                <Icon icon={TriangleAlert} size={12} />
              </span>
            )}
            {empty ? (
              <span className="shrink-0 pr-1 text-[11px] text-fg/50">{t("空的")}</span>
            ) : (
              <>
                <Button
                  variant="ghost"
                  aria-pressed={soloed}
                  data-lane-action="solo"
                  title={`${t("獨聽：只聽這一條")}\n${t("只是用來聽的，輸出不受影響")}`}
                  className={`${letter} ${soloed ? "!bg-warning/25 !text-warning" : "!text-fg/55"}`}
                  onClick={() => useSolo.getState().toggle(mediaId, l.id)}
                >
                  S
                </Button>
                <Button
                  variant="ghost"
                  aria-pressed={l.muted}
                  data-lane-action="mute"
                  title={l.muted ? t("取消靜音") : `${t("靜音：這一條不出聲")}\n${t("輸出也不會有")}`}
                  className={`${letter} ${l.muted ? "!bg-danger/25 !text-danger" : "!text-fg/55"}`}
                  onClick={() => setLane(mediaId, l.id, { muted: !l.muted }, "靜音分軌")}
                >
                  M
                </Button>
                {l.id === MIX ? (
                  <IconButton
                    icon={x.locked ? Lock : LockOpen}
                    label={x.locked ? t("解除鎖定") : `${t("鎖定")}\n${t("混音和麥克風一起鎖，剪不到也搬不動")}`}
                    aria-pressed={!!x.locked}
                    data-lane-action="lock"
                    iconSize={12}
                    box="h-5 w-5"
                    className={x.locked ? "!text-warning" : "!text-fg/40"}
                    onClick={() => T.setTrack(x.id, { locked: !x.locked }, "鎖定音軌")}
                  />
                ) : (
                  <IconButton
                    icon={l.locked || x.locked ? Lock : LockOpen}
                    label={x.locked ? t("整條主軌鎖住了，要從混音那裡解鎖") : l.locked ? t("解除鎖定") : `${t("鎖定")}\n${t("拆開來修時改不到這一條；剪和搬還是跟混音一起")}`}
                    aria-pressed={l.locked}
                    data-lane-action="lock"
                    iconSize={12}
                    box="h-5 w-5"
                    disabled={!!x.locked}
                    className={l.locked ? "!text-warning" : "!text-fg/40"}
                    onClick={() => setLane(mediaId, l.id, { locked: !l.locked }, "鎖定分軌")}
                  />
                )}
                {gain && (
                  <span className="flex shrink-0" onPointerDown={() => pull.current++} onDoubleClick={() => setLane(mediaId, l.id, { gainDb: 0 }, "分軌音量")}>
                    <Slider
                      label={`${t("音量")} ${l.gainDb > 0 ? "+" : ""}${l.gainDb} dB\n${t("按兩下歸零")}`}
                      min={LANE_GAIN.min}
                      max={LANE_GAIN.max}
                      step={LANE_GAIN.step}
                      value={l.gainDb}
                      onChange={(v) => setLane(mediaId, l.id, { gainDb: v }, "分軌音量", `lane:${l.id}:${pull.current}`)}
                      className="w-11"
                    />
                  </span>
                )}
              </>
            )}
          </div>
        );
      })}
      {/* 兩條中間的線：拉它，上面那條變高（矮），下面的全部一起讓（分） */}
      {lanes.slice(0, -1).map((l, i) =>
        folded ? null : (
          <div
            key={l.id}
            data-lane-divider={i}
            title={`${t("拉動改變高度")}\n${t("按兩下：每一條一樣高")}`}
            onPointerDown={(e) => onLaneDivider(e, i)}
            onDoubleClick={onLaneReset}
            className="absolute inset-x-0 z-[1] cursor-row-resize hover:bg-accent/50 active:bg-accent"
            style={{ top: bands[i].y + bands[i].h - 2, height: 4 }}
          />
        ),
      )}
      {onDivider && <div title={`${t("拉動改變高度")}\n${t("按兩下還原")}`} onPointerDown={onDivider} onDoubleClick={onDividerReset} data-divider={x.id} className="absolute inset-x-0 z-[1] cursor-row-resize hover:bg-accent/50 active:bg-accent" style={{ bottom: -DIVIDER_PX, height: DIVIDER_PX * 2 }} />}
    </div>
  );
}
