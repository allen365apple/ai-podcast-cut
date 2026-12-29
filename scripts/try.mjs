// 最後更新：2026-12-29 20:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：開一份跟平常用的完全分開的試用版
// npm run try：把手上的程式編好，在 http://localhost:5490 開起來。
// 設定、草稿、快取都放在專案裡的 .try/，不會碰到平常用的那一份，也不會上傳剪輯經驗。
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", ...opts });
  if (r.error) {
    console.error(`沒辦法執行 ${cmd}：${r.error.message}`);
    process.exit(1);
  }
  return r.status ?? 0;
};

const port = process.env.AICUT_WEB_PORT ?? "5490";
// 上一份還開著的話，主程式只會把人帶回舊的那一頁，看到的就不是剛改的
if (await fetch(`http://localhost:${port}/api/ping`).then((r) => r.ok, () => false)) {
  console.error(`試用版還開著（http://localhost:${port}）。先關掉它再執行一次。`);
  process.exit(1);
}

const built = run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"]);
if (built) process.exit(built);
console.log(`介面好了，接著編主程式（第一次要幾分鐘）。好了會自己打開 http://localhost:${port}`);
process.exit(
  run("cargo", ["run"], {
    cwd: `${root}/src-tauri`,
    env: { ...process.env, AICUT_WEB_PORT: port, AICUT_WEB: "1", AICUT_WEB_DIST: `${root}/dist`, AICUT_DATA_DIR: `${root}/.try` },
  }),
);
