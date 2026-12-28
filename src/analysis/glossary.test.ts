// 最後更新：2026-12-29 04:31（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：表格裡標（✓）的錯字才自動改的測試
import { describe, expect, it } from "vitest";
import { applyFixes, findFixes, followGlossary, fromSettings, importGlossary, mergeGlossary, parseGlossary, promptCount, serializeGlossary, tally, toSettings, type Entry } from "./glossary";
import { normText } from "./normalize";
import type { Transcript } from "./types";

/** 每一句給一串「字」（辨識器切的那種：中文多半一個字一個）。 */
const tr = (...lines: string[][]): Transcript => {
  let id = 0;
  let ms = 0;
  const words: Transcript["words"] = [];
  const sentences: Transcript["sentences"] = [];
  const segments: Transcript["segments"] = [];
  lines.forEach((line, s) => {
    const ids = line.map((text) => {
      words.push({ id, segId: s, text, norm: normText(text), startMs: ms, endMs: ms + 200, prob: 1 });
      ms += 250;
      return id++;
    });
    sentences.push({ id: s, wordIds: ids, startMs: words[ids[0]].startMs, endMs: words[ids[ids.length - 1]].endMs, endsWithQuestion: false });
    segments.push({ id: s, startMs: 0, endMs: 0, text: line.join(""), avgLogprob: 0, noSpeechProb: 0, compressionRatio: 1, hallucination: false, wordIds: ids });
  });
  return { words, segments, sentences, vad: [], durationMs: ms, language: "zh", model: "" };
};
const texts = (t: Transcript) => t.sentences.map((s) => s.wordIds.map((i) => t.words[i].text).join(""));
const G = (text: string): Entry[] => parseGlossary(text);
const fix = (t: Transcript, g: string) => applyFixes(t, findFixes(t, G(g)).filter((f) => !f.ask)).transcript;

describe("詞表的寫法", () => {
  it("一行一個詞，等號後面是常聽錯的；加 ? 的要看上下文", () => {
    const g = G("# 主持人\n林小芳 = 林曉方、林小方，小方?\n阿土伯＝阿凸伯？\n\nKubo、Mirei");
    expect(g).toEqual([
      { right: "林小芳", wrongs: [{ text: "林曉方", ask: false }, { text: "林小方", ask: false }, { text: "小方", ask: true }] },
      { right: "阿土伯", wrongs: [{ text: "阿凸伯", ask: true }] },
      { right: "Kubo", wrongs: [] },
      { right: "Mirei", wrongs: [] },
    ]);
    expect(G(serializeGlossary(g))).toEqual(g);
  });

  it("同一個詞併成一筆；同一個錯字只對到先出現的那個，說法不一樣就當成要看上下文", () => {
    expect(G("甲乙 = 假意\n甲乙 = 甲意\n丙丁 = 假意?")).toEqual([
      { right: "甲乙", wrongs: [{ text: "假意", ask: true }, { text: "甲意", ask: false }] },
      { right: "丙丁", wrongs: [] },
    ]);
    // 錯字跟正確寫法一樣的不收
    expect(G("甲乙 = 甲乙、假意")[0].wrongs.map((w) => w.text)).toEqual(["假意"]);
  });

  it("存進設定分兩欄，讀回來一樣；只在錯字那欄出現的詞不會不見", () => {
    const g = G("林小芳 = 林曉方\nKubo\n阿土伯 = 阿凸伯?");
    const s = toSettings(g);
    expect(s.hotwords).toBe("林小芳,Kubo,阿土伯");
    expect(s.corrections).toBe("林小芳 = 林曉方\n阿土伯 = 阿凸伯?");
    expect(fromSettings(s.hotwords, s.corrections)).toEqual(g);
    expect(fromSettings("Kubo", "阿土伯 = 阿凸伯").map((e) => e.right)).toEqual(["Kubo", "阿土伯"]);
    expect(fromSettings("", "")).toEqual([]);
  });

  it("算得出前面幾個詞放得進辨識器的提示", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ right: `詞${String(i).padStart(2, "0")}`, wrongs: [] }));
    // 每個 3 個字加一個分隔：120 放得下 30 個
    expect(promptCount(many)).toBe(30);
    expect(promptCount(many.slice(0, 5))).toBe(5);
  });
});

