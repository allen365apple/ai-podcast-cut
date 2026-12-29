// 最後更新：2026-12-29 18:00（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：AI 回覆的 Markdown 交給 marked 切，補上中文常見的寫法
// 只用 marked 切成一塊一塊（tokens），不產生 HTML；怎麼畫在 Rich.tsx。
import { Marked, type Token, type Tokens } from "marked";

const md = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    // 只認兩條的刪除線：「約 1~2 分，3~4 分」的 ~ 是範圍
    del(src) {
      return src.startsWith("~~") ? false : undefined;
    },
  },
  extensions: [
    {
      // 標準規則下「**重點：**後面」收不了尾（標點後面緊接著字），中文天天這樣寫
      name: "strong",
      level: "inline",
      start: (src) => src.indexOf("**"),
      tokenizer(src) {
        const m = /^\*\*(?=[^\s*])((?:[^*\n]|\*(?!\*))+?)\*\*/.exec(src);
        return m ? { type: "strong", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
      },
    },
  ],
});

/** 「•」「1、」也當清單。程式碼區塊裡的不動。 */
function plainLists(text: string): string {
  let code = false;
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => {
      if (line.trimStart().startsWith("```")) code = !code;
      return code ? line : line.replace(/^(\s*)•\s+/, "$1- ").replace(/^(\s*\d+)、\s+/, "$1. ");
    })
    .join("\n");
}

export const markdown = (text: string): Token[] => md.lexer(plainLists(text));
export type { Token, Tokens };
