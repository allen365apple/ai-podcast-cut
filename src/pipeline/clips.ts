// 最後更新：2026-12-31 08:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：只要還有一部分留在成品裡的破音就列
// 整份錄音查一次就記著；加了「修破音」的地方，照輸出會套的那一串效果再查一次。
// 還沒查完、查不成的都要講得出來：「沒查」不等於「沒有破音」。
import { create } from "zustand";
import { api, type ClipSpot } from "../api";
import type { QcFinding } from "../analysis/audioQc";
import { isRangeEffect, type AudioEffect } from "../analysis/effects";
import { CLIP_PAD_MS } from "../analysis/fx/repairs";
import { FX_RANK, toRenderFx, type RenderRangeFx } from "../analysis/fx/regions";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";

type Found = readonly ClipSpot[] | "fail";
interface ClipStore {
  /** 檔案位置 → 錄音本來哪裡破。 */
  raw: Readonly<Record<string, Found>>;
  /** 檔案＋那一段＋效果 → 修過之後還有哪裡破。 */
  wet: Readonly<Record<string, Found>>;
}
export const useClips = create<ClipStore>(() => ({ raw: {}, wet: {} }));

/** ok 查好了；busy 還在查；fail 查不成；unsure 壓縮過的檔（mp3、m4a），平的波峰會被磨掉，沒找到不代表沒有。 */
export type ClipState = "ok" | "busy" | "fail" | "unsure";
export interface Clips {
  state: ClipState;
  findings: QcFinding[];
}

const mediaOf = (mediaId: string) => useProject.getState().media.find((m) => m.id === mediaId);
const lossless = (codec: string | undefined): boolean => !!codec && /^(pcm_|flac|alac|wavpack|ape|tta)/.test(codec);

/** 這一處輸出時會套的整串效果；裡面沒有修破音的回 null。 */
function repairOn(s: ClipSpot, effects: readonly AudioEffect[]): RenderRangeFx[] | null {
  const on = effects.filter((e) => isRangeEffect(e) && e.startMs <= s.start_ms && e.endMs >= s.end_ms);
  if (!on.some((e) => e.kind === "declip")) return null;
  const rank = (e: AudioEffect) => FX_RANK[e.kind as keyof typeof FX_RANK];
  return [...on].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).flatMap((e) => toRenderFx(e) ?? []);
}
const wetKey = (path: string, s: ClipSpot, chain: readonly RenderRangeFx[]) => `${path}|${s.start_ms}|${s.end_ms}|${JSON.stringify(chain)}`;

/** 現在知道的破音，位置是錄音上的時間。修過就沒了的不列；修過還在的是 clip_left。keep：這一段還有沒有哪裡留在成品裡。 */
export function clipsOf(mediaId: string, keep: (startMs: number, endMs: number) => boolean): Clips {
  const m = mediaOf(mediaId);
  const { raw, wet } = useClips.getState();
  const got = m && raw[m.path];
  if (!m || !got) return { state: "busy", findings: [] };
  if (got === "fail") return { state: "fail", findings: [] };
  const effects = useEdits.getState().effects[mediaId] ?? [];
  let state: ClipState = lossless(m.probe?.audio?.codec) ? "ok" : "unsure";
  const findings: QcFinding[] = [];
  for (const s of got) {
    if (!keep(s.start_ms, s.end_ms)) continue;
    const at = { startMs: Math.round(s.start_ms), endMs: Math.round(s.end_ms) };
    const chain = repairOn(s, effects);
    if (!chain) {
      findings.push({ kind: "clipping", ...at, value: s.tops });
      continue;
    }
    const after = wet[wetKey(m.path, s, chain)];
    if (!after) state = "busy";
    else if (after === "fail") state = state === "busy" ? state : "fail";
    else if (after.length) findings.push({ kind: "clip_left", ...at, value: after.reduce((n, x) => n + x.tops, 0) });
  }
  return { state, findings };
}

const asking = new Map<string, Promise<void>>();
const once = (key: string, run: () => Promise<void>): Promise<void> => {
  let p = asking.get(key);
  if (!p) asking.set(key, (p = run().finally(() => asking.delete(key))));
  return p;
};

/** 查好才回來。查過的不重查；上次查不成的再試一次。 */
export async function readClips(mediaId: string): Promise<void> {
  const m = mediaOf(mediaId);
  if (!m) return;
  const { path } = m;
  const has = (x: Found | undefined) => !!x && x !== "fail";
  if (!has(useClips.getState().raw[path]))
    await once(path, async () => {
      const got: Found = await api.clipScan(path).then(
        (x) => x[0] ?? [],
        () => "fail" as const,
      );
      useClips.setState((s) => ({ raw: { ...s.raw, [path]: got } }));
    });
  const spots = useClips.getState().raw[path];
  if (!Array.isArray(spots)) return;
  const effects = useEdits.getState().effects[mediaId] ?? [];
  const todo = (spots as readonly ClipSpot[]).flatMap((s) => {
    const chain = repairOn(s, effects);
    const key = chain && wetKey(path, s, chain);
    return key && !has(useClips.getState().wet[key]) ? [{ key, part: { start_ms: Math.max(0, s.start_ms - CLIP_PAD_MS), end_ms: s.end_ms + CLIP_PAD_MS, chain: chain! } }] : [];
  });
  if (!todo.length) return;
  await once(todo.map((x) => x.key).join("\n"), async () => {
    const got = await api.clipScan(path, todo.map((x) => x.part)).catch(() => null);
    useClips.setState((s) => ({ wet: { ...s.wet, ...Object.fromEntries(todo.map((x, i): [string, Found] => [x.key, got?.[i] ?? "fail"])) } }));
  });
}
