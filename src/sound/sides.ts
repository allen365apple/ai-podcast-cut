// 最後更新：2026-12-31 02:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：量兩聲道的錄音左右是不是一樣，估壓縮器時才知道要不要扣 3 dB
// 分析檔把左右合成一軌才量峰值：左右一樣的錄音，量到的比壓縮器真正看到的（左右各自看）大 3 dB。
// 左右是不同人的錄音沒有這回事，跟著扣反而估不準，所以要先聽幾段才知道是哪一種。
import { api } from "../api";
import { FOLD_DB } from "../analysis/loudness/heard";
import { SR } from "../engine/mix";
import { preparePcm } from "../engine/pcm";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";

/** 左右差的能量占全部的這麼多以內，就當成一樣（這時差 2.8 到 3 dB）。左右沒關係的錄音是 1。 */
const SAME = 0.1;
/** 平均抽幾段、一段多長。 */
const PARTS = 24;
const LEN = SR / 2;

/** 幾段左右交錯的聲音，左右是不是（幾乎）一樣。整段沒聲音回 false。 */
export function sameSides(parts: readonly Float32Array[]): boolean {
  let [all, off] = [0, 0];
  for (const p of parts)
    for (let i = 0; i + 1 < p.length; i += 2) {
      const [l, r] = [p[i], p[i + 1]];
      all += l * l + r * r;
      off += (l - r) * (l - r);
    }
  return all > 0 && off / all < SAME;
}

const stereoOf = (mediaId: string) => {
  const m = useProject.getState().media.find((x) => x.id === mediaId);
  return m?.probe?.audio?.channels === 2 ? { path: m.path, ms: m.probe.duration_ms } : null;
};

const asking = new Map<string, Promise<void>>();
/** 量這個錄音的左右一不一樣；量過就不再量。量不到就當成不一樣（不扣），下次再試。 */
export function readSides(mediaId: string): Promise<void> {
  const f = stereoOf(mediaId);
  if (!f || f.path in useSound.getState().twins) return Promise.resolve();
  let p = asking.get(f.path);
  if (!p) {
    const gap = Math.max(0, (f.ms / 1000) * SR - LEN) / (PARTS - 1);
    p = preparePcm(f.path)
      .then(() => Promise.all(Array.from({ length: PARTS }, (_, i) => api.pcmRead(f.path, Math.floor(i * gap), LEN))))
      .then((got) => {
        const same = sameSides(got.map((b) => new Float32Array(b)));
        useSound.setState((s) => ({ twins: { ...s.twins, [f.path]: same } }));
      })
      .catch(() => {})
      .finally(() => asking.delete(f.path));
    asking.set(f.path, p);
  }
  return p;
}

/** 這個錄音的分析檔，峰值比壓縮器看到的大多少（dB）。還沒量好先當 0。 */
export function foldOf(mediaId: string): number {
  const f = stereoOf(mediaId);
  return f && useSound.getState().twins[f.path] ? FOLD_DB : 0;
}
