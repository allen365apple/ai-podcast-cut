// 最後更新：2026-12-31 03:33（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補上第一輪測試修正的測試
import { describe, expect, it } from "vitest";
import { countFromOne, fitNotes, handovers, parseRound, pieces, recordOf, roundPrompt, stoppedLine, systemPrompt, turnPrompt, type Around, type Msg } from "./record";

const TOOLS = [{ name: "get_state" }, { name: "cut_sentences" }];

const user = (text: string): Msg => ({ id: `u${text}`, role: "user", parts: [{ kind: "text", text }], ts: 0 });
const ai = (text: string, by = "Claude", extra: Msg["parts"] = []): Msg => ({ id: `a${text}`, role: "assistant", parts: [...extra, { kind: "text", text }], by, ts: 0 });

describe("交接對話紀錄", () => {
  const talk = [user("來賓叫小安"), ai("記下了", "Claude", [{ kind: "step", label: "讀逐字稿第 0–50 句", ok: true }, { kind: "step", label: "剪掉第 3–5 句（少了 0:12）", ok: true, edit: true }]), user("再剪短一點")];

  it("講過的話、做過的修改都在；只是查資料的不帶", () => {
    const r = recordOf(talk);
    expect(r).toContain("使用者：來賓叫小安");
    expect(r).toContain("AI（Claude）：記下了");
    expect(r).toContain("〔已經做了〕剪掉第 3–5 句（少了 0:12）");
    expect(r).not.toContain("讀逐字稿");
  });

  it("勾選清單：列了什麼、勾了哪些都交接", () => {
    const m = { id: "a", role: "assistant" as const, ts: 0, parts: [{ kind: "pick" as const, picked: [1], items: [{ from: 1, to: 2, title: "開場", at: 0 }, { from: 5, to: 6, title: "離題", at: 0 }] }] };
    expect(recordOf([m])).toContain("〔列了可以剪的清單讓使用者勾：第 2–3 句「開場」、第 6–7 句「離題」。勾了：第 6–7 句「離題」；沒勾：第 2–3 句「開場」〕");
  });

  it("復原過的修改講明已經復原", () => {
    const undone = [ai("好", "Claude", [{ kind: "step", label: "剪掉第 1 句", ok: true, edit: true, undone: true }])];
    expect(recordOf(undone)).toContain("〔已經做了，後來又復原〕剪掉第 1 句");
  });

  it("太長只帶最近的，並講明前面省略了", () => {
    const long = Array.from({ length: 40 }, (_, i) => user(`第${i}句${"字".repeat(100)}`));
    const r = recordOf(long, 0, 1000);
    expect(r.startsWith("（更早的對話太長，省略了）")).toBe(true);
    expect(r).toContain("第39句");
    expect(r).not.toContain("第0句");
    expect(r.length).toBeLessThan(1200);
  });

  it("全新接手的 AI 拿到整份紀錄", () => {
    const p = turnPrompt(talk.slice(0, 2), 0, "〔畫面〕播放頭在成品 1:00（第 9 句）；沒有選取。", "再剪短一點");
    expect(p).toContain("你現在接手");
    expect(p).toContain("來賓叫小安");
    expect(p).toContain("剪掉第 3–5 句");
    expect(p.endsWith("再剪短一點")).toBe(true);
    expect(p.indexOf("〔畫面〕")).toBeGreaterThan(p.indexOf("以上是先前的紀錄"));
  });

  it("它自己都看過的時候不重複交接", () => {
    const p = turnPrompt(talk.slice(0, 2), 2, "", "再剪短一點");
    expect(p).toBe("再剪短一點");
  });

  it("換去別的 AI 又換回來：只補它不在的那一段", () => {
    const more = [...talk.slice(0, 2), user("跟 Gemini 說的"), ai("Gemini 回的", "Gemini")];
    const p = turnPrompt(more, 2, "", "回來了");
    expect(p).toContain("這些你可能沒看到");
    expect(p).toContain("AI（Gemini）：Gemini 回的");
    expect(p).not.toContain("來賓叫小安");
  });

  it("按停、出錯的那一則也交代清楚", () => {
    const r = recordOf([{ ...ai(""), parts: [], stopped: true }, { ...ai(""), parts: [], error: "逾時" }]);
    expect(r).toContain("回到一半被使用者按停");
    expect(r).toContain("這一次出錯");
  });

  it("上一句被按停：講清楚到此為止、已經做了什麼；再下一句就不講了", () => {
    const stop = { ...ai(""), stopped: true, parts: [{ kind: "step" as const, label: "剪掉第 3 句", ok: true, edit: true }, { kind: "step" as const, label: "剪掉第 9 句", ok: true, edit: true, undone: true }] };
    const line = stoppedLine([user("把贅字全部剪掉"), stop]);
    expect(line).toContain("把贅字全部剪掉");
    expect(line).toContain("不要接著做");
    expect(line).toContain("已經做了：剪掉第 3 句（");
    expect(stoppedLine([user("剪掉"), { ...stop, parts: [] }])).toContain("什麼都還沒改");
    expect(stoppedLine([user("剪掉"), stop, user("嗨"), ai("嗨")])).toBe("");
    expect(stoppedLine([])).toBe("");
  });
});

