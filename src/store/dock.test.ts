// 最後更新：2027-01-02 05:25（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：放在標題那一列就是疊成分頁的測試
import { beforeEach, describe, expect, it } from "vitest";
import { arrange, BAND, docked, EDGE, fillOf, floated, homed, popped, raised, readLayout, settled, SPLIT, START, targetAt, widened, TIMELINE_CHROME, TIMELINE_MIN, useDock, type Layout, type PanelId } from "./dock";

const ALL = new Set<PanelId>(["media", "transcript", "chapters", "tools", "timeline"]);
const NO_TOOLS = new Set<PanelId>(["media", "transcript", "chapters", "timeline"]);
const [W, H] = [1512, 786];
const box = (l: Layout, shown = ALL) => {
  const a = arrange(l, W, H, shown);
  return Object.fromEntries(Object.entries(a.rects).map(([k, r]) => [k, [r.left, r.top, r.width, r.height]]));
};

describe("AI 助手先浮著", () => {
  const SEE = new Set<PanelId>([...NO_TOOLS, "ai"]);
  it("沒存過、或一直放在預設的最右邊：改成浮著", () => {
    for (const raw of [null, "{", JSON.stringify({ ...START, box: { ai: { x: 340, y: 60, w: 400, h: 620 } } })]) {
      const l = popped(readLayout(raw), raw);
      expect(l.floating).toEqual(["ai"]);
      expect(l.box.ai.x).toBe(-1);
    }
  });
  it("自己搬過、疊成分頁、改版後固定過的都不動", () => {
    const left = docked(START, "ai", "left", 0, SEE);
    const tab = docked(START, "ai", "right", 0, new Set<PanelId>([...ALL, "ai"]), "tools");
    for (const l of [left, tab]) expect(popped(l, JSON.stringify(l))).toBe(l);
    expect(popped(START, JSON.stringify({ ...START, aiPop: true }))).toBe(START);
  });
  it("第一次擺在逐字稿上面，不碰到章節和時間軸；擺過就不動", () => {
    for (const [w, h] of [[1512, 786], [1440, 856], [1100, 780], [1920, 1000]]) {
      const l = settled(popped(START, null), w, h, SEE);
      const { ai, chapters, timeline } = arrange(l, w, h, SEE).rects;
      expect(ai!.left + ai!.width).toBeLessThanOrEqual(chapters!.left);
      expect(ai!.top + ai!.height).toBeLessThanOrEqual(timeline!.top);
      expect(ai!.height).toBeGreaterThan(300);
      expect(settled(l, 900, 600, SEE)).toBe(l);
    }
  });
  it("太矮的筆電畫面：寧可蓋到一點時間軸，也要留得下對話", () => {
    expect(arrange(settled(popped(START, null), 1100, 640, SEE), 1100, 640, SEE).rects.ai!.height).toBe(300);
  });
  it("很窄、很矮的畫面也整個看得到", () => {
    const { ai } = arrange(settled(popped(START, null), 390, 560, SEE), 390, 560, SEE).rects;
    expect(ai!.left).toBeGreaterThanOrEqual(0);
    expect(ai!.left + ai!.width).toBeLessThanOrEqual(390);
    expect(ai!.top + ai!.height).toBeLessThanOrEqual(560);
  });
  it("固定在右邊，再變回浮動：回到原本浮著的地方", () => {
    const l = settled(popped(START, null), W, H, SEE);
    // 還沒拖過的時候，章節晚一點才出現也會讓開
    const late = arrange(popped(START, null), W, H, new Set<PanelId>(["media", "transcript", "timeline", "ai"])).rects.ai!;
    expect(late.left).toBeGreaterThan(l.box.ai.x);
    useDock.setState({ layout: l });
    useDock.getState().pin("ai", SEE);
    expect(useDock.getState().layout.areas.right).toEqual(["tools", "effects", "ai"]);
    useDock.getState().pin("ai", SEE);
    expect(useDock.getState().layout.box.ai).toEqual(l.box.ai);
    expect(useDock.getState().layout.floating).toEqual(["ai"]);
  });
});

