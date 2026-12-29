// 最後更新：2026-12-29 16:30（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補分軌不等高、收起來、拉分隔線的測試
import { describe, expect, it } from "vitest";
import type { Clip, Timeline } from "../tracks/model";
import { clipsIn, dividerAt, fadeDots, hitAt, joinNear, LANE_MIN_H, layoutRows, mainMinH, MIN_ROW_H, pullDivider, rowAt, seamBand, seamBox, snapBy, snapPoints, laneAt, laneBands, laneSizes, pullLane, LANE_FOLD_H } from "./geometry";

const c = (id: string, inMs: number, outMs: number, startMs: number): Clip => ({ id, mediaId: "m", inMs, outMs, startMs });
/** 主軌 a 0–1000、b 1000–2000（相連）、d 3000–4000；第二軌 x 500–1500。0.1 px / ms → 每段 100 px。 */
const tl: Timeline = {
  autoJoin: false,
  tracks: [
    { id: "main", kind: "main", clips: [c("a", 0, 1000, 0), c("b", 5000, 6000, 1000), c("d", 7000, 8000, 3000)] },
    { id: "t", kind: "audio", clips: [c("x", 0, 1000, 500)] },
  ],
};
const PX = 0.1;
/** n 條分軌，都開著、一樣高。 */
const even = (n: number): number[] => Array.from({ length: n }, () => 1);
const { rows } = layoutRows(tl.tracks, 200, {});
const at = (ms: number, y = 10, solo: string | null = null, t = tl) => {
  const h = hitAt(t, rows, ms, y, PX, solo);
  return [h.clip?.id ?? null, h.grip];
};

describe("主錄音有分軌", () => {
  it("每一條都要放得下：主軌最矮照條數算，放不下就往下長", () => {
    expect(mainMinH(even(0))).toBe(mainMinH(even(1)));
    expect(mainMinH(even(13))).toBe(13 * LANE_MIN_H + 3);
    const r = layoutRows(tl.tracks, 120, {}, mainMinH(even(13)));
    expect(r.rows[0].h).toBe(mainMinH(even(13)));
    expect(r.height).toBeGreaterThan(120);
  });
  it("拉分隔線不會把主軌壓得比分軌需要的還矮", () => {
    const from = layoutRows(tl.tracks, 500, {}, mainMinH(even(13))).rows;
    const { id, h } = pullDivider(from, 0, -1000, false, mainMinH(even(13)));
    expect(layoutRows(tl.tracks, 500, { [id]: h }, mainMinH(even(13))).rows[0].h).toBeGreaterThanOrEqual(mainMinH(even(13)));
  });
});

describe("layoutRows", () => {
  it("主軌吃剩下的高度，下面留一點空", () => {
    expect(rows).toEqual([{ id: "main", top: 0, h: 124 }, { id: "t", top: 124, h: 58 }]);
  });
  it("放不下就往下長；太小的高度會被夾住", () => {
    const r = layoutRows(tl.tracks, 60, { t: 5 });
    expect(r.rows[1].h).toBe(MIN_ROW_H);
    expect(r.height).toBeGreaterThan(60);
  });
  it("rowAt：上面 -1、下面是軌數", () => {
    expect([-1, 0, 123, 124, 500].map((y) => rowAt(rows, y))).toEqual([-1, 0, 0, 1, 2]);
  });
});

describe("拉軌道的分隔線", () => {
  const four = [...tl.tracks, { id: "u", kind: "audio" as const, clips: [] }, { id: "v", kind: "audio" as const, clips: [] }];
  /** 拉完之後，那條分隔線跟主軌在哪裡。 */
  const pull = (boxH: number, i: number, dy: number, tracks = four) => {
    const from = layoutRows(tracks, boxH, {});
    const { id, h } = pullDivider(from.rows, i, dy, from.height > boxH);
    const to = layoutRows(tracks, boxH, { [id]: h }).rows;
    return { moved: to[i].top + to[i].h - from.rows[i].top - from.rows[i].h, h, main: to[0].h };
  };

  it("只有兩條軌中間才有，最後一條的下緣沒有", () => {
    expect([119, 120, 124, 128, 129, 182].map((y) => dividerAt(rows, y))).toEqual([null, 0, 0, 0, null, null]);
  });
  it("分隔線跟著滑鼠走，主軌讓出高度", () => {
    expect(pull(200, 0, -30, tl.tracks)).toEqual({ moved: -30, h: 88, main: 94 });
    expect(pull(200, 0, 20, tl.tracks)).toEqual({ moved: 20, h: 38, main: 144 });
    expect(pull(400, 1, -25)).toMatchObject({ moved: -25, h: 83 });
    expect(pull(400, 2, 10)).toMatchObject({ moved: 10, h: 48 });
  });
  it("拉過頭就停：下面那條有最矮，主軌也有最矮", () => {
    expect(pull(200, 0, 500, tl.tracks).h).toBe(MIN_ROW_H);
    expect(pull(200, 0, -500, tl.tracks).main).toBe(72);
  });
  it("軌道多到要捲：改上面那一條，分隔線照樣跟著走", () => {
    expect(pull(150, 1, 40)).toMatchObject({ moved: 40, h: 98, main: 72 });
    expect(pull(150, 0, -40)).toMatchObject({ moved: 0, main: 72 });
  });
});

