// 最後更新：2026-12-29 20:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：回報做成對話裡的一張卡片，按送出才會送；工具壞了 AI 也可以主動放一張
import { t as tr } from "../i18n";
import { FIELD_MAX, KIND_LABEL, TURNS_MAX, type Kind } from "../report/compose";
import { privateNames } from "../report/send";
import { scrub } from "../report/scrub";
import { int, text, ToolError, type ToolSpec } from "./kit";

const field = { type: "string", maxLength: FIELD_MAX };

export const REPORT_TOOL: ToolSpec = {
  name: "report_bug",
  description:
    "回報剪輯台本身的問題給做剪輯台的人。會在對話裡放一張卡片，使用者看過、按「送出」才會送，而且會公開在 GitHub。什麼時候用：使用者說要回報、反應問題（直接放，不用先問要不要；講得太少、你也查不到時才先問一句）；或你自己碰到剪輯台的工具壞了（不是你參數給錯）、使用者要的功能剪輯台沒有、說明讓人誤會，也主動放一張，同一個問題只放一次，放完繼續做他原本要的事。用你自己的話寫，不猜原因；不要寫節目內容、逐字稿、集名、人名、檔名、路徑，也不要引用使用者的話。版本、電腦、最近的錯誤訊息會自動附上，要不要附對話由使用者在卡片上選。",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: Object.keys(KIND_LABEL), description: "bug 壞了、confusing 看不懂、missing 少了功能、other 其他" },
      about: { type: "string", maxLength: 40, description: "哪個功能，例如「分割」「自動調整」" },
      expected: { ...field, description: "本來應該怎樣" },
      actual: { ...field, description: "實際上怎樣；第一句會當標題" },
      workaround: { ...field, description: "後來改用什麼做法；沒有就空白" },
      turns: { type: "integer", minimum: 1, description: "問題發生在最近幾輪對話（含這一輪）" },
    },
    required: ["kind", "about", "expected", "actual", "workaround"],
    additionalProperties: false,
  },
  run: (_, args) => {
    const names = privateNames();
    const get = (k: string, max = FIELD_MAX) => scrub(text(args[k], max), names, true);
    const draft = {
      kind: (Object.keys(KIND_LABEL).includes(args.kind as string) ? args.kind : "other") as Kind,
      about: get("about", 40),
      expected: get("expected"),
      actual: get("actual"),
      workaround: get("workaround"),
      turns: Math.min(TURNS_MAX, Math.max(1, int(args.turns) ?? 1)),
    };
    if (!draft.about || !draft.actual) throw new ToolError("about 和 actual 都要寫。");
    return {
      label: tr("回報問題"),
      report: { kind: "report", id: crypto.randomUUID(), draft, at: Date.now(), status: "pending" },
      text: "回報卡片放在對話裡了，還沒有送出：使用者看過自己選送或不送，你不會知道他選了什麼。不要等他、不要說已經回報了，也不用把內容再寫一次。他要改內容才再呼叫一次。",
    };
  },
};