describe("readLayout", () => {
  it("沒存過：跟改版前一樣", () => {
    const l = readLayout(null);
    expect(l.areas).toEqual({ left: [], top: ["media", "transcript", "chapters"], bottom: ["timeline"], right: ["tools", "effects", "ai"] });
    expect(l.groups).toEqual([["tools", "effects"]]);
    expect(l.floating).toEqual([]);
    expect(l.bottomH).toBe(310 + TIMELINE_CHROME);
  });

  it("舊版分開存的寬度、高度、聲音面板的位置都帶過來", () => {
    const l = readLayout(null, { sound: '{"open":true,"dock":"left","x":10,"y":20}', sidebarW: "300", chaptersW: "400", soundW: "350", timelineH: "280" });
    // 效果跟著聲音走，寬度也一樣
    expect(l.areas.left).toEqual(["tools", "effects"]);
    expect(l.areas.right).toEqual(["ai"]);
    expect(l.w).toMatchObject({ media: 300, chapters: 400, tools: 350, effects: 350 });
    expect(l.bottomH).toBe(280 + TIMELINE_CHROME);
    const f = readLayout(null, { sound: '{"dock":"float","x":300,"y":144}' });
    expect(f.floating).toEqual(["tools"]);
    expect(f.box.tools).toMatchObject({ x: 300, y: 100 });
    expect(f.home.tools).toEqual({ area: "right", index: 0 });
  });

  it("新的那一份存在就不看舊的", () => {
    const saved = { ...START, areas: { left: ["chapters"], top: ["transcript"], bottom: ["timeline", "media"], right: [] }, floating: ["tools"] };
    const l = readLayout(JSON.stringify(saved), { sound: '{"dock":"left"}', sidebarW: "500" });
    // 存的時候還沒有效果、AI 對話這兩塊：補在最右邊。聲音浮著，所以效果自己一塊
    expect(l.areas).toEqual({ ...saved.areas, right: ["effects", "ai"] });
    expect(l.groups).toEqual([]);
    expect(l.floating).toEqual(["tools"]);
    expect(l.w.media).toBe(240);
  });

  it("壞掉、缺的、重複的、放錯區的都補回預設的位置", () => {
    expect(readLayout("{")).toEqual(readLayout(null));
    expect(readLayout("null")).toEqual(readLayout(null));
    const l = readLayout('{"areas":{"left":["timeline","media","media","x"],"top":"no"},"floating":["media"],"w":{"media":"a","tools":9999},"bottomH":-5}');
    // 時間軸不能放左邊：回下排；媒體只算一次；逐字稿、章節補回上排
    expect(l.areas).toEqual({ left: ["media"], top: ["transcript", "chapters"], bottom: ["timeline"], right: ["tools", "effects", "ai"] });
    expect(l.floating).toEqual([]);
    expect(l.w.media).toBe(240);
    expect(l.w.tools).toBe(460);
    expect(l.bottomH).toBe(120);
    for (const id of ALL) expect([...Object.values(l.areas).flat(), ...l.floating].filter((x) => x === id)).toHaveLength(1);
  });
});