describe("滑鼠指著什麼", () => {
  it("中間是片段，空白是空白", () => {
    expect(at(500)).toEqual(["a", null]);
    expect(hitAt(tl, rows, 2500, 10, PX, null).gap).toEqual({ startMs: 2000, endMs: 3000 });
    expect(at(500, 500)).toEqual([null, null]);
  });
  it("相連的地方：正中間拉接縫，旁邊拉各自的邊", () => {
    expect(at(1010)).toEqual(["a", "roll"]);
    expect(at(1060)).toEqual(["b", "head"]);
    expect(at(940)).toEqual(["a", "tail"]);
  });
  it("旁邊是空白：外面一點點也抓得到", () => {
    expect(at(2030)).toEqual(["b", "tail"]);
    expect(at(2970)).toEqual(["d", "head"]);
    expect(at(2100)).toEqual([null, null]);
  });
  it("淡化圓點只有單獨選著的那一段才有，而且在底部", () => {
    expect(at(1100, 115, "b")).toEqual(["b", "fadeIn"]);
    expect(at(1900, 115, "b")).toEqual(["b", "fadeOut"]);
    expect(at(1100, 40, "b")).toEqual(["b", "head"]);
    expect(fadeDots(c("z", 0, 300, 0), PX)).toBeNull();
  });
  it("鎖住的軌道抓不到邊", () => {
    const locked = { ...tl, tracks: [{ ...tl.tracks[0], locked: true }, tl.tracks[1]] };
    expect(at(1010, 10, null, locked)).toEqual(["b", null]);
  });
});

it("框選：碰到的都算，鎖住的不算", () => {
  expect(clipsIn(tl, rows, [1500, 900], [150, 5])).toEqual(["a", "b", "x"]);
  expect(clipsIn(tl, rows, [900, 1500], [130, 150])).toEqual(["x"]);
});

describe("磁吸", () => {
  const points = snapPoints(tl, (x) => x.id === "x", [1700]);
  it("片段的頭尾、開頭、播放線都能貼，正在動的不算", () => {
    expect(points).toEqual([0, 0, 1000, 1000, 1700, 2000, 3000, 4000]);
  });
  it("挑最近的；太遠就不貼", () => {
    expect(snapBy(points, [1690, 2950], 60)).toEqual({ by: 10, at: 1700 });
    expect(snapBy(points, [2500], 60)).toBeNull();
    expect(snapBy([], [5], 60)).toBeNull();
  });
});

describe("把交叉淡化拖到接點上", () => {
  /** p 0–1000、q 1000–2000、r 2000–3000 三段相連，s 從 4000 開始（前面有空白）。 */
  const row = { id: "main", kind: "main" as const, clips: [c("p", 0, 1000, 0), c("q", 2000, 3000, 1000), c("r", 4000, 5000, 2000), c("s", 6000, 7000, 4000)] };
  it("回離滑鼠最近的接點後面那一段", () => {
    expect(joinNear(row, 1100, 300)?.id).toBe("q");
    expect(joinNear(row, 1600, 600)?.id).toBe("r");
  });
  it("太遠就沒有", () => {
    expect(joinNear(row, 1400, 300)).toBeNull();
  });
  it("中間隔著空白的不算接點", () => {
    expect(joinNear(row, 4000, 300)).toBeNull();
    expect(joinNear(row, 3500, 2000)?.id).toBe("r");
  });
  it("放不上去的接點跳過，找下一個近的", () => {
    expect(joinNear(row, 1100, 2000, (_, b) => b.id !== "q")?.id).toBe("r");
    expect(joinNear(row, 1100, 300, (_, b) => b.id !== "q")).toBeNull();
  });
});