describe("換 AI 的提示", () => {
  it("換一家或換模型才算，提示放在那一輪使用者那一則前面", () => {
    const talk = [user("一"), ai("1", "Claude Haiku"), user("二"), ai("2", "Claude Haiku"), user("三"), { ...ai("3", "ChatGPT・GPT"), ai: "codex" }, user("四"), ai("4", "Claude Opus")];
    expect(handovers(talk)).toEqual([
      { at: "u三", from: { by: "Claude Haiku", ai: undefined }, to: { by: "ChatGPT・GPT", ai: "codex" } },
      { at: "u四", from: { by: "ChatGPT・GPT", ai: "codex" }, to: { by: "Claude Opus", ai: undefined } },
    ]);
  });
  it("模型清單載入前後名字長短不同（同一家），不算換", () => {
    const a = { ...ai("1", "ChatGPT"), ai: "codex" };
    const b = { ...ai("2", "ChatGPT・GPT"), ai: "codex" };
    expect(handovers([user("一"), a, user("二"), b])).toEqual([]);
    expect(handovers([user("一"), b, user("二"), a])).toEqual([]);
    // 不同家就算名字是開頭也算換
    expect(handovers([user("一"), { ...ai("1", "Claude"), ai: "claude" }, user("二"), { ...ai("2", "Claude Haiku"), ai: "anthropic-api" }])).toHaveLength(1);
  });
  it("沒換就沒有；只有一則回覆也沒有", () => {
    expect(handovers([user("一"), ai("1"), user("二"), ai("2")])).toEqual([]);
    expect(handovers([user("一"), ai("1")])).toEqual([]);
    expect(handovers([])).toEqual([]);
  });
});

describe("可以用這台電腦上的工具時", () => {
  it("沒開：講明只有剪輯工具、不要執行指令；開了：改成可以，收不回來的事先講", () => {
    expect(systemPrompt("", { tools: TOOLS })).toContain("不要執行指令");
    const open = systemPrompt("", { tools: TOOLS, open: true });
    expect(open).not.toContain("不要執行指令");
    expect(open).not.toContain("都不存在");
    expect(open).toContain("cut_sentences");
    expect(open).toContain("等他說好再做");
  });
  it("在外面做過的事也交接給下一個 AI，沒做成的講明", () => {
    const m = ai("好了", "Claude", [
      { kind: "step", label: "Bash：ls", ok: true, outside: true },
      { kind: "step", label: "Read：/a", ok: false, outside: true },
    ]);
    const r = recordOf([user("看一下"), m]);
    expect(r).toContain("〔用了這台電腦上的工具〕Bash：ls");
    expect(r).toContain("〔用了這台電腦上的工具，沒做成〕Read：/a");
  });
});

describe("一輪一輪問的 AI", () => {
  it("參數是字串也收；壞掉的不丟、交給工具回錯", () => {
    const r = parseRound({ reply: " 我先看一下 ", calls: [{ tool: "read_transcript", args: '{"from":0,"to":9}' }, { tool: "get_state", args: "" }, { tool: "cut_sentences", args: "{壞" }, { args: "{}" }] })!;
    expect(r.reply).toBe("我先看一下");
    expect(r.calls).toEqual([
      { tool: "read_transcript", args: { from: 0, to: 9 } },
      { tool: "get_state", args: {} },
      { tool: "cut_sentences", args: { __bad: "{壞" } },
    ]);
  });

  it("什麼都沒有算沒回答", () => {
    expect(parseRound({ reply: "", calls: [] })).toBeNull();
    expect(parseRound("文字")).toBeNull();
    expect(parseRound({ reply: "好", calls: [] })).toEqual({ reply: "好", calls: [] });
  });

  it("之前查到的資料從最新的留", () => {
    const n = [1, 2, 3].map((i) => ({ call: { tool: "read_transcript", args: {} }, result: `${i}`.repeat(40) }));
    expect(fitNotes(n, 90).map((x) => x.result[0])).toEqual(["2", "3"]);
    expect(fitNotes(n, 10)).toHaveLength(1);
  });

  it("提示裡有工具、紀錄、這一次已經做的", () => {
    const p = roundPrompt({ tools: [{ name: "get_state", description: "看狀態", inputSchema: {} }], record: "使用者：哈囉", screen: "〔畫面〕x", notes: [], done: [{ call: { tool: "get_state", args: {} }, result: "成品 10:00" }], left: 3 });
    expect(p).toContain("- get_state：看狀態");
    expect(p).toContain("使用者：哈囉");
    expect(p).toContain("▶ get_state {}\n成品 10:00");
    expect(p).toContain("最多還能再用 3 輪");
  });

  it("角色說明帶著語言那一行", () => {
    expect(systemPrompt("請用繁體中文回答。", { tools: TOOLS }).endsWith("請用繁體中文回答。")).toBe(true);
    expect(systemPrompt("", { tools: TOOLS })).toContain("cut_sentences");
    // 聽不到的要直說、講換哪一個；聽得到的才叫它去聽
    expect(systemPrompt("", { tools: TOOLS })).toMatch(/你聽不到聲音.*Astra.*Neon/);
    expect(systemPrompt("", { tools: TOOLS, ears: true })).toMatch(/用 listen 聽/);
    expect(systemPrompt("", { tools: TOOLS, ears: true })).not.toContain("你聽不到聲音");
  });
});