describe("arrange", () => {
  it("預設版面的位置跟改版前量到的一樣（1512 寬、聲音關著）", () => {
    expect(box(START, NO_TOOLS)).toEqual({
      media: [0, 0, 240, 361],
      transcript: [244, 0, 924, 361],
      chapters: [1172, 0, 340, 361],
      timeline: [0, 365, 1512, 421],
    });
  });

  it("聲音開在最右邊：佔滿高度，中間讓出位置", () => {
    const b = box(START);
    expect(b.tools).toEqual([1192, 0, 320, 786]);
    expect(b.transcript).toEqual([244, 0, 600, 361]);
    expect(b.timeline).toEqual([0, 365, 1188, 421]);
    expect(arrange(START, W, H, ALL).rightW).toBe(324);
  });

  it("一排裡誰自動撐滿：時間軸、不然逐字稿、不然最後一塊", () => {
    expect(fillOf(["media", "transcript", "chapters"])).toBe("transcript");
    expect(fillOf(["chapters", "timeline"])).toBe("timeline");
    expect(fillOf(["transcript", "timeline"])).toBe("timeline");
    expect(fillOf(["media", "chapters"])).toBe("chapters");
  });

  it("把手靠撐滿的那一側：左邊的往右拉變寬，右邊的往左拉變寬；上下排中間一條", () => {
    const a = arrange(START, W, H, NO_TOOLS);
    expect(a.bars.map((b) => [b.key, b.panel, b.sign, b.axis])).toEqual([
      ["top:0", "media", 1, "x"],
      ["top:1", "chapters", -1, "x"],
      ["bands", null, -1, "y"],
    ]);
    expect(a.bars[2].rect).toEqual({ left: 0, top: 361, width: 1512, height: SPLIT });
  });

  it("只有一排有東西：那一排佔滿整個高度", () => {
    const l = docked(START, "timeline", "top", 3, ALL);
    const b = box(l, NO_TOOLS);
    expect(b.transcript[3]).toBe(786);
    expect(b.timeline[3]).toBe(786);
    const noTop: Layout = { ...START, areas: { left: ["media"], top: [], bottom: ["timeline", "transcript"], right: ["chapters"] } };
    expect(box(noTop, NO_TOOLS).timeline[3]).toBe(786);
  });

  it("視窗太窄：固定寬的等比縮，撐滿的那一塊至少留 200", () => {
    const a = arrange(START, 700, 500, NO_TOOLS);
    expect(a.rects.transcript!.width).toBeGreaterThanOrEqual(200);
    const used = a.rects.media!.width + a.rects.transcript!.width + a.rects.chapters!.width + 2 * SPLIT;
    expect(used).toBeLessThanOrEqual(700);
  });

  it("AI 對話拉到最寬：逐字稿還有 370 寬，旁邊的先讓；預設的樣子不變", () => {
    const shown = new Set<PanelId>(["media", "transcript", "chapters", "timeline", "ai"]);
    const wide = { ...START, w: { ...START.w, ai: 760 } };
    const a = arrange(wide, 1440, 850, shown).rects;
    expect(a.transcript!.width).toBeGreaterThanOrEqual(370);
    expect([a.media!.width, a.chapters!.width]).toEqual([180, 240]);
    expect(a.ai!.width).toBeGreaterThan(600);
    // 視窗小到大家都放不下：AI 對話不會被壓到比自己的下限窄
    expect(arrange(wide, 1000, 700, shown).rects.ai!.width).toBeGreaterThanOrEqual(300);
    expect(arrange(START, 1512, 786, shown).rects.ai!.width).toBe(380);
  });

  it("左右兩區加起來最多佔六成寬，下限加起來更多才放寬到三分之二；視窗變矮時上排至少留四分之一", () => {
    const sides = docked(docked(START, "chapters", "left", 0, ALL), "transcript", "right", 0, ALL);
    const a = arrange({ ...sides, w: { ...sides.w, chapters: 600, transcript: 900 } }, 1000, 600, ALL);
    expect(a.rects.chapters!.width + a.rects.transcript!.width + a.rects.tools!.width).toBeLessThanOrEqual(660);
    expect(a.centre.width).toBeGreaterThanOrEqual(320);
    const two = arrange({ ...sides, w: { ...sides.w, chapters: 600, transcript: 900 } }, 1600, 600, ALL);
    expect(two.rects.chapters!.width + two.rects.transcript!.width + two.rects.tools!.width).toBeLessThanOrEqual(960);
    const short = arrange({ ...START, bottomH: 900 }, W, 600, NO_TOOLS);
    expect(short.rects.media!.height).toBe(150);
    expect(short.rects.timeline!.height).toBe(600 - 150 - SPLIT);
    // 有時間軸的那一排有下限
    expect(arrange({ ...START, bottomH: 50 }, W, H, NO_TOOLS).rects.timeline!.height).toBe(TIMELINE_MIN);
    expect(arrange({ ...START, bottomH: 50, areas: { ...START.areas, bottom: ["chapters"], top: ["media", "transcript", "timeline"] } }, W, H, NO_TOOLS).rects.timeline!.height).toBeGreaterThanOrEqual(TIMELINE_MIN);
  });

  it("浮著的不會比畫面大；可以有一部分掉到下面，但標題留在畫面裡", () => {
    const l: Layout = { ...floated(START, "chapters"), box: { ...START.box, chapters: { x: 5000, y: 5000, w: 340, h: 2000 } } };
    const r = arrange(l, W, H, ALL).rects.chapters!;
    expect(r.left + r.width).toBeLessThanOrEqual(W);
    expect(r.top).toBeLessThanOrEqual(H - 44);
    expect(r.height).toBe(H);
    expect(arrange(l, W, H, ALL).place.chapters).toBe("float");
  });
});

