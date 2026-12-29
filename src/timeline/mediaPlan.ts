// 最後更新：2026-12-29 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：媒體清單的檔案放進時間軸會變成什麼樣子；拖的預覽和真的放下去都用這一份
// 純函式：只算出放下去之後的時間軸，不碰 store。拖曳預覽畫的、放開之後存的是同一個結果，才不會看到的跟放的不一樣。
import { t } from "../i18n";
import { clipId, endOf, findClip, lenOf, trackId, type Clip, type Timeline, type Track } from "../tracks/model";
import * as ops from "../tracks/ops";
import { rowAt, snapBy, type Row } from "./geometry";

/** 指到最下面那條軌的下面：多開一條。 */
export const NEW_TRACK = "+";
/** 配樂長、音效短：照長度猜。 */
const MUSIC_MS = 20_000;
/** 比這短的不放（還沒讀出長度的也是）。 */
const MIN_MEDIA_MS = 20;

/** 放下去之後的時間軸，以及剛放進去的是哪一段。 */
export interface Placed {
  tl: Timeline;
  clip: string;
}

export interface AudioTrack {
  name: string;
  duck?: boolean;
}

const roomFor = (x: Track, c: Clip) => !x.locked && x.clips.every((o) => endOf(o) <= c.startMs || o.startMs >= endOf(c));

/** 放到這條軌上。沒取名的順便取名、設定要不要自動變小聲。 */
function putOn(tl: Timeline, row: Track, c: Clip, track: AudioTrack): Timeline {
  const next = row.name ? tl : ops.setTrack(tl, row.id, { name: track.name, duck: !!track.duck });
  return ops.tidy({ ...next, tracks: next.tracks.map((x) => (x.id === row.id ? { ...x, clips: [...x.clips, c].sort((a, b) => a.startMs - b.startMs) } : x)) });
}

function putOnNew(tl: Timeline, c: Clip, track: AudioTrack, fresh: string): Timeline {
  const added = ops.addTrack(tl, undefined, fresh);
  return putOn(added.tl, added.tl.tracks.find((x) => x.id === added.id)!, c, track);
}

/** 沒有指定軌道：找得到空位的同類軌道就放那裡，不然多開一條（編號用 fresh）。 */
export function planAudio(tl: Timeline, c: Clip, track: AudioTrack, fresh: string = trackId()): Timeline {
  const row = tl.tracks.find((x, i) => i > 0 && !x.locked && ((x.name === track.name && !!x.duck === !!track.duck && roomFor(x, c)) || (!x.name && !x.clips.length)));
  return row ? putOn(tl, row, c, track) : putOnNew(tl, c, track, fresh);
}

/**
 * 把一個檔案放在 atMs。to 是指到的軌道：主軌就插進去；那裡有空就放那裡，沒空位或鎖住就另外找一條；
 * NEW_TRACK 多開一條；null 自己找。空的軌道第一次放東西，配樂先調小聲、加淡入淡出。
 * 放不了（主軌鎖住、還不知道多長）回 null。fresh：真的多開一條軌時用的編號，拖的時候一路用同一個。
 */
export function planMedia(tl: Timeline, item: { id: string; ms: number }, atMs: number, to: string | null, fresh?: string): Placed | null {
  const len = Math.round(item.ms);
  if (!(len >= MIN_MEDIA_MS)) return null;
  const clip: Clip = { id: clipId(), mediaId: item.id, inMs: 0, outMs: len, startMs: Math.max(0, Math.round(atMs)) };
  const row = tl.tracks.findIndex((x) => x.id === to);
  const x = tl.tracks[row];
  const room = !!x && roomFor(x, clip);
  if (row === 0 || (room && x.clips.length)) {
    const r = ops.paste(tl, [{ clip, row }], clip.startMs, x.id);
    return r.ids.length ? { tl: r.tl, clip: r.ids[0] } : null;
  }
  const music = len >= MUSIC_MS;
  const fade = music ? Math.min(2000, Math.floor(len / 3)) : 0;
  const c: Clip = { ...clip, gainDb: music ? -18 : -6, ...(fade ? { fadeInMs: fade, fadeOutMs: fade } : {}) };
  const track = { name: t(music ? "配樂" : "音效"), duck: music };
  return { tl: room ? putOn(tl, x, c, track) : to === NEW_TRACK ? putOnNew(tl, c, track, fresh ?? trackId()) : planAudio(tl, c, track, fresh), clip: c.id };
}

export interface MediaAim {
  tl: Timeline;
  /** 現在的軌道各在哪裡（不含為了預覽多長出來的那一列）。 */
  rows: readonly Row[];
  item: { id: string; ms: number };
  /** 滑鼠在剪完之後的第幾毫秒；在軌道的哪個高度，還在時間尺、字幕那邊就是 null。 */
  out: number;
  rowY: number | null;
  /** 可以吸過去的位置（磁吸關著就是空的）、離多近才吸。 */
  snaps: readonly number[];
  tolMs: number;
  fresh?: string;
}

export interface MediaAimed {
  /** null = 這裡放不了。 */
  placed: Placed | null;
  /** 滑鼠指著第幾條軌；軌數 = 最下面的下面；-1 = 沒有指著軌道。 */
  pointed: number;
  /** 最後放在第幾條、哪裡、多長。放不了的時候是滑鼠指的地方。 */
  row: number;
  startMs: number;
  lenMs: number;
  /** 吸到哪裡。 */
  snapMs: number | null;
}

/** 滑鼠在這裡，放開會放到哪。拖著走和放開都問它。 */
export function aimMedia({ tl, rows, item, out, rowY, snaps, tolMs, fresh }: MediaAim): MediaAimed {
  const pointed = rowY === null ? -1 : rowAt(rows, rowY);
  const len = Math.max(0, Math.round(item.ms));
  // 插進自動接合的主軌，結尾後面的都會讓開，只有開頭對齊才有意義
  const near = snapBy(snaps, pointed === 0 && tl.autoJoin ? [out] : [out, out + len], tolMs);
  const at = Math.max(0, Math.round(out + (near?.by ?? 0)));
  const placed = planMedia(tl, item, at, pointed >= tl.tracks.length ? NEW_TRACK : (tl.tracks[pointed]?.id ?? null), fresh);
  const f = placed && findClip(placed.tl, placed.clip);
  if (!f) return { placed: null, pointed, row: Math.max(0, pointed), startMs: at, lenMs: len, snapMs: null };
  const { clip, trackIndex } = f;
  const touch = !!near && [clip.startMs, endOf(clip)].some((ms) => Math.abs(ms - near.at) <= 1);
  return { placed, pointed, row: trackIndex, startMs: clip.startMs, lenMs: lenOf(clip), snapMs: touch ? near.at : null };
}