describe("回覆裡可以點的位置", () => {
  it("時間和第幾句", () => {
    expect(pieces("在 12:34 和 1:02:03，第 88 句、第120句。")).toEqual([
      { kind: "text", text: "在 " },
      { kind: "time", text: "12:34", ms: 754_000 },
      { kind: "text", text: " 和 " },
      { kind: "time", text: "1:02:03", ms: 3_723_000 },
      { kind: "text", text: "，" },
      { kind: "sentence", text: "第 88 句", index: 87 },
      { kind: "text", text: "、" },
      { kind: "sentence", text: "第120句", index: 119 },
      { kind: "text", text: "。" },
    ]);
  });

  const links = (text: string, around?: Around) => pieces(text, around).flatMap((p) => (p.kind === "time" ? [p.text] : []));

  it("不是時間的不亂抓", () => {
    expect(pieces("比數 3:99、版本 1.2:30、12:345").every((p) => p.kind === "text")).toBe(true);
    const said = "剪掉第 1 句，少了 0:06，長度變成 1:30:06。在 2:00 接回去";
    expect(links(said)).toEqual(["2:00"]);
    expect(pieces(said).map((p) => p.text).join("")).toBe(said);
    expect(links("剪掉 12:34 到 12:40，現在 5:00 那句接得上")).toHaveLength(3);
    expect(links("少了一段，在 0:06 那裡")).toEqual(["0:06"]);
    expect(pieces("第 0 句").every((p) => p.kind === "text")).toBe(true);
  });

  it("講多長的不做成連結；分不出來也不做", () => {
    for (const x of ["共少 0:11", "成品現在 2:36", "現在長 2:36", "成品現在是 2:36", "第 29–34 句，0:13", "「營地」（0:13）", "剪到 2:36", "從 2:47 變成 2:36 了，省 0:11", "大約 0:15 長", "**0:13**"]) expect([x, links(x).filter((t) => t !== "2:47")]).toEqual([x, []]);
  });

  it("真的位置做成連結：從、在、範圍、一行的開頭、後面接「那句」", () => {
    for (const x of ["可以從 0:05 開始聽", "在 0:05", "有，0:05 那句重講了", "跳到 0:05", "0:05 搬桌子", "0:05：搬桌子", "約 0:05 的地方"]) expect([x, links(x)]).toEqual([x, ["0:05"]]);
    expect(links("放在最前面（0:00–0:19），共 0:19")).toEqual(["0:00", "0:19"]);
    expect(links("在 0:05、0:09 和 1:20")).toHaveLength(3);
    expect(links("從 2:47–2:36")).toEqual([]);
  });

  it("粗體把一句話切開：看前後的字；表格看那一欄", () => {
    expect(links("0:05", { before: "可以從 **", after: "** 開始聽" })).toEqual(["0:05"]);
    expect(links("0:05", { before: "少了 **", after: "**" })).toEqual([]);
    expect(links("0:05", { column: true })).toEqual(["0:05"]);
    expect(links("0:05")).toEqual([]);
  });
});

describe("以前從 0 數的對話", () => {
  it("第幾句都加 1，其他數字不動", () => {
    const old: Msg[] = [user("> 〔0:03–0:05，第 3–5 句〕\n> 一句\n\n剪掉第 8 到 9 句"), ai("第 0 句、第 1–2、7 句，少了 0:11，共 3 段", "Claude", [{ kind: "step", label: "剪掉第 12–13 句（少了 0:11）", ok: true, edit: true }])];
    const now = countFromOne(old);
    expect(now[0].parts[0]).toMatchObject({ text: "> 〔0:03–0:05，第 4–6 句〕\n> 一句\n\n剪掉第 9 到 10 句" });
    expect(now[1].parts).toMatchObject([{ label: "剪掉第 13–14 句（少了 0:11）" }, { text: "第 1 句、第 2–3、8 句，少了 0:11，共 3 段" }]);
  });
});
