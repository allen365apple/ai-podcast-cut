// 最後更新：2027-01-02 04:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：主要錄音可以放回主軌
// 純函式：只算出放下去之後的時間軸，不碰 store。拖曳預覽畫的、放開之後存的是同一個結果，才不會看到的跟放的不一樣。
import { clipId, endOf, findClip, lenOf, trackId, type Clip, type Timeline, type Track } from "../tracks/model";
import * as ops from "../tracks/ops";
import { bedLook, welcome, type Zone } from "../tracks/zones";
import { rowAt, snapBy, type Layout, type Row } from "./geometry";

/** 指到最下面那條軌的下面：多開一條。 */
export const NEW_TRACK = "+";
/** 指到錄音區空的那一格：多開一條錄音軌。 */
export const NEW_VOICE = "+voice";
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

/** 放到這條軌上。空的、沒取名的順便取名、設定要不要自動變小聲；track 沒給就照長度猜。 */
function putOn(tl: Timeline, row: Track, c: Clip, track?: AudioTrack): Timeline {
  const named = track && !row.name && !row.clips.length ? { ...row, name: track.name, ...(track.duck ? { duck: true } : {}) } : welcome(row, lenOf(c));
  return ops.tidy({ ...tl, tracks: tl.tracks.map((x) => (x.id === row.id ? { ...named, clips: [...x.clips, c].sort((a, b) => a.startMs - b.startMs) } : x)) });
}

function putOnNew(tl: Timeline, c: Clip, track: AudioTrack | undefined, fresh: string, zone: Zone = "audio"): Timeline {
  const added = ops.addTrack(tl, undefined, fresh, zone);
  return putOn(added.tl, added.tl.tracks.find((x) => x.id === added.id)!, c, track);
}

/** 沒有指定軌道：音效配樂區裡找得到空位的同類軌道就放那裡，不然多開一條（編號用 fresh）。 */
export function planAudio(tl: Timeline, c: Clip, track: AudioTrack, fresh: string = trackId()): Timeline {
  const row = tl.tracks.find((x) => x.kind === "audio" && !x.locked && ((x.name === track.name && !!x.duck === !!track.duck && roomFor(x, c)) || (!x.name && !x.clips.length)));
  return row ? putOn(tl, row, c, track) : putOnNew(tl, c, track, fresh);
}

/** 沒有指定哪一條錄音軌：有空位的就放那裡，不然多開一條。 */
export function planVoice(tl: Timeline, c: Clip, fresh: string = trackId()): Timeline {
  const row = tl.tracks.find((x) => x.kind === "voice" && roomFor(x, c));
  return row ? putOn(tl, row, c) : putOnNew(tl, c, undefined, fresh, "voice");
}

/**
 * 把一個檔案放在 atMs。to 是指到的軌道：主軌就插進去；那裡有空就放那裡，沒空位或鎖住就在同一區另外找一條；
 * NEW_TRACK 多開一條音軌；NEW_VOICE 多開一條錄音軌；null 找一條音軌。
 * 放在哪一區就照那一區的樣子：錄音原音量，音效配樂先調小聲（長的加淡入淡出）。
 * 放不了（主軌鎖住、還不知道多長）回 null。fresh：真的多開一條軌時用的編號，拖的時候一路用同一個。
 */
export function planMedia(tl: Timeline, item: { id: string; ms: number }, atMs: number, to: string | null, fresh?: string): Placed | null {
  const len = Math.round(item.ms);
  if (!(len >= MIN_MEDIA_MS)) return null;
  const clip: Clip = { id: clipId(), mediaId: item.id, inMs: 0, outMs: len, startMs: Math.max(0, Math.round(atMs)) };
  const row = tl.tracks.findIndex((x) => x.id === to);
  const x = tl.tracks[row];
  const room = !!x && roomFor(x, clip);
  if (row === 0) {
    const r = ops.paste(tl, [{ clip, row }], clip.startMs, x.id);
    return r.ids.length ? { tl: r.tl, clip: r.ids[0] } : null;
  }
  if (to === NEW_VOICE) return { tl: putOnNew(tl, clip, undefined, fresh ?? trackId(), "voice"), clip: clip.id };
  if (x?.kind === "voice") return { tl: room ? putOn(tl, x, clip) : planVoice(tl, clip, fresh), clip: clip.id };
  const c: Clip = { ...clip, ...bedLook(len) };
  if (room) return { tl: putOn(tl, x, c), clip: c.id };
  // 名字、要不要自動變小聲照長度猜，跟放進空的音軌一樣
  const like = welcome({ id: "", kind: "audio", clips: [] }, len);
  const track = { name: like.name ?? "", duck: like.duck };
  return { tl: to === NEW_TRACK ? putOnNew(tl, c, track, fresh ?? trackId()) : planAudio(tl, c, track, fresh), clip: c.id };
}

/** 主要錄音自己放回主軌（整段剪掉之後又要用）：主軌空的就從頭開始，還有別的東西就放在 atMs。主軌鎖住回 null。 */
export const planBack = (tl: Timeline, item: { id: string; ms: number }, atMs = 0): Placed | null => planMedia(tl, item, tl.tracks[0].clips.length ? atMs : 0, tl.tracks[0].id);

export interface MediaAim {
  tl: Timeline;
  /** 拖的就是主要錄音：不管指著哪一軌，都回主軌。 */
  main?: boolean;
  /** 現在的軌道各在哪裡（不含為了預覽多長出來的那一列）。 */
  rows: readonly Row[];
  slots?: Layout["slots"];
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
  /** 滑鼠指著第幾條軌；軌數 = 最下面的下面；-1 = 沒有指著軌道（時間尺、錄音區空的那一格）。 */
  pointed: number;
  /** 最後放在第幾條、哪裡、多長。放不了的時候是滑鼠指的地方。 */
  row: number;
  startMs: number;
  lenMs: number;
  /** 吸到哪裡。 */
  snapMs: number | null;
}

/** 滑鼠在這裡，放開會放到哪。拖著走和放開都問它。 */
export function aimMedia({ tl, rows, slots, item, out, rowY, snaps, tolMs, fresh, main }: MediaAim): MediaAimed {
  const s = slots?.voice;
  const voice = !!s && rowY !== null && rowY >= s.top && rowY < s.top + s.h;
  const pointed = main ? 0 : rowY === null || voice ? -1 : rowAt(rows, rowY);
  const to = main ? tl.tracks[0].id : voice ? NEW_VOICE : pointed >= tl.tracks.length ? NEW_TRACK : (tl.tracks[pointed]?.id ?? null);
  const len = Math.max(0, Math.round(item.ms));
  // 插進自動接合的主軌，結尾後面的都會讓開，只有開頭對齊才有意義
  const near = snapBy(snaps, pointed === 0 && tl.autoJoin ? [out] : [out, out + len], tolMs);
  const at = Math.max(0, Math.round(out + (near?.by ?? 0)));
  const placed = main ? planBack(tl, item, at) : planMedia(tl, item, at, to, fresh);
  const f = placed && findClip(placed.tl, placed.clip);
  if (!f) return { placed: null, pointed, row: Math.max(0, pointed), startMs: at, lenMs: len, snapMs: null };
  const { clip, trackIndex } = f;
  const touch = !!near && [clip.startMs, endOf(clip)].some((ms) => Math.abs(ms - near.at) <= 1);
  return { placed, pointed, row: trackIndex, startMs: clip.startMs, lenMs: lenOf(clip), snapMs: touch ? near.at : null };
}
