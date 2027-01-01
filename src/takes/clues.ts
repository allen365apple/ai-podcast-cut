// 最後更新：2027-01-02 04:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：兩個錄音是不是同一場、誰接在誰後面：看檔頭、檔名、接點的波形、有沒有同時起伏
// 純函式：不讀檔。線索怎麼拿在 look.ts，怎麼用在 guess.ts。

/** 錄音機把一場錄音自動切成好幾檔：同一場的 session 一樣，part 從 1 算。 */
export interface Take {
  session: string;
  part: number;
}

/** 檔頭的錄音日期：「2026.12.03;19.18;B:」= 那一場的第 2 段。別的寫法回 null。 */
export function readTake(recorded: string | null | undefined): Take | null {
  const m = /^\s*(\d{4}[./-]\d{1,2}[./-]\d{1,2}[;,\sT]+\d{1,2}[.:]\d{2}(?:[.:]\d{2})?)\s*;\s*([A-Z]):?\s*$/.exec(recorded ?? "");
  return m ? { session: m[1].replace(/\s+/g, ""), part: m[2].charCodeAt(0) - 64 } : null;
}

export type Side = "after" | "before";

/** 一份錄音從第幾段到第幾段（接過的會超過一段）。 */
export interface Span {
  head: Take | null;
  tail: Take | null;
}

/**
 * 看檔頭：b 接在 a 的哪一邊、中間少了哪幾段。same = 同一場但段數重疊或夾在中間，接不上去；
 * other = 兩邊都有寫、不是同一場；null = 有一邊沒寫。
 */
export function bySession(a: Span, b: Span): { at: Side | "same"; missing: number[] } | "other" | null {
  if (!a.head || !a.tail || !b.head || !b.tail) return null;
  if (a.tail.session !== b.head.session && b.tail.session !== a.head.session) return "other";
  if (a.head.session !== a.tail.session || b.head.session !== b.tail.session) return null;
  const between = (x: number, y: number) => Array.from({ length: Math.max(0, y - x - 1) }, (_, i) => x + 1 + i);
  if (b.head.part > a.tail.part) return { at: "after", missing: between(a.tail.part, b.head.part) };
  if (b.tail.part < a.head.part) return { at: "before", missing: between(b.tail.part, a.head.part) };
  return { at: "same", missing: [] };
}

// ---- 檔名 ----

const pieces = (s: string): string[] => s.toLowerCase().match(/\d+|\D+/g) ?? [];
/** 數字前面是這些字：編號是第幾支麥克風、第幾軌，不是第幾段。 */
const MIC = /(tr|track|trk|mic|ch|channel|input|spk|speaker|聲道|麥克風|麥|音軌|軌|主持人?|來賓)[\s_.-]*$/i;

/** 兩個檔名只差一個數字：差多少、是段數還是麥克風的編號。 */
export function nameStep(a: string, b: string): { by: number; mic: boolean } | null {
  const [x, y] = [pieces(a), pieces(b)];
  if (x.length !== y.length) return null;
  const off = x.flatMap((p, i) => (p === y[i] ? [] : [i]));
  // 001 和 1 是同一個數字
  const real = off.filter((i) => !(/^\d/.test(x[i]) && /^\d/.test(y[i]) && Number(x[i]) === Number(y[i])));
  if (real.length !== 1) return null;
  const i = real[0];
  if (!/^\d/.test(x[i]) || !/^\d/.test(y[i])) return null;
  return { by: Number(y[i]) - Number(x[i]), mic: i > 0 && MIC.test(x[i - 1]) };
}

/** 「POD00001-POD00003」→ 三個名字。不是這種寫法就是它自己一個。 */
export function namesIn(stem: string): string[] {
  // 「12-13」這種短的多半是日期
  for (let i = stem.length < 9 ? 0 : stem.indexOf("-"); i > 0; i = stem.indexOf("-", i + 1)) {
    const [a, b] = [stem.slice(0, i), stem.slice(i + 1)];
    const step = nameStep(a, b);
    if (!step || step.by < 1 || step.by > 30 || a.length !== b.length) continue;
    const [x, y] = [a.match(/\d+|\D+/g)!, b.match(/\d+|\D+/g)!];
    const at = x.findIndex((p, k) => p.toLowerCase() !== y[k].toLowerCase());
    return Array.from({ length: step.by + 1 }, (_, n) => x.map((p, k) => (k === at ? String(Number(p) + n).padStart(p.length, "0") : p)).join(""));
  }
  return [stem];
}

/** 看檔名：b 是 a 的下一段、上一段，或另一支麥克風。 */
export function byNames(a: readonly string[], b: readonly string[]): Side | "mic" | null {
  const next = nameStep(a[a.length - 1], b[0]);
  const prev = nameStep(b[b.length - 1], a[0]);
  if (next?.mic || prev?.mic) return "mic";
  if (next?.by === 1) return "after";
  return prev?.by === 1 ? "before" : null;
}

// ---- 接點的波形 ----

const ORDER = 16;
/** 看開頭幾個樣本。再後面的用前面幾個就猜得到，接不接得起來都一樣準。 */
const LOOK = 4;
/** 「平常的誤差」看接點旁邊這麼多個樣本（10 毫秒）。 */
const NEARBY = 480;

