// 最後更新：2027-01-02 04:44（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：「幫我示範」：做一次給他看，再退回去換他做
import type { Box } from "./place";

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 畫面中間跳出一顆鍵，像有人按下去。 */
export async function press(label: string): Promise<void> {
  const k = document.createElement("div");
  k.className = "guide-key";
  k.textContent = label;
  document.body.append(k);
  await wait(650);
  k.classList.add("down");
  await wait(220);
  setTimeout(() => k.remove(), 500);
}

const mid = (b: Box) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });

/** 一個小手從這裡拖到那裡。 */
export async function glide(from: Box, to: Box): Promise<void> {
  const a = mid(from);
  const z = mid(to);
  const h = document.createElement("div");
  h.className = "guide-hand";
  h.style.left = `${a.x}px`;
  h.style.top = `${a.y}px`;
  document.body.append(h);
  await wait(350);
  h.classList.add("down");
  await wait(250);
  h.style.transform = `translate(${z.x - a.x}px, ${z.y - a.y}px)`;
  await wait(950);
  h.classList.remove("down");
  setTimeout(() => h.remove(), 450);
}
