// 最後更新：2026-12-29 18:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：收件口的測試
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error 純 JS 的 Worker
import { handle, stamp, tidy } from "./worker.js";

const NOTES = { from: { user: "測試 小明", computer: "小明的/筆電" }, episode: { name: "EP1 測試/集名" }, cuts: [] };
const env = (more = {}) => ({ REPO: "someone/show-notes", GITHUB_TOKEN: "made-up", LIMIT: { limit: async () => ({ success: true }) }, ...more });
const post = (body: unknown) => new Request("https://inbox.test/notes", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const NOW = new Date("2026-01-02T03:04:05Z");

/** 照順序回答的假 GitHub。 */
function hub(...says: [number, unknown][]) {
  const seen: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    const [status, body] = says.length > 1 ? says.shift()! : says[0];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  });
  return seen;
}
const result = async (r: Response) => [r.status, ((await r.json()) as { result: string }).result];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("收件口", () => {
  it("確認是私人的才存；檔名、訊息寫著是誰傳的；只新增不蓋掉", async () => {
    const seen = hub([200, { private: true }], [201, {}]);
    expect(await result(await handle(post(NOTES), env(), NOW))).toEqual([200, "ok"]);
    expect(decodeURIComponent(seen[1].url)).toBe("https://api.github.com/repos/someone/show-notes/contents/notes/EP1 測試 集名/20260102-110405 測試 小明 小明的 筆電.json");
    expect(seen[1].init.method).toBe("PUT");
    const body = JSON.parse(seen[1].init.body as string);
    expect(body.message).toBe("剪輯經驗：EP1 測試 集名（測試 小明，小明的 筆電）");
    expect(JSON.parse(Buffer.from(body.content, "base64").toString())).toEqual(NOTES);
    expect(body).not.toHaveProperty("sha");
  });

  it("repo 是公開的、或看不出來，就不存", async () => {
    let seen = hub([200, { private: false }]);
    expect(await result(await handle(post(NOTES), env()))).toEqual([503, "public"]);
    expect(seen).toHaveLength(1);
    seen = hub([200, {}]);
    expect(await result(await handle(post(NOTES), env()))).toEqual([502, "failed"]);
    expect(seen).toHaveLength(1);
  });

  it("不像剪輯經驗的不收，也不去打擾 GitHub", async () => {
    const seen = hub([200, {}]);
    for (const bad of ["不是 JSON", "[]", "null", { cuts: [] }, { episode: { name: "x" } }, { episode: { name: 1 }, cuts: [] }, "x".repeat(4 * 1024 * 1024 + 1)]) {
      expect((await handle(post(bad), env())).status).toBeGreaterThanOrEqual(400);
    }
    expect(seen).toHaveLength(0);
  });

  it("金鑰過期或沒有權限，跟一般的失敗分得出來；回應裡沒有金鑰", async () => {
    for (const [code, want] of [[401, "closed"], [404, "closed"], [500, "failed"], [302, "failed"]] as const) {
      hub([code, {}]);
      const r = await handle(post(NOTES), env());
      expect(((await r.clone().json()) as { result: string }).result).toBe(want);
      expect(await r.text()).not.toContain("made-up");
    }
    hub([200, { private: true }], [403, {}]);
    expect(await result(await handle(post(NOTES), env()))).toEqual([503, "closed"]);
    expect(await result(await handle(post(NOTES), env({ GITHUB_TOKEN: undefined })))).toEqual([503, "closed"]);
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("斷線")));
    expect(await result(await handle(post(NOTES), env()))).toEqual([502, "failed"]);
  });

  it("兩個人同時傳撞到會再試一次；同名的不會蓋掉", async () => {
    vi.useFakeTimers();
    let seen = hub([200, { private: true }], [409, {}], [201, {}]);
    const r = handle(post(NOTES), env());
    await vi.runAllTimersAsync();
    expect(await result(await r)).toEqual([200, "ok"]);
    expect(seen).toHaveLength(3);
    seen = hub([200, { private: true }], [422, {}]);
    expect(await result(await handle(post(NOTES), env()))).toEqual([502, "failed"]);
    expect(seen).toHaveLength(2);
  });

  it("傳太多次會擋；其他路徑什麼都沒有", async () => {
    const seen = hub([200, "# 守則"]);
    expect(await result(await handle(post(NOTES), env({ LIMIT: { limit: async () => ({ success: false }) } })))).toEqual([429, "busy"]);
    for (const [m, p] of [["GET", "/"], ["GET", "/notes"], ["DELETE", "/notes"], ["PUT", "/guide"], ["GET", "/notes/x.json"]]) {
      expect((await handle(new Request(`https://inbox.test${p}`, { method: m }), env())).status).toBe(404);
    }
    expect(seen).toHaveLength(0);
    const r = await handle(new Request("https://inbox.test/guide"), env());
    expect(await r.text()).toBe("# 守則");
    expect(decodeURIComponent(seen[0].url)).toMatch(/\/contents\/剪輯守則\.md$/);
  });

  it("名字變成檔名", () => {
    expect(tidy("../..")).toBe("未命名");
    expect(tidy("a/../b")).toBe("a .. b");
    expect(tidy(undefined, "不明")).toBe("不明");
    expect([...tidy("字".repeat(200))]).toHaveLength(60);
    expect(stamp(new Date("2026-12-31T16:00:00Z"))).toBe("20270101-000000");
  });
});
