// 最後更新：2027-01-02 04:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新手教學的卡片只是擋掉瀏覽器自己的右鍵選單，不用登記
import ts from "typescript";
import { describe, expect, it } from "vitest";

const files = import.meta.glob<string>("../**/*.tsx", { query: "?raw", import: "default", eager: true });

/** 自己畫的元件裡，哪些是按得到的；名字放在哪個屬性。 */
const CONTROLS = new Set(["button", "a", "input", "select", "textarea", "IconButton", "Button", "Switch", "Slider", "Input", "Textarea", "Select"]);
const NAMES = new Set(["aria-label", "aria-labelledby", "title", "label", "placeholder"]);

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
const attrs = (x: Tag) => x.attributes.properties;
const attr = (x: Tag, name: string) => attrs(x).find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
const tagOf = (x: Tag) => x.tagName.getText();

/** 看得到的字：文字，或一段算出來的內容（圖示不算）。 */
function says(node: ts.JsxElement): boolean {
  return node.children.some((c) => {
    if (ts.isJsxText(c)) return !!c.getText().trim();
    if (ts.isJsxExpression(c)) return !!c.expression && !/^<(Icon|BrandIcon)\b[^]*\/>$/.test(c.expression.getText().trim());
    if (ts.isJsxElement(c)) return says(c);
    if (ts.isJsxFragment(c)) return true;
    return false;
  });
}

interface Bad {
  where: string;
  why: string;
}
function check(file: string, text: string): { bad: Bad[]; rightClick: boolean; registers: boolean } {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bad: Bad[] = [];
  let rightClick = false;
  const at = (n: ts.Node) => `${file}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const visit = (n: ts.Node, labelled: boolean): void => {
    const tag = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    let inside = labelled;
    if (tag) {
      const name = tagOf(tag);
      if (attr(tag, "onContextMenu") && !["props.onContextMenu"].includes(name)) rightClick = true;
      const hidden = /type="(hidden|file)"/.test(tag.getText()) || !!attr(tag, "aria-hidden");
      const role = attr(tag, "role")?.initializer?.getText().replace(/"/g, "");
      if ((CONTROLS.has(name) || role === "button") && !hidden && !labelled) {
        const spread = attrs(tag).some((p) => ts.isJsxSpreadAttribute(p));
        const named = attrs(tag).some((p) => ts.isJsxAttribute(p) && NAMES.has(p.name.getText()));
        if (!named && !spread && !(ts.isJsxElement(n) && says(n))) bad.push({ where: at(n), why: `<${name}> 沒有名字` });
      }
      // 包在 <label> 或 <Field label> 裡的欄位，名字就是那個標籤
      if (name === "label" || (name === "Field" && attr(tag, "label")) || (name === "Row" && attr(tag, "label"))) inside = true;
      // 按得到卻不是按鈕：讀畫面的時候會漏掉
      if (/^[a-z]/.test(name) && !CONTROLS.has(name) && !role && attr(tag, "onClick")) {
        const code = attr(tag, "onClick")!.initializer!.getText();
        if (!/stopPropagation|onClose|onBackdrop|dismiss|resolveConfirm|resolvePrompt|\.blur\(\)/.test(code)) bad.push({ where: at(n), why: `<${name} onClick> 要改成按鈕` });
      }
    }
    ts.forEachChild(n, (c) => visit(c, inside));
  };
  visit(src, false);
  return { bad, rightClick, registers: text.includes("useRightClick(") };
}

/** 右鍵只是往上傳、或只是擋掉瀏覽器自己的選單：選單本身由上一層登記。 */
const PASSES_UP = new Set(["ui/MenuPanel.tsx", "transcript/TranscriptEditor.tsx", "timeline/Timeline.tsx", "guide/Guide.tsx"]);

describe("畫面上的按鈕，AI 助手都講得出來", () => {
  const all = Object.entries(files).map(([path, text]) => ({ f: path.replace(/^\.\.\/|^\.\//, (x) => (x === "./" ? "ui/" : "")), ...check(path, text) }));
  it("每一顆都有名字（讀畫面的時候靠它），按得到的都是真的按鈕", () => {
    expect(all.length).toBeGreaterThan(60);
    expect(all.flatMap((x) => x.bad)).toEqual([]);
  });
  it("每一種右鍵選單都有登記", () => {
    expect(all.filter((x) => x.rightClick && !x.registers && !PASSES_UP.has(x.f)).map((x) => x.f)).toEqual([]);
  });
});
