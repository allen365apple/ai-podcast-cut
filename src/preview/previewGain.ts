// 最後更新：2026-12-26 02:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上接點用的副機音量
// `<audio>.volume` 只有一個，但有好幾個東西想控制它：效果預聽（靜音 / 淡入淡出）、
// 範圍播放的收尾斜坡、A-B 切換的等功率淡接、角色監聽的靜音。以前各寫各的、互相蓋掉 ——
// 淡出到一半切走，音量就永遠停在 0.3。這裡讓每個來源各自登記係數，最終音量取乘積。

export type GainSource = "effect" | "range" | "ab" | "roles" | "join";

const gains: Record<GainSource, number> = { effect: 1, range: 1, ab: 1, roles: 1, join: 1 };
let target: HTMLAudioElement | null = null;
let applied = -1;
// 接點用的副機：它自己的淡化係數 × 其他來源（靜音、收尾斜坡都要一起作用）
let cover: HTMLAudioElement | null = null;
let coverGain = 0;
let coverApplied = -1;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 所有來源相乘後的最終音量。 */
export function currentGain(): number {
  // Object.values 而不是列舉欄位：漏掉一個來源不會有型別錯誤，只會安靜地沒作用
  return clamp01(Object.values(gains).reduce((a, b) => a * b, 1));
}

function applyCover() {
  if (!cover) return;
  const v = clamp01(coverGain * gains.effect * gains.range * gains.ab * gains.roles);
  if (v !== coverApplied && (Math.abs(v - coverApplied) > 0.002 || v === 0)) {
    cover.volume = v;
    coverApplied = v;
  }
}

function apply() {
  applyCover();
  const el = target;
  if (!el) return;
  const v = currentGain();
  // 死區：避免每幀都寫 volume（部分瀏覽器寫入會觸發 volumechange 事件風暴）
  if (Math.abs(v - applied) > 0.002) {
    el.volume = v;
    applied = v;
  }
}

/** 綁定要控制音量的元素（AudioPlayer 掛載 / 卸載時呼叫）。 */
export function bindGainTarget(el: HTMLAudioElement | null) {
  target = el;
  applied = -1;
  apply();
}

/** 綁定接點用的副機。 */
export function bindCoverTarget(el: HTMLAudioElement | null) {
  cover = el;
  coverApplied = -1;
  applyCover();
}

/** 接點交叉淡化：主機與副機各自的係數。 */
export function setJoinGains(main: number, coverG: number) {
  gains.join = clamp01(main);
  coverGain = clamp01(coverG);
  apply();
}

/** 設定某個來源的增益係數（自動夾在 0–1）。 */
export function setGainSource(src: GainSource, v: number) {
  gains[src] = clamp01(v);
  apply();
}

/** 把某個來源放回 1（不再干預音量）。 */
export function releaseGainSource(src: GainSource) {
  setGainSource(src, 1);
}

/** 測試用：全部歸位。 */
export function __resetGains() {
  gains.effect = 1;
  gains.range = 1;
  gains.ab = 1;
  gains.roles = 1;
  gains.join = 1;
  coverGain = 0;
  applied = -1;
  coverApplied = -1;
}