describe("targetAt", () => {
  const a = arrange(START, W, H, ALL);
  const at = (id: PanelId, x: number, y: number, l = START, arr = a) => {
    const t = targetAt(x, y, arr, l, ALL, id, W, H);
    return t && [t.area, t.index];
  };

  it("靠到視窗左右邊：最左、最右那一區", () => {
    expect(at("chapters", EDGE - 1, 300)).toEqual(["left", 0]);
    expect(at("chapters", W - EDGE + 1, 700)).toEqual(["right", 1]);
    expect(at("tools", W - 2, 300)).toEqual(["right", 0]);
  });

  it("時間軸不能放左右兩條直的", () => {
    expect(at("timeline", 3, 300)).toBeNull();
    expect(at("timeline", W - 3, 300)).toBeNull();
    expect(at("timeline", 1300, 300)).toBeNull();
  });

  it("拖到別的面板左右邊：插在它前面或後面；拖到中間就繼續浮著", () => {
    // 聲音拖到章節左邊 = 夾在逐字稿和章節中間
    expect(at("tools", 860, 200)).toEqual(["top", 2]);
    expect(at("tools", 1180, 200)).toEqual(["top", 3]);
    expect(at("tools", 250, 200)).toEqual(["top", 1]);
    expect(at("tools", 500, 200)).toBeNull();
    // 章節拖到時間軸右邊 = 下排，排在時間軸後面
    expect(at("chapters", 1150, 600)).toEqual(["bottom", 1]);
    expect(at("media", 30, 600)).toEqual(["bottom", 0]);
  });

  it("算第幾個的時候不算自己：往右拖一格只是換到隔壁後面", () => {
    expect(at("media", 830, 200)).toEqual(["top", 1]);
    expect(at("media", 600, 200)).toBeNull();
    expect(at("transcript", 30, 200)).toEqual(["top", 0]);
    expect(at("transcript", 1180, 200)).toEqual(["top", 2]);
  });

  it("下排（或上排）空著：拖到中間那塊的最下面（最上面）就停成那一排", () => {
    const l = floated(START, "timeline");
    const arr = arrange(l, W, H, ALL);
    expect(at("timeline", 600, H - BAND + 5, l, arr)).toEqual(["bottom", 0]);
    expect(at("chapters", 600, H - 10, l, arr)).toEqual(["bottom", 0]);
    expect(at("timeline", 600, 400, l, arr)).toBeNull();
    const noTop: Layout = { ...START, areas: { left: [], top: [], bottom: ["timeline"], right: ["tools", "media", "transcript", "chapters"] } };
    expect(at("media", 100, 10, noTop, arrange(noTop, W, H, ALL))).toEqual(["top", 0]);
  });
});

