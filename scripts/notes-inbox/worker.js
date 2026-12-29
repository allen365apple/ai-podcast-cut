// 最後更新：2026-12-29 18:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪輯經驗的收件口，金鑰只放在這裡，夥伴的剪輯台不用填
//
// 剪輯經驗的收件口（Cloudflare Worker）。剪輯台把檔案交給它，它用自己手上的金鑰存進團隊的私人 repo。
// 夥伴的電腦上沒有金鑰，所以他們只能新增：不能改、不能刪、也看不到別人傳的。
//
//   POST /notes  收一份剪輯經驗，存成 notes/<集名>/<時間> <人> <電腦>.json
//   GET  /guide  回剪輯守則
//
// 網址會包在發出去的程式裡，等於誰都可能打得到，所以：路徑和檔名由這裡決定、有大小和次數限制、
// 除了守則什麼都不給看。不記錄內容。
//
// 設定：REPO（帳號/repo）、GITHUB_TOKEN（只能讀寫那個 repo 內容的金鑰，用 Secret）、LIMIT（次數限制）。
import { Buffer } from "node:buffer";

/** 一集幾百刀大約幾百 KB。 */
const MAX = 4 * 1024 * 1024;
const GUIDE = "剪輯守則.md";

const say = (result, status = 200) => Response.json({ result }, { status, headers: { "cache-control": "no-store" } });

/** 名字變成檔名：拿掉會變成路徑的字，太長就截短。 */
export function tidy(name, none = "未命名") {
  const s = String(typeof name === "string" ? name : "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|#%]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  return [...s].slice(0, 60).join("").trimEnd() || none;
}

/** 台北時間 YYYYMMDD-HHMMSS。放在檔名最前面，照檔名排就是照時間排。 */
export const stamp = (now) => new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

function github(env, path, init = {}) {
  const url = `https://api.github.com/repos/${env.REPO}${path.map((p) => `/${encodeURIComponent(p)}`).join("")}`;
  return fetch(url, {
    ...init,
    redirect: "manual",
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "cut-notes-inbox",
      "x-github-api-version": "2022-11-28",
      ...init.headers,
    },
  });
}

/** 金鑰過期、被撤掉、或沒有權限：夥伴自己修不了，要跟一般的失敗分開說。 */
const refused = (r) => (r.status === 401 || r.status === 403 || r.status === 404 ? say("closed", 503) : say("failed", 502));

async function receive(req, env, now) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return say("failed", 413);
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > MAX) return say("failed", 413);
  let notes;
  try {
    notes = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return say("failed", 400);
  }
  if (!notes || typeof notes !== "object" || !Array.isArray(notes.cuts) || typeof notes.episode?.name !== "string") return say("failed", 400);

  // 裡面有被剪掉的話：repo 不是私人的就不存
  const repo = await github(env, []);
  if (!repo.ok) return refused(repo);
  const priv = (await repo.json()).private;
  if (priv !== true) return priv === false ? say("public", 503) : say("failed", 502);

  const episode = tidy(notes.episode.name);
  const who = tidy(notes.from?.user, "不明");
  const computer = tidy(notes.from?.computer, "不明");
  const file = `${stamp(now)} ${tidy(`${who} ${computer}`)}.json`;
  // 不帶 sha：GitHub 遇到已經有的檔名會拒絕，不會蓋掉
  const body = JSON.stringify({ message: `剪輯經驗：${episode}（${who}，${computer}）`, content: Buffer.from(bytes).toString("base64") });
  for (let left = 1; ; left--) {
    const r = await github(env, ["contents", "notes", episode, file], { method: "PUT", body });
    if (r.ok) return say("ok");
    // 兩個人同時傳會撞在一起，等一下再送一次就好
    if (r.status !== 409 || !left) return refused(r);
    await new Promise((ok) => setTimeout(ok, 1500));
  }
}

async function guide(env) {
  const r = await github(env, ["contents", GUIDE], { headers: { accept: "application/vnd.github.raw+json" } });
  if (!r.ok) return refused(r);
  return new Response(await r.text(), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
}

export async function handle(req, env, now = new Date()) {
  const { pathname } = new URL(req.url);
  const job = { "POST /notes": () => receive(req, env, now), "GET /guide": () => guide(env) }[`${req.method} ${pathname}`];
  if (!job) return new Response(null, { status: 404 });
  if (!env.GITHUB_TOKEN) return say("closed", 503);
  const { success } = await env.LIMIT.limit({ key: `${pathname} ${req.headers.get("cf-connecting-ip") ?? ""}` });
  if (!success) return say("busy", 429);
  try {
    return await job();
  } catch {
    return say("failed", 502);
  }
}

export default { fetch: (req, env) => handle(req, env) };
