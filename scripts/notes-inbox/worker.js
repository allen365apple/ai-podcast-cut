// 最後更新：2026-12-29 20:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：多一條路：回報問題，在公開的 repo 開 issue（另一把金鑰）
//
// 剪輯經驗的收件口（Cloudflare Worker）。剪輯台把檔案交給它，它用自己手上的金鑰存進團隊的私人 repo。
// 夥伴的電腦上沒有金鑰，所以他們只能新增：不能改、不能刪、也看不到別人傳的。
//
//   POST /notes  收一份剪輯經驗，存成 notes/<集名>/<時間> <人> <電腦>.json
//   GET  /guide  回剪輯守則
//   POST /report 回報問題，在公開的 repo 開一則 issue
//
// 網址會包在發出去的程式裡，等於誰都可能打得到，所以：路徑和檔名由這裡決定、有大小和次數限制、
// 除了守則什麼都不給看。不記錄內容。
//
// 設定：REPO（帳號/repo）、GITHUB_TOKEN（只能讀寫那個 repo 內容的金鑰，用 Secret）、LIMIT（次數限制）。
// 回報問題另外用 ISSUES_REPO 和 ISSUES_TOKEN（只能寫那個 repo 的 Issues）、REPORT_LIMIT：
// 兩把金鑰各管各的，這裡出事也動不到公開 repo 的程式碼。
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

const github = (env, path, init) => ask(env.REPO, env.GITHUB_TOKEN, path, init);

function ask(repo, token, path, init = {}, query = "") {
  const url = `https://api.github.com/repos/${repo}${path.map((p) => `/${encodeURIComponent(p)}`).join("")}${query}`;
  return fetch(url, {
    ...init,
    redirect: "manual",
    headers: {
      authorization: `Bearer ${token}`,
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

// ---- 回報問題 ----

const LABEL = "夥伴回報";
/** 一天最多開這麼多則：網址誰都打得到，不能讓人拿來洗版。 */
const DAY_MAX = 30;
const TITLE_MAX = 120;
const BODY_MAX = 12_000;

/**
 * 會公開、而且算在 repo 主人頭上：不能標記到別人，不能塞圖片和 HTML（中間插一個看不見的字，讀起來一樣）。
 * 剪輯台送出前已經遮過，這裡再擋一次信箱和電腦上的使用者名稱。
 */
export const tame = (s) => s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "〈信箱〉").replace(/([\\/]Users[\\/]+)[^\\/\s]+/gi, "$1〈使用者〉").replace(/@(?=[A-Za-z0-9])/g, "@\u200b").replace(/!(?=\[)/g, "!\u200b").replace(/<(?=[A-Za-z/!])/g, "<\u200b");

async function report(req, env, now) {
  const { ISSUES_REPO: repo, ISSUES_TOKEN: token } = env;
  if (!repo || !token) return say("closed", 503);
  const raw = await req.text();
  if (raw.length > 4 * BODY_MAX) return say("failed", 413);
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    return say("failed", 400);
  }
  const title = typeof v?.title === "string" ? v.title.replace(/\s+/g, " ").trim() : "";
  const body = typeof v?.body === "string" ? v.body.trim() : "";
  if (!title || !body || title.length > TITLE_MAX || body.length > BODY_MAX) return say("failed", 400);

  const day = new Date(now.getTime() - 86400e3);
  const list = await ask(repo, token, ["issues"], {}, `?state=all&per_page=${DAY_MAX}&since=${day.toISOString()}`);
  if (!list.ok) return refused(list);
  if ((await list.json()).filter((x) => new Date(x.created_at) >= day).length >= DAY_MAX) return say("full", 429);

  const r = await ask(repo, token, ["issues"], { method: "POST", body: JSON.stringify({ title: tame(title), body: tame(body), labels: [LABEL, v.kind === "idea" ? "enhancement" : "bug"] }) });
  if (!r.ok) return refused(r);
  return Response.json({ result: "ok", number: (await r.json()).number }, { headers: { "cache-control": "no-store" } });
}

export async function handle(req, env, now = new Date()) {
  const { pathname } = new URL(req.url);
  const job = { "POST /notes": () => receive(req, env, now), "GET /guide": () => guide(env), "POST /report": () => report(req, env, now) }[`${req.method} ${pathname}`];
  if (!job) return new Response(null, { status: 404 });
  if (pathname !== "/report" && !env.GITHUB_TOKEN) return say("closed", 503);
  const limit = pathname === "/report" ? env.REPORT_LIMIT : env.LIMIT;
  // 回報會公開，所以不分是誰、合起來算。這個次數是 Cloudflare 各機房分開算的，擋一時的連發；真正的上限是 DAY_MAX
  const { success } = await limit.limit({ key: pathname === "/report" ? pathname : `${pathname} ${req.headers.get("cf-connecting-ip") ?? ""}` });
  if (!success) return say("busy", 429);
  try {
    return await job();
  } catch {
    return say("failed", 502);
  }
}

export default { fetch: (req, env) => handle(req, env) };