describe("AI 對話那一塊", () => {
  const WITH_AI = new Set<PanelId>([...ALL, "ai"]);

  it("預設在最右邊的最外側，聲音在它左邊", () => {
    const b = box(START, WITH_AI);
    expect(b.ai).toEqual([W - 380, 0, 380, H]);
    expect(b.tools).toEqual([W - 380 - SPLIT - 320, 0, 320, H]);
    expect(b.timeline[2]).toBe(W - 380 - SPLIT - 320 - SPLIT);
  });

  it("聲音關著的時候自己佔最右邊；關掉就不佔位置", () => {
    expect(box(START, new Set<PanelId>([...NO_TOOLS, "ai"])).ai).toEqual([W - 380, 0, 380, H]);
    expect(box(START, NO_TOOLS).ai).toBeUndefined();
  });

  it("跟別塊一樣可以停到左邊、上下排，或浮著", () => {
    expect(docked(START, "ai", "left", 0, WITH_AI).areas.left).toEqual(["ai"]);
    expect(docked(START, "ai", "top", 3, WITH_AI).areas.top).toEqual(["media", "transcript", "chapters", "ai"]);
    const f = floated(START, "ai");
    expect(f.floating).toEqual(["ai"]);
    expect(homed(f, "ai").areas.right).toEqual(["tools", "effects", "ai"]);
  });
});

