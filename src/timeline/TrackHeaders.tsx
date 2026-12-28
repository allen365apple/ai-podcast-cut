// 最後更新：2026-12-28 14:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補上軌道選單的整條選取、收掉空白、刪除空的音軌，? 開快捷鍵說明
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, Captions, Ellipsis, FoldHorizontal, Lock, LockOpen, Palette, Pencil, Plus, SquareDashed, Trash2, TrendingDown, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { useT } from "../i18n";
import { useTimeline } from "../store/timeline";
import type { Timeline, Track } from "../tracks/model";
import { trackName } from "../tracks/names";
import { emptyTracks, hasGaps } from "../tracks/ops";
import { uiConfirm } from "../ui";
import { Icon, IconButton, Slider } from "../ui/index";
import * as T from "./actions";
import { follow } from "./follow";
import { CAPTION_H, DIVIDER_PX, rowAt, RULER_H, STRIP_H, type Row } from "./geometry";
import WaveContextMenu, { type MenuItem } from "./WaveContextMenu";

/** 這麼高才放得下兩行。 */
const TWO_LINES = 52;
const GAIN = { min: -30, max: 12 };

/** 時間軸左邊：每條軌的名字、靜音、閃避、鎖定與音量。拖名字換順序，拉分隔線改高度。 */
export default function TrackHeaders({ tl, rows, height, top, onDivider, onDividerReset }: { tl: Timeline; rows: readonly Row[]; height: number; top: number; onDivider: (e: ReactPointerEvent, i: number) => void; onDividerReset: (i: number) => void }) {
  const t = useT();
  const viewTop = useTimeline((s) => s.viewTop);
  const box = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** 正在拖的軌道會放到第幾條。 */
  const [move, setMove] = useState<{ id: string; to: number } | null>(null);

  const reorder = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || rows[0]?.id === id) return;
    let to = -1;
    follow(
      e,
      (ev) => {
        if (to < 0 && Math.abs(ev.clientY - e.clientY) < 5) return;
        to = Math.min(rows.length - 1, Math.max(1, rowAt(rows, ev.clientY - box.current!.getBoundingClientRect().top - top + viewTop)));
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
    return [
      { label: t("重新命名"), icon: Pencil, onClick: () => setRenaming(id) },
      { label: t("選取整條軌"), icon: SquareDashed, disabled: !x.clips.length, onClick: () => T.selectTrack(id) },
      ...(i ? [] : [{ label: t("收掉空白"), icon: FoldHorizontal, disabled: !hasGaps(x), onClick: T.closeAllGaps } as MenuItem]),
      { separator: true },
      ...(i ? [{ label: t("上面加一條軌"), icon: Plus, onClick: () => T.addTrack({ id, where: "above" }) } as MenuItem] : []),
      { label: t("下面加一條軌"), icon: Plus, onClick: () => T.addTrack({ id, where: "below" }) },
      ...(i
        ? ([
            { separator: true },
            { label: t("往上移"), icon: ArrowUp, disabled: i < 2, onClick: () => T.reorderTrack(id, i - 1) },
            { label: t("往下移"), icon: ArrowDown, disabled: i === tl.tracks.length - 1, onClick: () => T.reorderTrack(id, i + 1) },
            { separator: true },
            { label: t("刪除音軌"), icon: Trash2, danger: true, onClick: () => void remove(x) },
          ] as MenuItem[])
        : []),
      ...(empty ? [...(i ? [] : [{ separator: true } as MenuItem]), { label: t("刪除空的音軌（{n}）", { n: empty }), icon: Trash2, onClick: T.removeEmptyTracks } as MenuItem] : []),
    ];
  };

  const line = move && rows[move.to];
  return (
    <div ref={box} className="relative w-[152px] shrink-0 select-none overflow-hidden border-r border-fg/10" style={{ height }} data-testid="track-headers">
      <div className="absolute inset-x-0" style={{ top: top - viewTop }}>
        {tl.tracks.map((x, i) => (
          <Head
            key={x.id}
            track={x}
            row={rows[i]}
            name={trackName(tl, x.id)}
            main={i === 0}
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
        ))}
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
      {menu && <WaveContextMenu x={menu.x} y={menu.y} items={items(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Head({
  track: x,
  row,
  name,
  main,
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
      {!main && toggle(TrendingDown, t("有人說話時自動變小聲"), !!x.duck, { duck: !x.duck }, "自動變小聲", "!text-accent")}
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
          <span className="ml-auto flex" onPointerDown={() => pull.current++} onDoubleClick={() => T.setTrack(x.id, { gainDb: 0 }, "音軌音量")}>
            <Slider label={`${t("音量")} ${db > 0 ? "+" : ""}${db} dB\n${t("按兩下歸零")}`} min={GAIN.min} max={GAIN.max} step={0.5} value={db} onChange={(v) => T.setTrack(x.id, { gainDb: v }, "音軌音量", `gain:${x.id}:${pull.current}`)} className="w-14" />
          </span>
        </div>
      )}
      {onDivider && <div title={`${t("拉動改變高度")}\n${t("按兩下還原")}`} onPointerDown={onDivider} onDoubleClick={onDividerReset} data-divider={x.id} className="absolute inset-x-0 z-[1] cursor-row-resize hover:bg-accent/50 active:bg-accent" style={{ bottom: -DIVIDER_PX, height: DIVIDER_PX * 2 }} />}
    </div>
  );
}
