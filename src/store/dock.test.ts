// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：章節、聲音／效果可以拖到最左、最右、逐字稿右邊，或浮著
import { beforeEach, describe, expect, it } from "vitest";
import { EDGE, ORDER, readSpots, SNAP, useDock, zoneAt, type Rect } from "./dock";

describe("readSpots", () => {
  it("沒存過：跟改版前一樣，章節在逐字稿右邊、聲音在最右邊", () => {
    const s = readSpots(null);
    expect(s.chapters).toMatchObject({ dock: "inner", home: "inner" });
    expect(s.tools).toMatchObject({ dock: "right", home: "right" });
  });

  it("舊版只記了聲音面板的位置：照舊版的來，章節用預設", () => {
    expect(readSpots(null, '{"open":true,"dock":"left","x":10,"y":20}').tools).toEqual({ dock: "left", x: 10, y: 20, home: "left" });
    expect(readSpots(null, '{"dock":"float","x":300,"y":120}').tools).toEqual({ dock: "float", x: 300, y: 120, home: "right" });
    expect(readSpots(null, '{"dock":"float"}').chapters.dock).toBe("inner");
  });

  it("新的那一份存在就不看舊的", () => {
    const s = readSpots('{"tools":{"dock":"inner","x":1,"y":2,"home":"inner"},"chapters":{"dock":"float","x":5,"y":6,"home":"right"}}', '{"dock":"left"}');
    expect(s.tools.dock).toBe("inner");
    expect(s.chapters).toEqual({ dock: "float", x: 5, y: 6, home: "right" });
  });

  it("壞掉或看不懂的值回預設", () => {
    expect(readSpots("{").tools.dock).toBe("right");
    expect(readSpots('{"tools":{"dock":"top","x":"a","home":"float"},"chapters":null}')).toEqual(readSpots(null));
    expect(readSpots("null").chapters.dock).toBe("inner");
  });
});

describe("zoneAt", () => {
  // 1500 寬；上半部從 y=44 到 500；逐字稿右緣在 1100，上半部右緣在 1180（最右邊停著一塊 320 的面板）
  const row: Rect = { left: 0, top: 44, width: 1180, height: 456 };
  const at = (x: number, y: number) => zoneAt(x, y, 1500, row, 1100);

  it("靠到視窗左右邊：整個高度的那一區，不管上下", () => {
    expect(at(EDGE - 1, 300)).toBe("left");
    expect(at(5, 800)).toBe("left");
    expect(at(1500 - EDGE + 1, 300)).toBe("right");
    expect(at(1499, 800)).toBe("right");
  });

  it("在上半部、逐字稿右緣附近或更右邊：停進上半部", () => {
    expect(at(1100 - SNAP, 300)).toBe("inner");
    expect(at(1150, 60)).toBe("inner");
    expect(at(1180, 499)).toBe("inner");
  });

  it("其他地方繼續浮著：逐字稿中間、時間軸上、別的面板上", () => {
    expect(at(600, 300)).toBeNull();
    expect(at(1100 - SNAP - 1, 300)).toBeNull();
    expect(at(1150, 700)).toBeNull();
    expect(at(1300, 300)).toBeNull();
  });

  it("最右邊沒有面板時，貼邊是整個高度，往內一點是上半部", () => {
    const wide: Rect = { ...row, width: 1500 };
    expect(zoneAt(1490, 300, 1500, wide, 1500)).toBe("right");
    expect(zoneAt(1500 - EDGE - 1, 300, 1500, wide, 1500)).toBe("inner");
    expect(zoneAt(1500 - EDGE - 1, 700, 1500, wide, 1500)).toBeNull();
  });
});

describe("useDock", () => {
  beforeEach(() => useDock.setState({ spots: readSpots(null), dragging: null, drop: null }));

  it("停到哪一區就記成回去的地方；浮起來不會忘", () => {
    const d = useDock.getState();
    d.place("chapters", { dock: "right" });
    d.place("chapters", { dock: "float", x: 200, y: 100 });
    expect(useDock.getState().spots.chapters).toEqual({ dock: "float", x: 200, y: 100, home: "right" });
    d.flip("chapters");
    expect(useDock.getState().spots.chapters.dock).toBe("right");
    d.flip("chapters");
    expect(useDock.getState().spots.chapters.dock).toBe("float");
  });

  it("上半部的順序：聲音夾在逐字稿和章節中間", () => {
    expect(ORDER.inner).toEqual(["tools", "chapters"]);
    expect(ORDER.right[ORDER.right.length - 1]).toBe("tools");
    expect(ORDER.left[0]).toBe("tools");
  });
});
