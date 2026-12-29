// 最後更新：2026-12-29 20:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剛打開的頁面接手之前，正在用的那一頁要先存好
import { afterEach, describe, expect, it, vi } from "vitest";
import { askSaved, CHANNEL, type Msg } from "./handoff";

const LIVE = { held: [{ name: "aicut:live" }] };
const locks = (q: unknown) => vi.stubGlobal("navigator", { locks: { query: async () => q } });
let other: BroadcastChannel | null = null;
/** 另一頁：聽到「先存好」就照順序回這幾句。 */
function otherTab(...answers: Msg["type"][]) {
  const heard: string[] = [];
  other = new BroadcastChannel(CHANNEL);
  other.onmessage = (e) => {
    heard.push((e as MessageEvent<Msg>).data.type);
    answers.forEach((type, i) => setTimeout(() => other?.postMessage({ type }), i * 20));
  };
  return heard;
}

afterEach(() => {
  other?.close();
  other = null;
  vi.unstubAllGlobals();
});

describe("askSaved", () => {
  it("等到那一頁說存好了才往下", async () => {
    locks(LIVE);
    const heard = otherTab("saving", "saved");
    expect(await askSaved()).toBe("saved");
    expect(heard).toEqual(["save"]);
  });

  it("那一頁還有工作在跑：不接手", async () => {
    locks(LIVE);
    otherTab("busy");
    expect(await askSaved()).toBe("busy");
  });

  it("沒有別頁在用：不問也不等", async () => {
    locks({ held: [] });
    const heard = otherTab("saving", "saved");
    expect(await askSaved()).toBe("nobody");
    expect(heard).toEqual([]);
  });

  it("拿著鎖但沒應聲（分頁被瀏覽器凍住）：等一下就接手", async () => {
    locks(LIVE);
    expect(await askSaved()).toBe("nobody");
  });
});
