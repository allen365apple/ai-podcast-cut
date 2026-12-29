// 最後更新：2026-12-26 07:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：介面檔另放一份在程式資料夾，換版後頁面不會卡在權限詢問
// 把剛編好的 dist-web 複製到程式資料夾的 web/。
// macOS 換過程式後會重新詢問「桌面」的權限，按允許之前讀不到桌面上的檔案；介面放在這裡，頁面就不會跟著卡住。
// 只有已經有 web/ 這個資料夾的電腦才會複製（用 AICUT_WEB_DIST 指過去）；其他人不受影響。
import { copyFileSync, cpSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const from = "dist-web";
const to = join(homedir(), "Library/Application Support/net.markkulab.aimusiccut/web");
if (process.platform !== "darwin" || !existsSync(to)) process.exit(0);
// index.html 最後才換：開到一半的頁面不會拿到還沒複製好的檔案
cpSync(from, to, { recursive: true, filter: (p) => p !== join(from, "index.html") });
copyFileSync(join(from, "index.html"), join(to, "index.html.new"));
renameSync(join(to, "index.html.new"), join(to, "index.html"));
console.log("已複製到程式資料夾");
