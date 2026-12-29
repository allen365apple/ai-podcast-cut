// 最後更新：2026-12-28 20:47（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：很小的 XML 讀法，給匯入別的軟體的時間軸用
// 很小的 XML 讀法：只要元素、屬性、文字。時間軸檔都是機器寫的，用不到命名空間、DTD 那些。
// 不用瀏覽器的 DOMParser：這樣測試（Node）和畫面跑的是同一份程式。

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  kids: XmlNode[];
  /** 這個元素自己的文字（不含子元素的）。 */
  text: string;
}

/** 巢狀深到這裡就當成壞檔。 */
const MAX_DEPTH = 200;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function unescape(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (all, k: string) => {
    if (k[0] !== "#") return NAMED[k] ?? all;
    const code = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const ATTR = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** 讀成一棵樹，回最外層那個元素。讀不懂回 null。 */
export function parseXml(src: string): XmlNode | null {
  const root: XmlNode = { tag: "", attrs: {}, kids: [], text: "" };
  const stack = [root];
  let at = 0;
  while (at < src.length) {
    const lt = src.indexOf("<", at);
    const top = stack[stack.length - 1];
    if (lt < 0) break;
    if (lt > at) top.text += src.slice(at, lt);
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      if (end < 0) return null;
      at = end + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      if (end < 0) return null;
      top.text += src.slice(lt + 9, end).replace(/&/g, "&amp;");
      at = end + 3;
    } else if (src[lt + 1] === "?" || src[lt + 1] === "!") {
      const end = src.indexOf(">", lt);
      if (end < 0) return null;
      at = end + 1;
    } else {
      const end = src.indexOf(">", lt);
      if (end < 0) return null;
      const body = src.slice(lt + 1, end);
      at = end + 1;
      if (body[0] === "/") {
        if (stack.length < 2 || top.tag !== body.slice(1).trim()) return null;
        top.text = unescape(top.text.trim());
        stack.pop();
        continue;
      }
      const selfClosing = body.endsWith("/");
      const inner = selfClosing ? body.slice(0, -1) : body;
      const cut = inner.search(/\s/);
      const node: XmlNode = { tag: cut < 0 ? inner : inner.slice(0, cut), attrs: {}, kids: [], text: "" };
      if (!node.tag) return null;
      if (cut >= 0) for (const m of inner.slice(cut).matchAll(ATTR)) node.attrs[m[1]] = unescape(m[2] ?? m[3] ?? "");
      top.kids.push(node);
      if (!selfClosing) {
        if (stack.length >= MAX_DEPTH) return null;
        stack.push(node);
      }
    }
  }
  return stack.length === 1 && root.kids.length === 1 ? root.kids[0] : null;
}

/** 直接底下第一個叫這個名字的。 */
export const kid = (n: XmlNode | undefined, tag: string): XmlNode | undefined => n?.kids.find((k) => k.tag === tag);
export const kids = (n: XmlNode | undefined, tag: string): XmlNode[] => n?.kids.filter((k) => k.tag === tag) ?? [];
/** 直接底下那個元素的文字；沒有回空字串。 */
export const val = (n: XmlNode | undefined, tag: string): string => kid(n, tag)?.text ?? "";
/** 直接底下那個元素的數字；沒有或不是數字回 null。 */
export function num(n: XmlNode | undefined, tag: string): number | null {
  const s = val(n, tag);
  const v = s === "" ? NaN : Number(s);
  return Number.isFinite(v) ? v : null;
}

/** 底下所有叫這個名字的（不管幾層），照檔案裡的順序。找到的那個不再往裡面找。 */
export function all(n: XmlNode | undefined, tag: string): XmlNode[] {
  const out: XmlNode[] = [];
  const todo = n ? [...n.kids].reverse() : [];
  while (todo.length) {
    const x = todo.pop()!;
    if (x.tag === tag) out.push(x);
    else for (let i = x.kids.length - 1; i >= 0; i--) todo.push(x.kids[i]);
  }
  return out;
}
