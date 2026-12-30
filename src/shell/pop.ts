// 最後更新：2026-12-31 01:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：「AI 助手」那顆按鈕長大變成整個窗格，收起時縮回去
// 畫面上多放一個空的外框，從按鈕的位置、大小變到窗格的位置、大小；按鈕上的圖示和字飛到窗格的標題；
// 外框快到位了，真的窗格才在它上面淡入。版面只在開始時讓位一次，時間軸、逐字稿不會跟著每一格重排，字也不會被拉扁。
// 開到一半又收、收到一半又開：從外框現在的樣子接著變，不會跳。

/** 上架工作台的 AI 助手用同一組數字，兩邊要一起改。 */
export const MORPH = {
  /** 打開：彈簧，尾端輕輕彈一下（多約 2%）。 */
  in: { ms: 380, stiffness: 400, damping: 31, mass: 1 },
  /** 收起：比較快、不彈。 */
  out: { ms: 210, ease: [0.4, 0, 0.2, 1] },
  /** 窗格的內容：打開時從第幾毫秒淡入到第幾毫秒；收起時多久淡掉。 */
  show: [130, 290],
  hide: 90,
  /** 系統開了「減少動態效果」：不變形，只淡入淡出。 */
  still: 120,
} as const;

/** 彈簧走到第 ms 毫秒時的進度（0 → 1，中間會稍微超過 1）。 */
export function springAt(ms: number, { stiffness, damping, mass }: { stiffness: number; damping: number; mass: number } = MORPH.in): number {
  const w = Math.sqrt(stiffness / mass);
  const z = damping / (2 * Math.sqrt(stiffness * mass));
  const wd = w * Math.sqrt(1 - z * z);
  const s = ms / 1000;
  return 1 - Math.exp(-z * w * s) * (Math.cos(wd * s) + ((z * w) / wd) * Math.sin(wd * s));
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 };
};

/** 正在變形的外框和飛過去的字；沒在動的時候是空的。 */
let moving: { shell: HTMLElement; label: HTMLElement } | null = null;
const mine = new Set<Animation>();

const px = (n: number) => `${n.toFixed(1)}px`;
const FRAMES = 24;

function play(el: Element, frames: Keyframe[], ms: number, easing = "linear"): Animation {
  const a = el.animate(frames, { duration: ms, easing, fill: "both" });
  mine.add(a);
  return a;
}

function clear(): void {
  for (const a of mine) a.cancel();
  mine.clear();
  moving?.shell.remove();
  moving?.label.remove();
  moving = null;
}

function morph(panel: HTMLElement, way: "in" | "out", done: () => void): void {
  const btn = document.querySelector<HTMLElement>("[data-ai-entry]");
  const face = btn?.querySelector<HTMLElement>("[data-ai-face]");
  const was = { opacity: getComputedStyle(panel).opacity, busy: mine.size > 0 };
  const from = moving ? { box: boxOf(moving.shell), at: moving.label.getBoundingClientRect() } : null;
  clear();
  const open = way === "in";
  const fade0 = was.busy ? was.opacity : open ? "0" : "1";
  const end = (a: Animation) => {
    a.onfinish = () => {
      if (open) clear();
      else {
        // 窗格先維持透明，等它真的拿掉再放手；不然會閃一下
        const held = [...mine];
        mine.clear();
        clear();
        requestAnimationFrame(() => held.forEach((x) => x.cancel()));
      }
      done();
    };
  };
  if (!btn || !face || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return end(play(panel, [{ opacity: fade0 }, { opacity: open ? "1" : "0" }], MORPH.still));

  const [button, pane] = [boxOf(btn), boxOf(panel)];
  const faceAt = face.getBoundingClientRect();
  // 字對字：按鈕上的「AI 助手」疊到窗格標題（或分頁）的「AI 助手」
  const [a, b] = [face.querySelector("[data-ai-word]"), panel.querySelector("[data-ai-word]")].map((x) => x?.getBoundingClientRect());
  const titleAt = a && b ? { left: faceAt.left + b.left - a.left, top: faceAt.top + b.top + b.height / 2 - a.top - a.height / 2 } : { left: pane.left + 12, top: pane.top + 8 };
  const [box0, box1] = [from?.box ?? (open ? button : pane), open ? pane : button];
  const [at0, at1] = [from?.at ?? (open ? faceAt : titleAt), open ? titleAt : faceAt];

  const shell = document.createElement("div");
  shell.setAttribute("aria-hidden", "true");
  shell.className = "morph-shell";
  const label = face.cloneNode(true) as HTMLElement;
  label.setAttribute("aria-hidden", "true");
  label.classList.add("morph-label");
  document.body.append(shell, label);
  moving = { shell, label };

  const { ms } = MORPH[way];
  const mix = (x: number, y: number, p: number) => x + (y - x) * p;
  const steps = open ? Array.from({ length: FRAMES + 1 }, (_, i) => (i === FRAMES ? 1 : springAt((ms * i) / FRAMES))) : [0, 1];
  const ease = open ? "linear" : `cubic-bezier(${MORPH.out.ease.join(",")})`;
  const main = play(
    shell,
    steps.map((p) => ({ left: px(mix(box0.left, box1.left, p)), top: px(mix(box0.top, box1.top, p)), width: px(Math.max(0, mix(box0.width, box1.width, p))), height: px(Math.max(0, mix(box0.height, box1.height, p))), borderRadius: px(Math.max(0, mix(box0.radius, box1.radius, p))) })),
    ms,
    ease,
  );
  play(label, steps.map((p) => ({ transform: `translate(${px(mix(at0.left, at1.left, p))}, ${px(mix(at0.top, at1.top, p))})` })), ms, ease);
  if (open) {
    const [t0, t1] = MORPH.show.map((x) => x / ms);
    play(panel, [{ opacity: fade0 }, { opacity: fade0, offset: t0 }, { opacity: "1", offset: t1 }, { opacity: "1" }], ms);
    // 真的標題淡入之後，飛過去的那份字就收掉，不會疊成兩份
    play(label, [{ opacity: "1" }, { opacity: "1", offset: t0 }, { opacity: "0", offset: t1 }, { opacity: "0" }], ms);
    play(shell, [{ boxShadow: "var(--e-4)" }, { boxShadow: "var(--e-4)", offset: 0.5 }, { boxShadow: "0 0 0 transparent" }], ms);
  } else {
    play(panel, [{ opacity: fade0 }, { opacity: "0" }], MORPH.hide);
    play(shell, [{ boxShadow: "0 0 0 transparent" }, { boxShadow: "var(--e-4)", offset: 0.25 }, { boxShadow: "var(--e-1)" }], ms);
  }
  // 按鈕自己的圖示和字：打開時飛走了，等窗格到位再亮回來；收起時等它飛回來
  play(face, open ? [{ opacity: "0" }, { opacity: "0", offset: 0.6 }, { opacity: "1" }] : [{ opacity: "0" }, { opacity: "0", offset: 0.95 }, { opacity: "1" }], ms);
  end(main);
}

export const popIn = (panel: HTMLElement, done: () => void): void => morph(panel, "in", done);
export const popOut = (panel: HTMLElement, done: () => void): void => morph(panel, "out", done);
