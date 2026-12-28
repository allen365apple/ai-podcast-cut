// 最後更新：2026-12-29 03:13（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：剪輯台與上架台兩頁之間互相打招呼、交棒前先存好、請對方接回去
// 同一份專案同時只有一頁接著後端。這裡是同一個瀏覽器裡幾頁之間講話的地方：
// 誰剛打開（它會接手）、接手之前請正在用的那一頁先存好、上架台請剪輯台那一頁接回去。
import { useJobs } from "../store/jobs";
import { isWeb, useWebLink, type Role } from "./env";

type Msg = { type: "hello"; role: Role } | { type: "save" } | { type: "saving" } | { type: "saved" } | { type: "busy" } | { type: "resume" } | { type: "resuming" };

const NAME = "aicut:tabs";
/** 另一頁還開著的話，這麼久之內一定會應聲。 */
const ANSWER_MS = 500;
const SAVE_MS = 9000;

let chan: BroadcastChannel | null = null;
const say = (m: Msg) => chan?.postMessage(m);

/** 等別頁說出其中一句；沒人說就是 null。 */
function hear(want: Msg["type"][], ms: number): Promise<Msg["type"] | null> {
  return new Promise((resolve) => {
    const c = chan;
    if (!c) return resolve(null);
    const done = (v: Msg["type"] | null) => {
      c.removeEventListener("message", on);
      window.clearTimeout(timer);
      resolve(v);
    };
    const on = (e: MessageEvent<Msg>) => {
      if (want.includes(e.data?.type)) done(e.data.type);
    };
    const timer = window.setTimeout(() => done(null), ms);
    c.addEventListener("message", on);
  });
}

const working = () => useJobs.getState().jobs.some((j) => j.status === "running" || j.status === "queued");

/** 這一頁開始聽別頁說話。`save` = 把手上的修改寫進專案檔，寫好回 true。桌面版什麼都不做。 */
export function installTabs(role: Role, save: () => Promise<boolean>): () => void {
  if (!isWeb() || typeof BroadcastChannel === "undefined") return () => {};
  const c = new BroadcastChannel(NAME);
  chan = c;
  c.addEventListener("message", (e: MessageEvent<Msg>) => {
    const live = useWebLink.getState().state === "ok";
    switch (e.data?.type) {
      case "hello":
        useWebLink.setState({ taker: e.data.role });
        return;
      case "save":
        if (!live) return;
        // 工作做到一半被接手，結果就沒有地方收了
        if (working()) return say({ type: "busy" });
        say({ type: "saving" });
        void save().then((ok) => ok && say({ type: "saved" }));
        return;
      case "resume":
        if (role !== "editor" || live) return;
        say({ type: "resuming" });
        location.reload();
    }
  });
  say({ type: "hello", role });
  return () => {
    c.close();
    if (chan === c) chan = null;
  };
}

/** saved = 正在用的那一頁存好了；busy = 它還有工作在跑；nobody = 沒有別頁在用；timeout = 一直沒存好。 */
export type Asked = "saved" | "busy" | "nobody" | "timeout";

/** 接手之前，請正在用的那一頁先把修改存好。 */
export async function askSaved(): Promise<Asked> {
  const first = hear(["saving", "saved", "busy"], ANSWER_MS);
  say({ type: "save" });
  const a = await first;
  if (a === null) return "nobody";
  if (a === "busy" || a === "saved") return a;
  return (await hear(["saved"], SAVE_MS)) ? "saved" : "timeout";
}

/** 上架台用：請停著的剪輯台那一頁接回去。那一頁已經關了就回 false。 */
export async function askResume(): Promise<boolean> {
  const a = hear(["resuming"], ANSWER_MS);
  say({ type: "resume" });
  return (await a) !== null;
}
