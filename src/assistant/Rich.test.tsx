// 最後更新：2026-12-31 01:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：改成先切好再畫
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { markdown } from "./markdown";
import Rich from "./Rich";

/** 只留標籤和文字，樣式不看。 */
const html = (text: string) => renderToStaticMarkup(<Rich tokens={markdown(text)} />).replace(/ (?:class|title|type|scope|aria-hidden|target|rel)="[^"]*"/g, "").replace(/^<div>|<\/div>$/g, "");

describe("AI 回覆的排版", () => {
  it("表格：每一格都在，格子裡的時間、句子、粗體照樣有用", () => {
    const out = html("先看這些：\n| 位置 | 內容 | 省 |\n|---|:-:|--:|\n| 約 1:55 | **搬桌子** | 2 分 |\n| 第 88 句 | 排隊 | 1 分 |\n\n後面");
    expect(out).toContain("<th>位置</th><th>內容</th><th>省</th>");
    expect(out).toContain("<td>約 <button>1:55</button></td><td><strong>搬桌子</strong></td><td>2 分</td>");
    expect(out).toContain("<button>第 88 句</button>");
    expect(out).toContain("<p>後面</p>");
    expect(out).not.toContain("|");
  });

  it("還在打字、表格只來了一半：不會壞", () => {
    const full = "| 位置 | 內容 |\n|---|---|\n| 1:55 | 搬桌子 |";
    for (let i = 0; i <= full.length; i++) expect(() => html(full.slice(0, i))).not.toThrow();
    expect(html("```\n還沒收尾")).toBe("<pre>還沒收尾</pre>");
  });

  it("段落、小標、清單（• 和 1、也算）、一層一層的清單", () => {
    expect(html("# 重點\n第一段\n接著\n\n• 甲\n• 乙")).toBe("<p>重點</p><p>第一段<br/>接著</p><ul><li>甲</li><li>乙</li></ul>");
    expect(html("1、 一\n2、 二")).toBe('<ol start="1"><li>一</li><li>二</li></ol>');
    expect(html("3. 三\n   - 小")).toBe('<ol start="3"><li>三<ul><li>小</li></ul></li></ol>');
  });

  it("中文的粗體：冒號、括號後面緊接著字也收得了尾", () => {
    expect(html("**第一批：**離主題較遠")).toBe("<p><strong>第一批：</strong>離主題較遠</p>");
    expect(html("這段**（可以剪）**留著")).toBe("<p>這段<strong>（可以剪）</strong>留著</p>");
  });

  it("~ 是範圍，~~ 才是刪除線", () => {
    expect(html("約 1~2 分，3~4 分")).toBe("<p>約 1~2 分，3~4 分</p>");
    expect(html("~~不要~~")).toBe("<p><del>不要</del></p>");
  });

  it("引用、分隔線、斜體、程式碼、待辦", () => {
    expect(html("> 他說\n\n---\n\n*斜* `a*b`")).toBe("<blockquote><p>他說</p></blockquote><hr/><p><em>斜</em> <code>a*b</code></p>");
    const todo = html("- [x] 剪好\n- [ ] 還沒");
    expect(todo).toContain("剪好");
    expect(todo).not.toContain("[ ]");
  });

  it("HTML 照原樣顯示成文字；連結只認網址", () => {
    expect(html("<img src=x onerror=alert(1)>")).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html("a <b>粗</b>")).not.toContain("<b>");
    expect(html("[看](https://example.com)")).toBe('<p><a href="https://example.com">看</a></p>');
    expect(html("[壞](javascript:alert(1))")).not.toContain("<a");
  });
});
