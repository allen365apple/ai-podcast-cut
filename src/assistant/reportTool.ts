// 最後更新：2026-12-29 20:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：AI 把使用者講的問題整理好，填進回報視窗（送出由使用者自己按）
import { t as tr } from "../i18n";
import { TEXT_MAX, TITLE_MAX } from "../report/compose";
import { openDialog } from "../store/dialogs";
import { text, ToolError, type ToolSpec } from "./kit";

export const REPORT_TOOL: ToolSpec = {
  name: "report_bug",
  description:
    "使用者說要回報問題、回報 bug、跟做軟體的人反應時用。只會打開回報視窗、把你寫的填進去，使用者看過自己按送出，會公開在 GitHub。先弄清楚三件事：他做了什麼、看到什麼、本來應該怎樣；缺了就先問，一次問完，最多問一輪。title：一句話講哪裡壞了，40 字以內。text：Markdown，分「怎麼發生的」「看到什麼」「本來應該怎樣」，只寫他說的和你用工具查到的事實，不要猜原因。因為是公開的：不要寫節目內容、逐字稿、集名、人名、檔名、路徑。版本、電腦、最近的錯誤訊息會自動附上，不用寫。使用者只是抱怨、沒說要回報，先幫他解決，解決不了再問他要不要回報。",
  inputSchema: { type: "object", properties: { title: { type: "string" }, text: { type: "string" } }, required: ["title", "text"], additionalProperties: false },
  run: (_, args) => {
    const [title, body] = [text(args.title, TITLE_MAX), text(args.text, TEXT_MAX)];
    if (!title || !body) throw new ToolError("title 和 text 都要給。");
    openDialog("report", { title, text: body });
    return { label: tr("寫好回報，等你按送出"), text: "填進回報視窗了，還沒有送出：請使用者看過內容、自己按「送出」。不要說已經回報了。" };
  },
};
