// 最後更新：2026-12-28 20:47（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試：小 XML 讀法
import { describe, expect, it } from "vitest";
import { all, kid, kids, num, parseXml, val } from "./xml";

describe("小 XML 讀法", () => {
  it("元素、屬性、文字、自己關起來的元素", () => {
    const r = parseXml(`<?xml version="1.0"?>\n<!DOCTYPE a>\n<a v="5"><!-- 註解 <b> --><b id='x y'>  12 </b><c/><b>三</b></a>`)!;
    expect(r.tag).toBe("a");
    expect(r.attrs).toEqual({ v: "5" });
    expect(kids(r, "b").map((b) => b.text)).toEqual(["12", "三"]);
    expect(kid(r, "b")?.attrs.id).toBe("x y");
    expect(kid(r, "c")).toEqual({ tag: "c", attrs: {}, kids: [], text: "" });
    expect([num(r, "b"), num(r, "c"), num(r, "none"), val(r, "none")]).toEqual([12, null, null, ""]);
  });

  it("跳脫字元與 CDATA", () => {
    const r = parseXml(`<a t="&quot;A&amp;B&quot;">&lt;x&gt; &#20013;&#x6587; &unknown; <![CDATA[<raw> & ]]></a>`)!;
    expect(r.attrs.t).toBe('"A&B"');
    expect(r.text).toBe("<x> 中文 &unknown; <raw> &");
  });

  it("all：不管幾層都找，照順序，找到的不再往裡面找", () => {
    const r = parseXml(`<r><x><k n="1"><k n="內"/></k></x><k n="2"/><y><z><k n="3"/></z></y></r>`)!;
    expect(all(r, "k").map((k) => k.attrs.n)).toEqual(["1", "2", "3"]);
    expect(all(undefined, "k")).toEqual([]);
  });

  it("壞掉的回 null：沒關、關錯、兩個最外層、太深", () => {
    expect(parseXml("<a><b></a>")).toBeNull();
    expect(parseXml("<a>")).toBeNull();
    expect(parseXml("<a/><b/>")).toBeNull();
    expect(parseXml("不是 XML")).toBeNull();
    expect(parseXml("<a><!-- 沒關")).toBeNull();
    expect(parseXml("<a>".repeat(300) + "</a>".repeat(300))).toBeNull();
    expect(parseXml("<a>".repeat(50) + "</a>".repeat(50))?.tag).toBe("a");
  });
});
