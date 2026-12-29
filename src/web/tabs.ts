// 最後更新：2026-12-29 20:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：還沒接上後端的頁面不應聲；「請對方先存好」搬到 handoff.ts
// 同一份專案同時只有一頁接著後端。這裡是同一個瀏覽器裡幾頁之間講話的地方：
// 誰剛打開（它會接手）、接手之前請正在用的那一頁先存好、上架台請剪輯台那一頁接回去。
import { useJobs } from "../store/jobs";
import { isWeb, useWebLink, type Role } from "./env";
import { ANSWER_MS, CHANNEL, hear, type Msg } from "./handoff";

let chan: BroadcastChannel | null = null;
const say = (m: Msg) => chan?.postMessage(m);

const working = () => useJobs.getState().jobs.some((j) => j.status === "running" || j.status === "queued");

/** 這一頁開始聽別頁說話。`save` = 把手上的修改寫進專案檔，寫好回 true。桌面版什麼都不做。 */
export function installTabs(role: Role, save: () => Promise<boolean>): () => void {
  if (!isWeb() || typeof BroadcastChannel === "undefined") return () => {};
  const c = new BroadcastChannel(CHANNEL);
  chan = c;
  c.addEventListener("message", (e: MessageEvent<Msg>) => {
    const { linked, state } = useWebLink.getState();
    const live = linked && state === "ok";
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

/** 上架台用：請停著的剪輯台那一頁接回去。那一頁已經關了就回 false。 */
export async function askResume(): Promise<boolean> {
  if (!chan) return false;
  const a = hear(chan, ["resuming"], ANSWER_MS);
  say({ type: "resume" });
  return (await a) !== null;
}