describe("交叉淡化的記號", () => {
  const len = () => 100_000;
  const [a, plain] = tl.tracks[0].clips;
  const own = (ms: number): Clip => ({ ...plain, xfade: { src: "m", out: a.outMs, in: plain.inMs, ms } });
  const b = own(200);
  const tl2: Timeline = { ...tl, tracks: [{ ...tl.tracks[0], clips: [a, b, tl.tracks[0].clips[2]] }, tl.tracks[1]] };
  const band = seamBand(rows[0].h);
  const y = rows[0].top + band.y + band.h / 2;
  const seam = (ms: number, yy = y, t = tl2, px = PX) => hitAt(t, rows, ms, yy, px, null, len).seam;
  it("自己加的 0.2 秒：畫在接縫正中間", () => {
    expect(seamBox(a, b, PX, len)).toEqual({ l: 90, r: 110 });
  });
  it("點中間是選它，點左右緣是拉長短", () => {
    expect(seam(1000)).toMatchObject({ left: { id: "a" }, right: { id: "b" }, edge: null });
    expect(seam(920)?.edge).toBe("l");
    expect(seam(1080)?.edge).toBe("r");
    expect(seam(870)?.edge).toBe("l");
    expect(seam(800)).toBeUndefined();
  });
  it("只在記號的高度裡算；上面還是抓得到接縫", () => {
    expect(seam(1000, rows[0].top + band.y - 2)).toBeUndefined();
    expect(at(1000, rows[0].top + 10)[1]).not.toBeNull();
    // 從名字那一條底下一路蓋到片段的底：有分軌的片段每一條都蓋到
    expect(band).toEqual({ y: 16, h: rows[0].h - 19 });
    // 矮的軌道蓋下面六成
    expect(seamBand(24)).toEqual({ y: 7, h: 14 });
  });
  it("沒給來源長度（舊的呼叫方式）就不判", () => {
    expect(hitAt(tl2, rows, 1000, y, PX, null).seam).toBeUndefined();
  });
  it("沒加過的接點沒有記號，也點不到；加過的縮得再小都看得到", () => {
    expect(seamBox(a, plain, PX, len)).toBeNull();
    expect(seamBox(a, plain, 5, len)).toBeNull();
    expect(seam(1000, y, tl)).toBeUndefined();
    expect(seamBox(a, own(200), 0.02, len)).toEqual({ l: 14, r: 26 });
    expect(seamBox(a, own(0), PX, len)).toBeNull();
    expect(seamBox(a, own(600), PX, len)).toEqual({ l: 70, r: 130 });
  });
  it("兩段疊出來的交叉淡化也有記號：蓋在疊著的那一塊，一樣點得到、拉得動", () => {
    // a 0–1000、q 從 800 開始：疊 200 毫秒（80–100 px）
    const q = c("q", 5000, 6000, 800);
    expect(seamBox(a, q, PX, len)).toEqual({ l: 80, r: 100 });
    // 疊得很短也看得到：正中間 12 px
    expect(seamBox(a, c("q", 5000, 6000, 990), PX, len)).toEqual({ l: 93.5, r: 105.5 });
    const lapped: Timeline = { autoJoin: false, tracks: [{ id: "main", kind: "main", clips: [a, q] }, tl.tracks[1]] };
    expect(seam(900, y, lapped)).toMatchObject({ left: { id: "a" }, right: { id: "q" }, edge: null });
    expect(seam(805, y, lapped)?.edge).toBe("l");
    expect(seam(995, y, lapped)?.edge).toBe("r");
    expect(seam(700, y, lapped)).toBeUndefined();
    // 靜音的那一段不算
    expect(seamBox(a, { ...q, muted: true }, PX, len)).toBeNull();
  });
  it("只是切開的接點沒有記號", () => {
    expect(seamBox(c("p", 0, 1000, 0), c("q", 1000, 2000, 1000), PX, len)).toBeNull();
  });
});

describe("分軌的片段裡滑鼠在第幾條", () => {
  it("四條平分片段的高度（上面 1px、下面 2px 是片段外面的邊）", () => {
    // 列高 83 → 片段高 80，每條 20
    expect([1, 20.9, 21, 41, 61, 80.9].map((y) => laneAt(83, even(4), y))).toEqual([0, 0, 1, 2, 3, 3]);
    expect(laneBands(83, even(4))[2]).toEqual({ y: 41, h: 20 });
  });
  it("貼著上下邊緣算最近的那一條；沒有分軌、列太矮就沒有", () => {
    expect(laneAt(83, even(4), 0)).toBe(0);
    expect(laneAt(83, even(4), 82.5)).toBe(3);
    expect(laneAt(83, [], 10)).toBeNull();
    expect(laneAt(3, even(4), 1)).toBeNull();
  });
});