/** 線性預測的係數（Levinson–Durbin）；沒有聲音回 null。 */
function predictor(x: Float32Array): number[] | null {
  const r = Array.from({ length: ORDER + 1 }, (_, k) => {
    let s = 0;
    for (let i = k; i < x.length; i++) s += x[i] * x[i - k];
    return s;
  });
  if (!(r[0] / x.length > 1e-12)) return null;
  r[0] *= 1 + 1e-9;
  let e = r[0];
  let a: number[] = [];
  for (let m = 0; m < ORDER; m++) {
    const k = (r[m + 1] - a.reduce((s, v, i) => s + v * r[m - i], 0)) / e;
    a = [...a.map((v, i) => v - k * a[m - 1 - i]), k];
    e *= 1 - k * k;
    if (!(e > 0)) return null;
  }
  return a;
}

/** 從 past 猜接下來的 next，誤差是平常的幾倍。 */
function surprise(past: Float32Array, next: Float32Array): number | null {
  const a = predictor(past);
  if (!a || next.length < LOOK) return null;
  const n = past.length;
  const miss = (at: (i: number) => number, i: number) => at(i) - a.reduce((s, v, k) => s + v * at(i - 1 - k), 0);
  // 「平常」只看接點旁邊：整段一起算的話，裡面有一聲特別大的就把它墊高，接什麼都像對的
  const near = Array.from({ length: NEARBY }, (_, i) => Math.abs(miss((k) => past[k], n - 1 - i))).sort((x, y) => x - y);
  const usual = near[NEARBY >> 1] * 1.48;
  if (!(usual > 1e-9)) return null;
  const all = (i: number) => (i < n ? past[i] : next[i - n]);
  let most = 0;
  for (let i = 0; i < LOOK; i++) most = Math.max(most, Math.abs(miss(all, n + i)));
  return most / usual;
}

const flip = (x: Float32Array) => x.slice().reverse();

/**
 * 前一檔的結尾（tail，越後面越靠近接點）跟後一檔的開頭（head）連不連得起來：誤差是平常的幾倍，越小越像連著錄的。
 * 往後猜、倒著猜都要準才算：只看一邊的話，結尾剛好很大聲的檔後面接什麼都像對的。聽不出來（沒有聲音）回 null。
 */
export function seamMiss(tail: Float32Array, head: Float32Array): number | null {
  const a = surprise(tail, head);
  const b = surprise(flip(head), flip(tail));
  return a === null || b === null ? null : Math.max(a, b);
}

/**
 * 算不算連著錄的。拿一場真的錄音試過：同一檔裡隨便切開再接，95% 在 4 倍以內；不是接點的只有 0.3% 會這麼小。
 * 小到 0.3 倍以下也不算：那是兩邊剛好都有一聲很大的（按錄音、按停止），接什麼都像對的。
 */
export const seamFits = (miss: number | null): boolean => miss !== null && miss >= 0.3 && miss <= 4;

// ---- 同一場的另一支麥克風 ----

const HOP_MS = 100;
/** 兩支麥克風最多差這麼多格還算同時。 */
const NEAR = 3;

/** 波形分析的音量（每桶一個 0–255）→ 每 0.1 秒一個。 */
export function loudness(x: { rmsU8: ArrayLike<number>; pps: number; nBuckets: number }): Float32Array {
  const per = Math.max(1, Math.round((x.pps * HOP_MS) / 1000));
  const out = new Float32Array(Math.floor(x.nBuckets / per));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let k = 0; k < per; k++) s += x.rmsU8[i * per + k];
    out[i] = s / per;
  }
  return out;
}

function corr(a: Float32Array, b: Float32Array, lag: number): number {
  const from = Math.max(0, -lag);
  const to = Math.min(a.length, b.length - lag);
  const n = to - from;
  if (n < 50) return 0;
  let [sa, sb] = [0, 0];
  for (let i = from; i < to; i++) {
    sa += a[i];
    sb += b[i + lag];
  }
  const [ma, mb] = [sa / n, sb / n];
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = from; i < to; i++) {
    const [x, y] = [a[i] - ma, b[i + lag] - mb];
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

/**
 * 兩份錄音從頭到尾有沒有同時起伏。對齊的時候相關特別高（或特別低：兩個人輪流講，你大聲我就小聲），
 * 錯開好幾秒就沒有，才算同一場。錄音太短看不出來回 null。
 */
export function together(a: Float32Array, b: Float32Array): boolean | null {
  const n = Math.min(a.length, b.length);
  if (n < 300) return null;
  let here = 0;
  for (let l = -NEAR; l <= NEAR; l++) here = Math.max(here, Math.abs(corr(a, b, l)));
  // 錯開的那幾次就是「沒關係」會有多高
  const step = Math.max(37, Math.floor(n / 60));
  const rest: number[] = [];
  for (let k = 1; k <= 12; k++) for (const l of [k * step, -k * step]) rest.push(Math.abs(corr(a, b, l)));
  const usual = Math.sqrt(rest.reduce((s, v) => s + v * v, 0) / rest.length);
  return here > 0.12 && here > usual * 3.5;
}
