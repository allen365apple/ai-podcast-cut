// 最後更新：2026-12-28 22:58（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：AI 對話面板的位置測試
import { beforeEach, describe, expect, it } from "vitest";
import { arrange, BAND, docked, EDGE, fillOf, floated, homed, readLayout, SPLIT, START, targetAt, TIMELINE_CHROME, TIMELINE_MIN, useDock, type Layout, type PanelId } from "./dock";

const ALL = new Set<PanelId>(["media", "transcript", "chapters", "tools", "timeline"]);
const NO_TOOLS = new Set<PanelId>(["media", "transcript", "chapters", "timeline"]);
const [W, H] = [1512, 786];
const box = (l: Layout, shown = ALL) => {
  const a = arrange(l, W, H, shown);
  return Object.fromEntries(Object.entries(a.rects).map(([k, r]) => [k, [r.left, r.top, r.width, r.height]]));
};

describe("readLayout", () => {
  it("沒存過：跟改版前一樣", () => {
    const l = readLayout(null);
    expect(l.areas).toEqual({ left: [], top: ["media", "transcript", "chapters"], bottom: ["timeline"], right: ["tools", "ai"] });
    expect(l.floating).toEqual([]);
    expect(l.bottomH).toBe(310 + TIMELINE_CHROME);
  });

  it("舊版分開存的寬度、高度、聲音面板的位置都帶過來", () => {
    const l = readLayout(null, { sound: '{"open":true,"dock":"left","x":10,"y":20}', sidebarW: "300", chaptersW: "400", soundW: "350", timelineH: "280" });
    expect(l.areas.left).toEqual(["tools"]);
    expect(l.areas.right).toEqual(["ai"]);
    expect(l.w).toMatchObject({ media: 300, chapters: 400, tools: 350 });
    expect(l.bottomH).toBe(280 + TIMELINE_CHROME);
    const f = readLayout(null, { sound: '{"dock":"float","x":300,"y":144}' });
    expect(f.floating).toEqual(["tools"]);
    expect(f.box.tools).toMatchObject({ x: 300, y: 100 });
    expect(f.home.tools).toEqual({ area: "right", index: 0 });
  });

  it("新的那一份存在就不看舊的", () => {
    const saved = { ...START, areas: { left: ["chapters"], top: ["transcript"], bottom: ["timeline", "media"], right: [] }, floating: ["tools"] };
    const l = readLayout(JSON.stringify(saved), { sound: '{"dock":"left"}', sidebarW: "500" });
    // 存的時候還沒有 AI 對話這一塊：補在最右邊
    expect(l.areas).toEqual({ ...saved.areas, right: ["ai"] });
    expect(l.floating).toEqual(["tools"]);
    expect(l.w.media).toBe(240);
  });

  it("壞掉、缺的、重複的、放錯區的都補回預設的位置", () => {
    expect(readLayout("{")).toEqual(readLayout(null));
    expect(readLayout("null")).toEqual(readLayout(null));
    const l = readLayout('{"areas":{"left":["timeline","media","media","x"],"top":"no"},"floating":["media"],"w":{"media":"a","tools":9999},"bottomH":-5}');
    // 時間軸不能放左邊：回下排；媒體只算一次；逐字稿、章節補回上排
    expect(l.areas).toEqual({ left: ["media"], top: ["transcript", "chapters"], bottom: ["timeline"], right: ["tools", "ai"] });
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

  it("左右兩區加起來最多佔六成寬；視窗變矮時上排至少留四分之一", () => {
    const sides = docked(docked(START, "chapters", "left", 0, ALL), "transcript", "right", 0, ALL);
    const a = arrange({ ...sides, w: { ...sides.w, chapters: 600, transcript: 900 } }, 1000, 600, ALL);
    expect(a.rects.chapters!.width + a.rects.transcript!.width + a.rects.tools!.width).toBeLessThanOrEqual(600);
    expect(a.centre.width).toBeGreaterThanOrEqual(380);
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
    expect(homed(f, "ai").areas.right).toEqual(["tools", "ai"]);
  });
});

describe("docked、floated、homed", () => {
  it("關著的面板留在原位，插入的位置照看得到的算", () => {
    // 聲音關著；章節拖到最右邊的最外側
    const l = docked(START, "chapters", "right", 0, NO_TOOLS);
    expect(l.areas.right).toEqual(["tools", "ai", "chapters"]);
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
    expect(useDock.getState().layout).toEqual(readLayout(null));
  });
});