describe("疊在同一欄，用分頁切換", () => {
  const FX = new Set<PanelId>([...ALL, "effects"]);

  it("預設聲音和效果疊在一起：同一個位置，翻到前面的那塊看得到，另一塊被蓋住", () => {
    const a = arrange(START, W, H, FX);
    expect(a.rects.effects).toEqual(a.rects.tools);
    expect(a.tabs.tools).toEqual(["tools", "effects"]);
    expect(a.tabs.effects).toEqual(["tools", "effects"]);
    expect(a.back).toEqual(["effects"]);
    expect(arrange(raised(START, "effects"), W, H, FX).back).toEqual(["tools"]);
    // 只開一塊就沒有分頁，位置跟沒分開之前一樣
    expect(arrange(START, W, H, ALL).tabs).toEqual({});
    expect(arrange(START, W, H, ALL).rects.tools).toEqual(a.rects.tools);
    expect(arrange(START, W, H, new Set<PanelId>([...NO_TOOLS, "effects"])).rects.effects).toEqual(a.rects.tools);
  });

  it("拖到另一塊的中間就疊進去：排在那一組最後、一樣寬、翻到最前面", () => {
    const a = arrange(START, W, H, FX);
    const r = a.rects.tools!;
    const t = targetAt(r.left + r.width / 2, 300, a, START, FX, "chapters", W, H)!;
    expect(t).toMatchObject({ area: "right", tab: "tools", rect: r });
    const l = docked(START, "chapters", t.area, t.index, FX, t.tab);
    expect(l.areas.top).toEqual(["media", "transcript"]);
    expect(l.areas.right).toEqual(["tools", "effects", "chapters", "ai"]);
    expect(l.groups).toEqual([["tools", "effects", "chapters"]]);
    expect(l.w.chapters).toBe(320);
    const b = arrange(l, W, H, FX);
    expect(b.tabs.chapters).toEqual(["tools", "effects", "chapters"]);
    expect(b.back).toEqual(["tools", "effects"]);
    expect(b.rects.chapters).toEqual(b.rects.tools);
    // 媒體、逐字稿不能疊：拖到中間還是浮著
    expect(targetAt(r.left + r.width / 2, 300, a, START, FX, "media", W, H)).toBeNull();
    const c = a.rects.transcript!;
    expect(targetAt(c.left + c.width / 2, 200, a, START, FX, "tools", W, H)).toBeNull();
  });

  it("放在別塊的標題那一列：偏左、偏右都是疊成分頁，不會變成並排", () => {
    const a = arrange(START, W, H, FX);
    const r = a.rects.tools!;
    for (const x of [r.left + 30, r.left + r.width / 2, r.left + r.width - 60]) expect(targetAt(x, r.top + 18, a, START, FX, "chapters", W, H)).toMatchObject({ area: "right", tab: "tools", rect: r });
    // 不能疊的照舊是插在旁邊
    expect(targetAt(r.left + 30, r.top + 18, a, START, FX, "media", W, H)?.tab).toBeUndefined();
  });

  it("拖到一組的邊邊是插在旁邊，不會把那一組拆開", () => {
    const a = arrange(START, W, H, FX);
    const r = a.rects.tools!;
    const before = targetAt(r.left + 5, 300, a, START, FX, "chapters", W, H)!;
    expect(before).toMatchObject({ area: "right", index: 0 });
    expect(before.tab).toBeUndefined();
    expect(docked(START, "chapters", "right", before.index, FX).areas.right).toEqual(["chapters", "tools", "effects", "ai"]);
    const after = targetAt(r.left + r.width - 5, 300, a, START, FX, "chapters", W, H)!;
    expect(after).toMatchObject({ area: "right", index: 2 });
    const l = docked(START, "chapters", "right", after.index, FX);
    expect(l.areas.right).toEqual(["tools", "effects", "chapters", "ai"]);
    expect(l.groups).toEqual([["tools", "effects"]]);
    // 只開著效果的時候插在它前面：排在整組（含關著的聲音）前面
    const onlyFx = new Set<PanelId>([...NO_TOOLS, "effects"]);
    expect(docked(START, "chapters", "right", 0, onlyFx).areas.right).toEqual(["chapters", "tools", "effects", "ai"]);
  });

  it("抓著分頁拖出去就拆開；在自己那一欄中間放開不動", () => {
    expect(floated(START, "effects").groups).toEqual([]);
    const top = raised(START, "effects");
    const a = arrange(top, W, H, FX);
    const r = a.rects.effects!;
    expect(targetAt(r.left + r.width / 2, 300, a, top, FX, "effects", W, H)).toBeNull();
    const t = targetAt(r.left + 5, 300, a, top, FX, "effects", W, H)!;
    expect(t).toMatchObject({ area: "right", index: 0 });
    const l = docked(top, "effects", t.area, t.index, FX, t.tab);
    expect(l.areas.right).toEqual(["effects", "tools", "ai"]);
    expect(l.groups).toEqual([]);
    expect(arrange(l, W, H, FX).tabs).toEqual({});
    expect(arrange(l, W, H, FX).rects.effects).not.toEqual(arrange(l, W, H, FX).rects.tools);
  });

  it("浮起來再停回去：還是原本那一欄的分頁，不會多一欄", () => {
    const f = floated(START, "effects");
    expect(f.groups).toEqual([]);
    expect(f.home.effects).toEqual({ area: "right", index: 1, tab: "tools" });
    const back = homed(f, "effects");
    expect(back.areas.right).toEqual(["tools", "effects", "ai"]);
    expect(back.groups).toEqual([["tools", "effects"]]);
    // 第一頁浮起來再回去，還是第一頁
    expect(homed(floated(START, "tools"), "tools").areas.right).toEqual(["tools", "effects", "ai"]);
    // 原本那一塊也被拖走了：照原本的位置自己停回去
    const gone = homed(floated(f, "tools"), "effects");
    expect(gone.groups).toEqual([]);
    expect(gone.areas.right).toEqual(["ai", "effects"]);
    // 沒疊過的照舊
    expect(floated(START, "ai").home.ai).toEqual({ area: "right", index: 2 });
  });

  it("疊在一起共用一個寬度，夾在每一塊都能接受的範圍裡", () => {
    const wide = { ...START, w: { ...START.w, ai: 700 } };
    const l = docked(wide, "tools", "right", 0, FX, "ai");
    expect(l.groups).toEqual([["ai", "tools"]]);
    // AI 對話本來 700，聲音最寬只能 460
    expect(l.w).toMatchObject({ ai: 460, tools: 460 });
    expect(widened(l, "ai", 9999).w).toMatchObject({ ai: 460, tools: 460 });
    expect(widened(l, "tools", 10).w).toMatchObject({ ai: 300, tools: 300 });
  });

  it("拉寬度：疊在一起的一起變；各自一塊的只變自己", () => {
    expect(widened(START, "effects", 400).w).toMatchObject({ tools: 400, effects: 400, ai: 380 });
    expect(widened(START, "ai", 500).w).toMatchObject({ tools: 320, effects: 320, ai: 500 });
  });

  it("舊存檔沒有效果：跟在聲音後面、疊在一起，畫面不變；存過「拆開」的照存的", () => {
    const old = { areas: { left: ["tools"], top: ["media", "transcript", "chapters"], bottom: ["timeline"], right: ["ai"] }, floating: [], w: { tools: 350 } };
    const l = readLayout(JSON.stringify(old));
    expect(l.areas.left).toEqual(["tools", "effects"]);
    expect(l.groups).toEqual([["tools", "effects"]]);
    expect(l.w.effects).toBe(350);
    const split = readLayout(JSON.stringify({ ...START, groups: [] }));
    expect(split.groups).toEqual([]);
    expect(split.areas.right).toEqual(["tools", "effects", "ai"]);
    // 一組要在同一區、排在一起：存檔裡散開的會排回去，認不得的、不能疊的丟掉
    const odd = readLayout(JSON.stringify({ ...START, areas: { left: [], top: ["media", "transcript"], bottom: ["timeline"], right: ["chapters", "ai", "tools", "effects"] }, groups: [["chapters", "tools", "media", "x"], ["effects"]], front: ["tools", "x", "tools"] }));
    expect(odd.areas.right).toEqual(["chapters", "tools", "ai", "effects"]);
    expect(odd.groups).toEqual([["chapters", "tools"]]);
    expect(odd.front).toEqual(["tools"]);
  });
});