describe("匯入詞表", () => {
  const md = [
    "# 說明文字不管它",
    "| 正確 | 逐字稿常見錯字 | 備註 |",
    "|---|---|---|",
    "| **林小芳**（製作人） | 林曉方、**林小方**、小方 | 很常錯 |",
    "| **阿土伯** | 阿凸伯、土伯 | ⚠️ 不能無腦取代，要看上下文 |",
    "| **Kubo／久保** | 酷寶 | 兩個寫法 |",
    "| **《山海之間：一本很長很長的書名》** | 山海隻間 | 書名 |",
    "| **米蕾** | — | 沒有錯字 |",
    "",
    "| 正確 | 逐字稿錯字 |",
    "|---|---|",
    "| 大橋頭 | 大喬頭（很少見） |",
  ].join("\n");

  it("Markdown 表格：拿掉粗體和括號裡的說明；錯字一律先當成要看上下文", () => {
    const r = importGlossary(md, "詞表.md");
    expect(r.entries).toEqual([
      { right: "林小芳", wrongs: [{ text: "林曉方", ask: true }, { text: "林小方", ask: true }, { text: "小方", ask: true }] },
      { right: "阿土伯", wrongs: [{ text: "阿凸伯", ask: true }, { text: "土伯", ask: true }] },
      { right: "Kubo", wrongs: [] },
      { right: "久保", wrongs: [] },
      { right: "山海之間", wrongs: [] },
      { right: "米蕾", wrongs: [] },
      { right: "大橋頭", wrongs: [{ text: "大喬頭", ask: true }] },
    ]);
    // 一列有兩個正確寫法、或書名太長的：不猜誰對誰，只收正確寫法
    expect(r.skipped).toBe(2);
  });

  it("csv：第一欄正確，後面都是錯字；一般文字檔照一行一個詞讀", () => {
    expect(importGlossary("正確,錯字\n林小芳,林曉方,林小方?\n米蕾", "a.csv").entries).toEqual([
      { right: "林小芳", wrongs: [{ text: "林曉方", ask: true }, { text: "林小方", ask: true }] },
      { right: "米蕾", wrongs: [] },
    ]);
    expect(importGlossary("林小芳 = 林曉方\n米蕾", "a.txt").entries.map((e) => e.right)).toEqual(["林小芳", "米蕾"]);
  });

  it("併進現有的：舊的順序不動，新的接後面，錯字合在一起", () => {
    expect(mergeGlossary(G("米蕾\n林小芳 = 林曉方"), G("林小芳 = 林小方\n阿土伯")).map((e) => `${e.right}:${e.wrongs.map((w) => w.text)}`)).toEqual(["米蕾:", "林小芳:林曉方,林小方", "阿土伯:"]);
  });
});

