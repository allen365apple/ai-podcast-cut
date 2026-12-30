// 最後更新：2026-12-31 03:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：使用者自己說要回報、或明確抱怨壞掉時才放卡片，不再主動跳出來
import { t as tr } from "../i18n";
import { extras, TEXT_MAX, TITLE_MAX } from "../report/compose";
import { troubles } from "../report/log";
import { scrub } from "../report/scrub";
import { thisMachine } from "../report/send";
import { text, ToolError, type ToolSpec } from "./kit";

/** 只附最近十分鐘的錯誤，更早的多半跟這件事無關。 */
const RECENT_MS = 10 * 60_000;

export const REPORT_TOOL: ToolSpec = {
  name: "report_bug",
  description:
    "把剪輯台本身的問題或想要的新功能，回報給做剪輯台的人。會在對話裡放一張卡片，使用者看過、按「送出」才會送，會放到公開的網頁上。只有兩種時候用：他自己說要回報、許願；或他明確抱怨剪輯台哪裡壞了、怪怪的。你做不到某件事、工具回錯誤、剪輯台沒有那個功能，都不要自己放：先講清楚做不到什麼、最接近的做法是什麼，他說要回報再放。同一件事只放一次。text 用一般人看得懂的話寫一小段：做了什麼、看到什麼、本來應該怎樣；知道的話再寫多常發生、以前會不會、後來怎麼繞過去。只寫他說的和你查到的事實，不要編步驟，缺了重要的就先問一句。不要貼逐字稿和對話，不要寫還沒上架的節目內容。版本、電腦、最近的錯誤訊息會自動附上，不用寫。",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["bug", "idea"], description: "bug＝哪裡壞了或怪怪的；idea＝想要的功能" },
      title: { type: "string", maxLength: 80, description: "一句話講是什麼" },
      text: { type: "string", maxLength: 1500 },
    },
    required: ["kind", "title", "text"],
    additionalProperties: false,
  },
  run: (_, args) => {
    const kind = args.kind === "idea" ? "idea" : "bug";
    const [title, body] = [scrub(text(args.title, TITLE_MAX)), scrub(text(args.text, TEXT_MAX))];
    if (!title || !body) throw new ToolError("title 和 text 都要寫。");
    const now = Date.now();
    // 放卡片當下就定好要附什麼：卡片上看到的就是送出去的
    const extra = extras({ ...thisMachine(), troubles: kind === "bug" ? troubles().filter((x) => now - x.at < RECENT_MS) : [], now });
    return {
      label: tr("回報問題"),
      report: { kind: "report", id: crypto.randomUUID(), type: kind, title: title.slice(0, TITLE_MAX), text: body, extra, status: "pending" },
      text: "回報卡片放在對話裡了，還沒有送出：使用者看過自己按送出或先不要，你不會知道他選了什麼。不要等他、不要說已經回報了，也不用把內容再寫一次。他要改內容就再呼叫一次，會換成新的一張。",
    };
  },
};