describe("docked、floated、homed", () => {
  it("關著的面板留在原位，插入的位置照看得到的算", () => {
    // 聲音關著；章節拖到最右邊的最外側
    const l = docked(START, "chapters", "right", 0, NO_TOOLS);
    expect(l.areas.right).toEqual(["tools", "effects", "ai", "chapters"]);
    expect(l.areas.top).toEqual(["media", "transcript"]);
    expect(docked(START, "tools", "top", 2, ALL).areas.top).toEqual(["media", "transcript", "tools", "chapters"]);
  });

  it("不能放的地方不動", () => {
    expect(docked(START, "timeline", "left", 0, ALL)).toBe(START);
  });

  it("浮起來記住原位，點兩下回去；每一塊只會在一個地方", () => {
    const f = floated(START, "transcript", { x: 100.4, y: 50 });
    expect(f.areas.top).toEqual(["media", "chapters"]);
    expect(f.floating).toEqual(["transcript"]);
    expect(f.box.transcript).toMatchObject({ x: 100, y: 50 });
    const f2 = floated(f, "media");
    expect(f2.floating).toEqual(["transcript", "media"]);
    // 再碰一次逐字稿：移到最上層，原位沒有被蓋掉
    const f3 = floated(f2, "transcript");
    expect(f3.floating).toEqual(["media", "transcript"]);
    expect(f3.home.transcript).toEqual({ area: "top", index: 1 });
    const back = homed(homed(f3, "media"), "transcript");
    expect(back.areas.top).toEqual(["media", "transcript", "chapters"]);
    expect(back.floating).toEqual([]);
  });
});

describe("useDock", () => {
  beforeEach(() => useDock.setState({ layout: readLayout(null), drag: null }));

  it("flip：停著的浮起來，再一次回原位；reset 回預設", () => {
    const d = useDock.getState();
    d.flip("chapters");
    expect(useDock.getState().layout.floating).toEqual(["chapters"]);
    d.flip("chapters");
    expect(useDock.getState().layout.areas.top).toEqual(["media", "transcript", "chapters"]);
    d.set((l) => docked(l, "media", "right", 0, ALL));
    d.reset();
    expect(useDock.getState().layout).toEqual(popped(readLayout(null), null));
  });
});