describe("分軌每一條的高度可以不一樣、可以收起來", () => {
  // 列高 203 → 片段高 200
  const hs = (sizes: number[], rowH = 203) => laneBands(rowH, sizes).map((b) => b.h);
  it("照比例分；加起來剛好是片段的高度，一條接一條沒有縫", () => {
    expect(hs([3, 1])).toEqual([150, 50]);
    const bands = laneBands(203, [5, 2, 0, 1, 1]);
    expect(bands.reduce((s, b) => s + b.h, 0)).toBeCloseTo(200);
    bands.slice(1).forEach((b, i) => expect(b.y).toBeCloseTo(bands[i].y + bands[i].h));
    expect(bands[0].y).toBe(1);
  });
  it("收起來的只剩細細一條，省下來的高度分給開著的", () => {
    expect(hs([1, 0, 0, 1])).toEqual([88, LANE_FOLD_H, LANE_FOLD_H, 88]);
  });
  it("分到比最矮還矮的補到最矮，其餘的分剩下的", () => {
    // 100:1:1 → 兩條小的各 26，大的拿剩下的 148
    expect(hs([100, 1, 1])).toEqual([148, LANE_MIN_H, LANE_MIN_H]);
  });
  it("全部都是 0 當成都開著（不會整個片段沒有波形）", () => {
    expect(hs([0, 0])).toEqual([100, 100]);
    expect(mainMinH([0, 0])).toBe(mainMinH(even(2)));
  });
  it("滑鼠在每一條的正中間，就是那一條", () => {
    for (const sizes of [[5, 2, 0, 1, 1], [1, 0, 0, 0, 3], [0, 4, 1]]) {
      laneBands(203, sizes).forEach((b, i) => expect(laneAt(203, sizes, b.y + b.h / 2)).toBe(i));
    }
  });
  it("主軌最矮：收起來的只算細細一條", () => {
    expect(mainMinH([1, 0, 0, 0, 0, 0, 0, 0])).toBe(LANE_MIN_H + 7 * LANE_FOLD_H + 3);
    expect(mainMinH([1, 0, 0, 0, 0, 0, 0, 0])).toBeLessThan(mainMinH(even(8)));
  });
  it("拉兩條中間的線：一條變高一條變矮，別條不動", () => {
    const next = pullLane(203, even(4), 0, 20);
    expect(next).toEqual([70, 30, 50, 50]);
    expect(hs(next)).toEqual([70, 30, 50, 50]);
    // 往上拉
    expect(pullLane(203, even(4), 1, -10)).toEqual([50, 40, 60, 50]);
  });
  it("拉到最矮就停；再多拉一截才收起來，收起來的高度給另一條", () => {
    expect(pullLane(203, even(4), 0, 30)).toEqual([74, LANE_MIN_H, 50, 50]);
    expect(pullLane(203, even(4), 0, 45)).toEqual([100 - LANE_FOLD_H, 0, 50, 50]);
    expect(pullLane(203, even(4), 0, -45)).toEqual([0, 100 - LANE_FOLD_H, 50, 50]);
    expect(hs(pullLane(203, even(4), 0, 45)).reduce((s, v) => s + v, 0)).toBeCloseTo(200);
  });
  it("隔壁是收起來的就跳過，找再過去開著的；有一邊沒有開著的就不動", () => {
    // 第 0 條下面的線：下面那條收著，動的是第 0 條和第 2 條
    const from = [1, 0, 1];
    expect(hs(from)).toEqual([94, LANE_FOLD_H, 94]);
    expect(pullLane(203, from, 0, 10)).toEqual([104, 0, 84]);
    expect(pullLane(203, [1, 0], 0, 10)).toEqual([200 - LANE_FOLD_H, 0]);
  });
  it("記下來的高度照編號對回去；新加進來的拿開著那幾條的平均", () => {
    expect(laneSizes(["mix", "a", "b"], undefined)).toEqual([1, 1, 1]);
    expect(laneSizes(["mix", "a", "b"], { mix: 120, a: 0 })).toEqual([120, 0, 120]);
    expect(laneSizes(["mix", "a", "b"], { mix: 90, a: 30, gone: 50 })).toEqual([90, 30, 60]);
  });
});
