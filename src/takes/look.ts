// 最後更新：2027-01-02 06:00（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：還沒切過去看的那一份，分軌從專案的紀錄讀
import { api, type MediaProbe } from "../api";
import { loudness, namesIn, byNames, bySession, readTake, seamFits, seamMiss, together, type Side, type Span } from "./clues";
import type { Clues } from "./guess";
import { parseAnalysis } from "../analysis/peaks";
import type { StoredAnalysis } from "../pipeline/persist";
import { ensureLocalAnalysis } from "../pipeline/waveform";
import { MULTI, sameLength } from "../stems/import";
import { readStems, type Stem, type Stems } from "../stems/model";
import { useEdits } from "../store/edits";
import { newJobId } from "../store/jobs";
import { useProject } from "../store/project";
import { t } from "../i18n";

/** 要接的一份錄音。 */
export interface Piece {
  /** 在專案裡的代號；還沒加進來是 null。 */
  id: string | null;
  path: string;
  ms: number;
  probe: MediaProbe;
  /** 每支麥克風（只有已經在專案裡、拆好的才有）。 */
  stems: Stem[];
  /** 由哪幾個檔組成，照順序（只是名字，不含副檔名）。 */
  names: string[];
  /** 那幾個檔還找得到的話：原始檔。找不到、對不起來就是空的。 */
  raws: MediaProbe[];
  /** 接好的檔放哪個資料夾（結尾有斜線）。 */
  dir: string;
}

export const cutPath = (path: string): { dir: string; stem: string; ext: string } => {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const dot = path.lastIndexOf(".");
  return dot > at ? { dir: path.slice(0, at), stem: path.slice(at, dot), ext: path.slice(dot) } : { dir: path.slice(0, at), stem: path.slice(at), ext: "" };
};

const channels = (p: MediaProbe) => p.audio?.channels ?? 0;
/** 介面換過語言，以前拆的檔名還是那時候的字。 */
const words = (zh: string, ...more: string[]) => [...new Set([t(zh), zh, ...more])].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

/** 拆好、接好的檔是從哪幾個錄音來的：檔名裡寫著頭尾，原始檔在它旁邊（或上一層）。 */
export function origin(path: string): { dir: string; names: string[]; made: boolean } {
  const { dir, stem } = cutPath(path);
  const mixed = new RegExp(`^(.*) (?:${words("混音")})$`).exec(stem);
  const base = (mixed?.[1] ?? stem).replace(/ \(\d+\)$/, "");
  const up = mixed && new RegExp(`^(.*[\\\\/])[^\\\\/]+ (?:${words("分軌")})(?: \\(\\d+\\))?[\\\\/]$`).exec(dir);
  const names = namesIn(base);
  return { dir: up ? up[1] : dir, names, made: !!mixed || names.length > 1 };
}

/** 找得到、長度也對得起來才算。 */
async function rawsOf(path: string, ms: number): Promise<MediaProbe[]> {
  const { dir, names, made } = origin(path);
  if (!made) return [];
  const { ext } = cutPath(path);
  for (const e of new Set([ext, ".WAV", ".wav", ext.toUpperCase()])) {
    const list = names.map((n) => dir + n + e);
    if (list.includes(path)) continue;
    try {
      if (!(await api.pathsExist(list)).every(Boolean)) continue;
      const got = await Promise.all(list.map((p) => api.mediaProbe(p)));
      if (Math.abs(got.reduce((s, p) => s + p.duration_ms, 0) - ms) <= 3 * got.length) return got;
    } catch {
      /* 讀不到就當作找不到 */
    }
  }
  return [];
}

/** 這一份的每支麥克風。重新開專案後還沒切過去看的，還在專案檔的紀錄裡。 */
export function stemsOf(id: string): Stems | null {
  const e = useEdits.getState();
  if (e.stems[id] || id in e.effects) return e.stems[id] ?? null;
  const { analysis, media } = useProject.getState();
  return readStems((analysis[id] as StoredAnalysis | undefined)?.stems, (x) => media.some((m) => m.id === x)) ?? null;
}

export async function pieceOf(path: string, id: string | null = null): Promise<Piece> {
  const probe = await api.mediaProbe(path);
  const { dir, names } = origin(path);
  const stems = (id && stemsOf(id)?.list) || [];
  const raws = channels(probe) >= MULTI ? [probe] : await rawsOf(path, probe.duration_ms);
  return { id, path, ms: probe.duration_ms, probe, stems, names, raws, dir };
}

/** 好幾個多聲道檔照順序當成一份。 */
export async function pieceOfMany(paths: readonly string[]): Promise<Piece> {
  if (paths.length === 1) return pieceOf(paths[0]);
  const raws = await Promise.all(paths.map((p) => api.mediaProbe(p)));
  const { dir } = cutPath(paths[0]);
  return { id: null, path: paths[0], ms: raws.reduce((s, p) => s + p.duration_ms, 0), probe: raws[0], stems: [], names: paths.map((p) => cutPath(p).stem), raws, dir };
}

