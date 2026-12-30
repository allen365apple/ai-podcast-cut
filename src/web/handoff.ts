// 最後更新：2026-12-30 13:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接手之前多等一下：電腦忙的時候，正在用的那一頁應聲會慢
// 這裡不能 import 任何 store：bridge.ts 是全站第一個載入的模組，它要在接上後端之前用到這支。
import type { Role } from "./env";

export type Msg = { type: "hello"; role: Role } | { type: "save" } | { type: "saving" } | { type: "saved" } | { type: "busy" } | { type: "resume" } | { type: "resuming" };

export const CHANNEL = "aicut:tabs";
/** 正在用的那一頁拿著這把鎖。沒有人拿著，剛打開的頁面就不用等人應聲。 */
const LIVE_LOCK = "aicut:live";
/** 另一頁還開著的話，這麼久之內一定會應聲。 */
export const ANSWER_MS = 500;
/** 有人拿著鎖就多等一下：電腦忙的時候應聲會慢，太早接手會丟掉它還沒存的那一兩秒。 */
const BUSY_ANSWER_MS = 2000;
const SAVE_MS = 9000;

/** 等別頁說出其中一句；沒人說就是 null。 */
export function hear(c: BroadcastChannel, want: Msg["type"][], ms: number): Promise<Msg["type"] | null> {
  return new Promise((resolve) => {
    const done = (v: Msg["type"] | null) => {
      c.removeEventListener("message", on);
      clearTimeout(timer);
      resolve(v);
    };
    const on = (e: MessageEvent<Msg>) => {
      if (want.includes(e.data?.type)) done(e.data.type);
    };
    const timer = setTimeout(() => done(null), ms);
    c.addEventListener("message", on);
  });
}

let release: (() => void) | null = null;

/** 這一頁開始用（或不用了）。關掉分頁時瀏覽器會自己放掉。 */
export function holdLive(on: boolean): void {
  if (!on) {
    release?.();
    release = null;
    return;
  }
  if (release || typeof navigator === "undefined" || !navigator.locks) return;
  const held = new Promise<void>((r) => (release = r));
  void navigator.locks.request(LIVE_LOCK, { mode: "shared" }, () => held).catch(() => {});
}

async function someoneLive(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.locks) return true; // 問不到就當作有
  try {
    return (await navigator.locks.query()).held?.some((l) => l.name === LIVE_LOCK) ?? false;
  } catch {
    return true;
  }
}

/** saved = 正在用的那一頁存好了；busy = 它還有工作在跑；nobody = 沒有別頁在用；timeout = 一直沒存好。 */
export type Asked = "saved" | "busy" | "nobody" | "timeout";

/** 接手之前，請正在用的那一頁先把修改存好。 */
export async function askSaved(): Promise<Asked> {
  if (typeof BroadcastChannel === "undefined" || !(await someoneLive())) return "nobody";
  const c = new BroadcastChannel(CHANNEL);
  try {
    const first = hear(c, ["saving", "saved", "busy"], BUSY_ANSWER_MS);
    c.postMessage({ type: "save" } satisfies Msg);
    const a = await first;
    if (a === null) return "nobody";
    if (a === "busy" || a === "saved") return a;
    return (await hear(c, ["saved"], SAVE_MS)) ? "saved" : "timeout";
  } finally {
    c.close();
  }
}