describe("照詞表改逐字稿", () => {
  it("錯字跨好幾個字也找得到；字數一樣就一個換一個，編號和時間都不動", () => {
    const t = tr(["今天", "林", "曉", "方", "來了"], ["林", "曉", "方", "說", "好"]);
    const out = fix(t, "林小芳 = 林曉方");
    expect(texts(out)).toEqual(["今天林小芳來了", "林小芳說好"]);
    expect(out.words.map((w) => [w.id, w.startMs, w.endMs])).toEqual(t.words.map((w) => [w.id, w.startMs, w.endMs]));
    expect(out.words[2]).toMatchObject({ text: "小", norm: "小" });
    expect(out.segments.map((s) => s.text)).toEqual(["今天林小芳來了", "林小芳說好"]);
    // 再跑一次沒有東西可以改
    expect(findFixes(out, G("林小芳 = 林曉方"))).toEqual([]);
  });

  it("字數不一樣：照比例分給原本那幾個字；塞不進去的標成只能手動改", () => {
    expect(texts(fix(tr(["去", "大", "喬", "逛"]), "大橋頭 = 大喬"))).toEqual(["去大橋頭逛"]);
    expect(fix(tr(["去", "大", "喬", "逛"]), "大橋頭 = 大喬").words.map((w) => w.text)).toEqual(["去", "大橋", "頭", "逛"]);
    expect(texts(fix(tr(["山", "海", "隻", "間"]), "山海 = 山海隻間"))).toEqual(["山海隻間"]);
    const stuck = findFixes(tr(["山", "海", "隻", "間"]), G("山海 = 山海隻間"));
    expect(stuck).toHaveLength(1);
    expect(stuck[0].next).toBeNull();
  });

  it("只蓋到一個字的一部分：沒蓋到的留著", () => {
    const out = fix(tr(["然後林", "曉方", "就說"]), "林小芳 = 林曉方");
    expect(out.words.map((w) => w.text)).toEqual(["然後林", "小芳", "就說"]);
    expect(texts(fix(tr(["跟阿凸", "伯講"]), "阿土伯 = 阿凸伯"))).toEqual(["跟阿土伯講"]);
  });

  it("英文不分大小寫，字前面的空白留著", () => {
    const out = fix(tr(["用", " ku", "bo", " 的"]), "Kubo = kubo");
    // 正確寫法跟錯字只差大小寫：不算錯字
    expect(texts(out)).toEqual(["用 kubo 的"]);
    const out2 = fix(tr(["用", " coo", "bo", " 的"]), "Kubo = Coobo");
    expect(texts(out2)).toEqual(["用 Kubo 的"]);
    expect(out2.words[1].text.startsWith(" ")).toBe(true);
  });

  it("長的錯字先比；比到的字不給短的再用", () => {
    const t = tr(["王", "小", "方", "跟", "小", "方"]);
    expect(texts(fix(t, "芳姐 = 小方\n王大芳 = 王小方"))).toEqual(["王大芳跟芳姐"]);
  });

  it("那個位置已經是正確寫法就不動（正確寫法裡剛好包含錯字）", () => {
    const t = tr(["阿", "土", "伯", "跟", "土", "伯"]);
    const out = fix(t, "阿土伯 = 土伯");
    expect(texts(out)).toEqual(["阿土伯跟阿土伯"]);
    expect(findFixes(out, G("阿土伯 = 土伯"))).toEqual([]);
  });

  it("不跨句子", () => {
    expect(findFixes(tr(["林", "曉"], ["方", "來了"]), G("林小芳 = 林曉方"))).toEqual([]);
  });

  it("要看上下文的只列出來：附這一句的文字和位置，改不改由人決定", () => {
    const t = tr(["那個", "博", "學", "的人"], ["林", "曉", "方"]);
    const all = findFixes(t, G("柏學 = 博學?\n林小芳 = 林曉方"));
    expect(all.map((f) => [f.wrong, f.ask, f.sentence])).toEqual([["博學", true, 0], ["林曉方", false, 1]]);
    expect(all[0].text.slice(all[0].a, all[0].b)).toBe("博學");
    expect(tally(all)).toEqual([{ wrong: "博學", right: "柏學", ask: true, count: 1 }, { wrong: "林曉方", right: "林小芳", ask: false, count: 1 }]);
    // 只套不用問的
    expect(texts(fix(t, "柏學 = 博學?\n林小芳 = 林曉方"))).toEqual(["那個博學的人", "林小芳"]);
    // 人說要改的那一處照樣改得掉
    expect(texts(applyFixes(t, [all[0]]).transcript)[0]).toBe("那個柏學的人");
  });

  it("兩萬個字、一百多個詞也夠快", () => {
    const line = ["今天", "林", "曉", "方", "跟", "阿", "凸", "伯", "去", "大", "喬", "逛", "街"];
    const t = tr(...Array.from({ length: 1700 }, () => line));
    const g = G(["林小芳 = 林曉方", "阿土伯 = 阿凸伯", "大橋頭 = 大喬", ...Array.from({ length: 120 }, (_, i) => `詞${i} = 錯${i}甲、錯${i}乙`)].join("\n"));
    const t0 = performance.now();
    const fixes = findFixes(t, g);
    const out = applyFixes(t, fixes);
    expect(out.count).toBe(1700 * 3);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("匯入別人的表格：不自動改", () => {
  it("表格和 csv 的錯字都標成要看上下文；自己寫的格式照寫的算", () => {
    const md = "| 正確 | 常見錯字 |\n|---|---|\n| 米蕾 | 米雷、米蕾兒 |\n| 大橋頭 | 大橋投 |";
    expect(importGlossary(md, "a.md").entries.flatMap((e) => e.wrongs.map((w) => w.ask))).toEqual([true, true, true]);
    expect(importGlossary("米蕾,米雷兒", "a.csv").entries[0].wrongs).toEqual([{ text: "米雷兒", ask: true }]);
    expect(importGlossary("米蕾 = 米雷", "a.txt").entries[0].wrongs).toEqual([{ text: "米雷", ask: false }]);
  });

  it("表格裡錯字後面標（✓）的才自動改；其他括號是註記，不影響也不算進錯字", () => {
    const table = [
      "| 正確 | 常見錯字 | 備註 |",
      "|---|---|---|",
      "| **阿土伯** | 阿土柏（✓）、**阿吐伯**（✓ 最常見）、阿圖博（很少，像別人的名字）、土伯 | 第一集 |",
      "| **山海之間** | 山海之堅（直接改）、三海之間?（✓） | — |",
      "| **大橋頭** | （都對，直接用） | |",
    ].join("\n");
    const got = importGlossary(table, "names.md");
    expect(got.skipped).toBe(0);
    expect(got.entries).toEqual([
      { right: "阿土伯", wrongs: [{ text: "阿土柏", ask: false }, { text: "阿吐伯", ask: false }, { text: "阿圖博", ask: true }, { text: "土伯", ask: true }] },
      // 同時有 ? 和 ✓：取保守的
      { right: "山海之間", wrongs: [{ text: "山海之堅", ask: false }, { text: "三海之間", ask: true }] },
      { right: "大橋頭", wrongs: [] },
    ]);
  });

  it("已經在詞表裡的錯字照原本的標記，匯入的檔蓋不掉；新的錯字才照檔案的", () => {
    const again = mergeGlossary(G("米蕾 = 米雷\n大橋頭 = 大橋投?"), importGlossary("| 正確 | 錯字 |\n|---|---|\n| 米蕾 | 米雷、米蕾兒 |\n| 橋頭 | 大橋投 |", "a.md").entries);
    expect(again).toEqual([
      { right: "米蕾", wrongs: [{ text: "米雷", ask: false }, { text: "米蕾兒", ask: true }] },
      { right: "大橋頭", wrongs: [{ text: "大橋投", ask: true }] },
      { right: "橋頭", wrongs: [] },
    ]);
  });

  it("正確寫法裡的逗號拿掉（設定是用逗號分開存的）", () => {
    const g = importGlossary("| 正確 | 錯字 |\n|---|---|\n| 山海，之間 | 山海隻間 |", "a.md").entries;
    expect(g.map((e) => e.right)).toEqual(["山海之間"]);
    const st = toSettings(g);
    expect(fromSettings(st.hotwords, st.corrections)).toEqual(g);
  });
});

describe("共用詞表換了新的一版", () => {
  const e = (right: string, ...wrongs: string[]): Entry => ({ right, wrongs: wrongs.map((w) => ({ text: w.replace(/\?$/, ""), ask: w.endsWith("?") })) });
  const show = (list: Entry[]) => list.map((x) => `${x.right}=${x.wrongs.map((w) => w.text + (w.ask ? "?" : "")).join("、")}`);
  const old = [e("阿土伯", "阿土柏", "阿吐伯"), e("山海之間", "山海之堅"), e("大橋頭", "大橋投?")];

  it("新版拿掉的詞和錯字跟著拿掉，新加的加進來", () => {
    const next = [e("阿土伯", "阿土柏"), e("大橋頭", "大橋投?"), e("夜班", "夜斑")];
    expect(show(followGlossary(old, old, next))).toEqual(["阿土伯=阿土柏", "大橋頭=大橋投?", "夜班=夜斑"]);
  });

  it("新版改了標記就跟著改；錯字搬到別的詞就跟著搬", () => {
    const next = [e("阿土伯", "阿土柏?"), e("山海之間"), e("大橋頭", "大橋投?", "山海之堅")];
    expect(show(followGlossary(old, old, next))).toEqual(["阿土伯=阿土柏?", "山海之間=", "大橋頭=大橋投?、山海之堅"]);
  });

  it("自己加的詞、自己加的錯字、自己調過的標記都不動", () => {
    const mine = [e("阿土伯", "阿土柏?", "阿吐伯", "阿土薄"), e("山海之間", "山海之堅", "三海之間"), e("大橋頭", "大橋投?"), e("小巷口", "小向口")];
    const next = [e("阿土伯", "阿土柏"), e("大橋頭", "大橋投")];
    expect(show(followGlossary(mine, old, next))).toEqual(["阿土伯=阿土柏?、阿土薄", "山海之間=三海之間", "大橋頭=大橋投", "小巷口=小向口"]);
  });

  it("自己刪掉的詞和錯字不會又跑回來；上游之後有改到的才會再出現", () => {
    // 刪掉了「山海之間」整個詞，和「阿土伯」底下的「阿吐伯」
    const mine = [e("阿土伯", "阿土柏"), e("大橋頭", "大橋投?")];
    const same = [...old, e("夜班", "夜斑")];
    expect(show(followGlossary(mine, old, same))).toEqual(["阿土伯=阿土柏", "大橋頭=大橋投?", "夜班=夜斑"]);
    const changed = [e("阿土伯", "阿土柏", "阿吐伯?"), e("山海之間", "山海之堅"), e("大橋頭", "大橋投?")];
    expect(show(followGlossary(mine, old, changed))).toEqual(["阿土伯=阿土柏、阿吐伯?", "大橋頭=大橋投?"]);
  });

  it("沒有上一版（第一次帶入）就只加不減", () => {
    const mine = [e("小巷口", "小向口"), e("阿土伯", "阿土柏?")];
    expect(show(followGlossary(mine, [], old))).toEqual(["小巷口=小向口", "阿土伯=阿土柏?、阿吐伯", "山海之間=山海之堅", "大橋頭=大橋投?"]);
  });
});