const firstOf = (p: Piece) => p.raws[0] ?? p.probe;
const lastOf = (p: Piece) => p.raws[p.raws.length - 1] ?? p.probe;
export const spanOf = (p: Piece): Span => ({ head: readTake(firstOf(p).recorded), tail: readTake(lastOf(p).recorded) });
/** 每一段都是錄音機的多聲道檔、格式一樣：可以從原始檔直接接，跟一次加進來一模一樣。 */
export const allMulti = (p: Piece): boolean => p.raws.length > 0 && p.raws.every((x) => channels(x) >= MULTI && channels(x) === channels(p.raws[0]) && x.audio?.sample_rate === p.raws[0].audio?.sample_rate && x.audio?.codec === p.raws[0].audio?.codec);

/** 前一檔寫完、後一檔就開始：差不到兩秒。 */
function byTimes(a: Piece, b: Piece): Side | null {
  const near = (x: MediaProbe, y: MediaProbe) => !!x.saved_ms && !!y.born_ms && Math.abs(x.saved_ms - y.born_ms) < 2000;
  return near(lastOf(a), firstOf(b)) ? "after" : near(lastOf(b), firstOf(a)) ? "before" : null;
}

// ---- 接點的波形 ----

const SR = 48_000;
const N = 4800;
/** 不是 48k 的 WAV 讀之前要整個解一次，頭尾也會多出一點，量不準。 */
const exact = (p: MediaProbe) => p.audio?.sample_rate === SR && p.audio.codec.startsWith("pcm_") && channels(p) <= 2;

async function read(path: string, start: number, frames: number): Promise<Float32Array> {
  const x = new Float32Array(await api.pcmRead(path, start, frames));
  return Float32Array.from({ length: x.length >> 1 }, (_, i) => x[i * 2]);
}
/** 最後 0.1 秒。長度只記到毫秒，多讀一點再把檔案以外的 0 拿掉。 */
async function tailOf(path: string, ms: number): Promise<Float32Array> {
  const end = Math.ceil(ms * 48) + 48;
  const x = await read(path, Math.max(0, end - N - 96), N + 96);
  let n = x.length;
  while (n > 0 && x[n - 1] === 0) n--;
  return x.slice(Math.max(0, n - N), n);
}

async function bySeam(a: Piece, b: Piece): Promise<Side | null> {
  const src = (id: string | null) => useProject.getState().media.find((m) => m.id === id)?.path;
  const mics = a.stems.flatMap((x) => {
    const y = x.channel && b.stems.find((s) => s.channel === x.channel);
    const [p, q] = [src(x.mediaId), y ? src(y.mediaId) : undefined];
    return p && q ? [[p, q]] : [];
  });
  if (!exact(a.probe) || !exact(b.probe)) return null;
  const pairs = [[a.path, b.path], ...mics];
  const miss = async (flip: boolean) => {
    const all = await Promise.all(pairs.map(async ([p, q]) => seamMiss(await tailOf(flip ? q : p, flip ? b.ms : a.ms), await read(flip ? p : q, 0, N))));
    const heard = all.filter((x): x is number => x !== null);
    return seamFits(heard.length ? Math.max(...heard) : null);
  };
  const [after, before] = [await miss(false), await miss(true)];
  return after === before ? null : after ? "after" : "before";
}

/** 兩份一樣長的錄音，從頭到尾有沒有同時起伏。還沒加進專案的先算一次波形（算好會留著，加進來不用再算）。 */
async function atOnce(a: Piece, b: Piece): Promise<boolean | null> {
  const of = async (p: Piece) => (p.id ? ensureLocalAnalysis(p.id) : parseAnalysis(await api.mediaAnalyzeLocal(newJobId(), p.path, p.probe.fingerprint, p.ms)));
  const [x, y] = await Promise.all([of(a), of(b)]);
  return together(loudness(x), loudness(y));
}

const quiet = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** 看 b 跟主要錄音 a 是什麼關係。檔頭寫清楚了就不用再聽。 */
export async function cluesOf(a: Piece, b: Piece): Promise<Clues> {
  const session = bySession(spanOf(a), spanOf(b));
  const told = !!session && session !== "other";
  const sameLen = sameLength(a.ms, b.ms);
  const seam = told ? null : await quiet(bySeam(a, b));
  return {
    session,
    times: byTimes(a, b),
    seam,
    name: byNames(a.names, b.names),
    sameLength: sameLen,
    together: told || !sameLen || b.stems.length || channels(b.probe) >= MULTI ? null : await quiet(atOnce(a, b)),
    aStems: a.stems.length > 0 || channels(a.probe) >= MULTI,
    bStems: b.stems.length > 0 || channels(b.probe) >= MULTI,
    aMs: a.ms,
    bMs: b.ms,
  };
}
