// 最後更新：2026-12-30 13:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：時間軸分成錄音、音效配樂兩區；放在哪一區就照那一區的樣子
// 主軌和多開的錄音軌是「錄音」，其他是「音效配樂」。錄音區一定排在上面。
import { t } from "../i18n";
import { lenOf, type Clip, type Track } from "./model";

export type Zone = "voice" | "audio";

export const zoneOf = (x: Pick<Track, "kind">): Zone => (x.kind === "audio" ? "audio" : "voice");
/** 音效配樂區從第幾條開始（一條都沒有就是軌數）。 */
export const audioFrom = (tl: { readonly tracks: readonly Track[] }): number => {
  const i = tl.tracks.findIndex((x) => x.kind === "audio");
  return i < 0 ? tl.tracks.length : i;
};

/** 配樂長、音效短：照長度猜。 */
const MUSIC_MS = 20_000;
export const isMusic = (lenMs: number): boolean => lenMs >= MUSIC_MS;
/** 放進音效配樂區的起點：配樂小聲、頭尾淡化，音效稍微小聲。 */
export function bedLook(lenMs: number): Pick<Clip, "gainDb" | "fadeInMs" | "fadeOutMs"> {
  if (!isMusic(lenMs)) return { gainDb: -6 };
  const fade = Math.min(2000, Math.floor(lenMs / 3));
  return { gainDb: -18, fadeInMs: fade, fadeOutMs: fade };
}

/** 還是剛放進來的樣子，沒有人調過。長度可能修剪過，所以兩種樣子都算。 */
const untouched = (c: Clip): boolean =>
  [bedLook(0), bedLook(MUSIC_MS)].some((b) => c.gainDb === b.gainDb && (c.fadeInMs ?? 0) === (b.fadeInMs ?? 0) && (c.fadeOutMs ?? 0) === (b.fadeOutMs ?? 0));

/** 片段換到另一區：錄音是原音量、不加淡化，音效配樂是小聲。自己調過音量或淡化的照原樣。 */
export function dress(c: Clip, from: Zone, to: Zone): Clip {
  if (from === to) return c;
  if (to === "audio") return c.gainDb || c.fadeInMs || c.fadeOutMs ? c : { ...c, ...bedLook(lenOf(c)) };
  if (!untouched(c)) return c;
  const { gainDb: _g, fadeInMs: _in, fadeOutMs: _out, ...rest } = c;
  return rest;
}

/** 音效配樂區的空軌道第一次放東西：沒取名的順便取名，配樂在有人說話時自動變小聲。 */
export function welcome(x: Track, lenMs: number): Track {
  if (x.kind !== "audio" || x.clips.length) return x;
  const music = isMusic(lenMs);
  return { ...x, ...(x.name ? {} : { name: t(music ? "配樂" : "音效") }), ...(music ? { duck: true } : {}) };
}
