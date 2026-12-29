// 最後更新：2026-12-29 17:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：沒有多的聲音時往前疊
import { describe, expect, it } from "vitest";
import { clipAtMs, durationOf, endOf, gapAtMs, lenOf, newTimeline, type Clip, type Timeline } from "./model";
import { seamOf } from "../engine/mix";
import * as O from "./ops";

const M = "m";
const c = (id: string, inMs: number, outMs: number, startMs: number, extra: Partial<Clip> = {}): Clip => ({ id, mediaId: M, inMs, outMs, startMs, ...extra });
const tl = (main: Clip[], other: Clip[] = [], autoJoin = true): Timeline => ({ autoJoin, tracks: [{ id: "main", kind: "main", clips: main }, { id: "t1", kind: "audio", clips: other }] });
const show = (t: Timeline, i = 0) => t.tracks[i].clips.map((x) => `${x.inMs}-${x.outMs}@${x.startMs}`).join(" ");
const D = 10000;
/** 三段：0–1000、2000–3000、4000–5000，前後相連。 */
const three = () => tl([c("a", 0, 1000, 0), c("b", 2000, 3000, 1000), c("d", 4000, 5000, 2000)]);

describe("分割與刪除", () => {
  it("切開不改變任何聲音，左邊留著原本的 id，淡化留在外側", () => {
    const t = O.splitAt(tl([c("a", 0, 1000, 0, { fadeInMs: 100, fadeOutMs: 200 })]), 400, ["a"]);
    expect(show(t)).toBe("0-400@0 400-1000@400");
    expect(t.tracks[0].clips[0]).toMatchObject({ id: "a", fadeInMs: 100 });
    expect(t.tracks[0].clips[0].fadeOutMs).toBeUndefined();
    expect(t.tracks[0].clips[1]).toMatchObject({ fadeOutMs: 200 });
  });
  it("離邊緣太近切不了，回同一個物件", () => {
    const t = three();
    expect(O.splitAt(t, 1010, ["b"])).toBe(t);
    expect(O.splitAt(t, 500, ["b"])).toBe(t);
  });
  it("自動接合時刪掉就補上，關掉時留空白", () => {
    expect(show(O.removeClips(three(), ["b"]))).toBe("0-1000@0 4000-5000@1000");
    expect(show(O.removeClips({ ...three(), autoJoin: false }, ["b"]))).toBe("0-1000@0 4000-5000@2000");
  });
  it("空白收掉之後後面補上", () => {
    const t = O.removeClips({ ...three(), autoJoin: false }, ["b"]);
    const gap = gapAtMs(t.tracks[0], 1500)!;
    expect(gap).toEqual({ startMs: 1000, endMs: 2000 });
    expect(show(O.closeGap(t, "main", gap))).toBe("0-1000@0 4000-5000@1000");
  });
  it("開頭的空白、結尾之後", () => {
    const t = tl([c("a", 0, 1000, 500)], [], false);
    expect(gapAtMs(t.tracks[0], 100)).toEqual({ startMs: 0, endMs: 500 });
    expect(gapAtMs(t.tracks[0], 1600)).toBeNull();
  });
  it("入點到出點：每條沒鎖的軌都剪", () => {
    const t = O.cutRange(tl(three().tracks[0].clips, [c("m", 0, 3000, 0)]), 500, 1500);
    expect(show(t)).toBe("0-500@0 2500-3000@500 4000-5000@1000");
    expect(show(t, 1)).toBe("0-500@0 1500-3000@500");
  });
  it("鎖住的軌完全不動", () => {
    const base = O.setTrack(tl(three().tracks[0].clips, [c("m", 0, 3000, 0)]), "t1", { locked: true });
    expect(show(O.cutRange(base, 500, 1500), 1)).toBe("0-3000@0");
    const locked = O.setTrack(three(), "main", { locked: true });
    for (const next of [O.splitAt(locked, 500, ["a"]), O.removeClips(locked, ["a"]), O.trim(locked, "a", "tail", -100, D), O.roll(locked, "a", 50, D), O.cutSource(locked, M, [{ startMs: 0, endMs: 500 }]), O.moveClips(locked, ["a"], "a", { track: "main", startMs: 900 }).tl, O.setClip(locked, ["a"], { gainDb: 3 })]) expect(next).toBe(locked);
  });
});

describe("用文字剪", () => {
  it("從中間拿掉一段，後面補上", () => {
    expect(show(O.cutSource(tl([c("a", 0, 5000, 0)]), M, [{ startMs: 1000, endMs: 2000 }]))).toBe("0-1000@0 2000-5000@1000");
  });
  it("自動接合關著也會補上，原本的空白留著", () => {
    const t = O.cutSource(tl([c("a", 0, 1000, 0), c("b", 1000, 3000, 1500)], [], false), M, [{ startMs: 1500, endMs: 2000 }]);
    expect(show(t)).toBe("0-1000@0 1000-1500@1500 2000-3000@2000");
  });
  it("剩下的碎片沒有字就一起拿掉，有字就留著", () => {
    const base = tl([c("a", 0, 1000, 0)]);
    expect(show(O.cutSource(base, M, [{ startMs: 0, endMs: 500 }, { startMs: 550, endMs: 1000 }]))).toBe("");
    expect(show(O.cutSource(base, M, [{ startMs: 0, endMs: 500 }, { startMs: 550, endMs: 1000 }], () => true))).toBe("500-550@0");
  });
  it("搬到別的軌的內容也剪得到，隔著空白的片段不動", () => {
    const t = O.cutSource(tl([c("a", 0, 1000, 0)], [c("x", 5000, 6000, 0), c("y", 7000, 8000, 3000)]), M, [{ startMs: 5200, endMs: 5400 }]);
    expect(show(t, 1)).toBe("5000-5200@0 5400-6000@200 7000-8000@3000");
  });
  it("放回來：接在前面的內容後面，接得起來就併成一段", () => {
    const cut = O.cutSource(tl([c("a", 0, 5000, 0)]), M, [{ startMs: 1000, endMs: 2000 }]);
    expect(show(O.restoreSource(cut, M, { startMs: 1000, endMs: 2000 }, 5000))).toBe("0-5000@0");
    expect(show(O.restoreSource(cut, M, { startMs: 1500, endMs: 1700 }, 5000))).toBe("0-1000@0 1500-1700@1000 2000-5000@1200");
    expect(show(O.restoreSource(cut, M, { startMs: 1010, endMs: 1500 }, 5000))).toBe("0-1500@0 2000-5000@1500");
  });
  it("順序換過之後，放回來的還是跟著它前面的內容", () => {
    const t = tl([c("b", 3000, 4000, 0), c("a", 0, 1000, 1000)]);
    expect(show(O.restoreSource(t, M, { startMs: 1000, endMs: 2000 }, 4000))).toBe("3000-4000@0 0-2000@1000");
  });
  it("開頭剪掉的放回來在最前面", () => {
    const t = tl([c("a", 1000, 2000, 0)]);
    expect(show(O.restoreSource(t, M, { startMs: 0, endMs: 1000 }, 2000))).toBe("0-2000@0");
  });
});

describe("修剪與接縫", () => {
  it("自動接合：後面跟著補", () => {
    expect(show(O.trim(three(), "b", "head", 200, D))).toBe("0-1000@0 2200-3000@1000 4000-5000@1800");
    expect(show(O.trim(three(), "b", "tail", 300, D))).toBe("0-1000@0 2000-3300@1000 4000-5000@2300");
  });
  it("往外拉到隔壁的內容就停", () => {
    expect(show(O.trim(three(), "b", "tail", 5000, D))).toBe("0-1000@0 2000-4000@1000 4000-5000@3000");
    expect(show(O.trim(three(), "b", "head", -5000, D))).toBe("0-1000@0 1000-3000@1000 4000-5000@3000");
  });
  it("自由擺放：別的片段不動，邊緣停在滑鼠的地方", () => {
    const t = { ...three(), autoJoin: false };
    expect(show(O.trim(t, "b", "head", 200, D))).toBe("0-1000@0 2200-3000@1200 4000-5000@2000");
    expect(show(O.trim(t, "b", "tail", 200, D))).toBe("0-1000@0 2000-3000@1000 4000-5000@2000");
  });
  it("拖接縫總長不變", () => {
    const t = O.roll(three(), "a", 300, D);
    expect(show(t)).toBe("0-1300@0 2300-3000@1300 4000-5000@2000");
    expect(durationOf(t)).toBe(3000);
  });
  it("AI 接順的記號：動過那個接點就拿掉", () => {
    const j = { join: { base: { startMs: 1000, endMs: 1900 }, reason: "x" } };
    const t = tl([c("a", 0, 1000, 0), c("b", 2000, 3000, 1000, j)]);
    expect(O.trim(t, "a", "tail", -100, D).tracks[0].clips[1].join).toBeUndefined();
    expect(O.trim(t, "b", "tail", -100, D).tracks[0].clips[1].join).toBeDefined();
  });
});

describe("搬移", () => {
  it("自動接合：拖過隔壁的一半就換位置", () => {
    expect(show(O.moveClips(three(), ["b"], "b", { track: "main", startMs: 300 }).tl)).toBe("2000-3000@0 0-1000@1000 4000-5000@2000");
    expect(show(O.moveClips(three(), ["a"], "a", { track: "main", startMs: 1700 }).tl)).toBe("2000-3000@0 4000-5000@1000 0-1000@2000");
  });
  it("自動接合：只蓋到一點就是交叉淡化", () => {
    const left = O.moveClips(three(), ["b"], "b", { track: "main", startMs: 800 }).tl;
    expect(show(left)).toBe("0-1000@0 2000-3000@800 4000-5000@1800");
    const right = O.moveClips(three(), ["b"], "b", { track: "main", startMs: 1200 }).tl;
    expect(show(right)).toBe("0-1000@0 2000-3000@1000 4000-5000@1800");
    // 重疊的長度在別的地方改過之後還在
    expect(show(O.trim(left, "a", "head", 100, D))).toBe("100-1000@0 2000-3000@700 4000-5000@1700");
  });
  it("自由擺放：放哪裡就在哪裡；重疊的留著，整段蓋住的拿掉，蓋在中間的切成兩塊", () => {
    const t = tl([c("a", 0, 1000, 0)], [c("x", 0, 3000, 0), c("y", 5000, 5500, 4000)], false);
    expect(show(O.moveClips(t, ["y"], "y", { track: "t1", startMs: 2800 }).tl, 1)).toBe("0-3000@0 5000-5500@2800");
    expect(show(O.moveClips(t, ["y"], "y", { track: "t1", startMs: 1000 }).tl, 1)).toBe("0-1000@0 5000-5500@1000 1500-3000@1500");
    expect(show(O.moveClips(t, ["x"], "x", { track: "t1", startMs: 3000 }).tl, 1)).toBe("0-3000@3000");
  });
  it("搬到別的軌：主軌補上，時間留在放的地方", () => {
    const r = O.moveClips(three(), ["b"], "b", { track: "t1", startMs: 1200 });
    expect(show(r.tl)).toBe("0-1000@0 4000-5000@1000");
    expect(show(r.tl, 1)).toBe("2000-3000@1200");
  });
  it("一群一起搬，相對的位置不變", () => {
    const t = tl([c("a", 0, 1000, 0)], [c("x", 0, 500, 1000), c("y", 500, 1000, 3000)]);
    expect(show(O.moveClips(t, ["x", "y"], "y", { track: "t1", startMs: 3500 }).tl, 1)).toBe("0-500@1500 500-1000@3500");
    expect(show(O.moveClips(t, ["x", "y"], "x", { track: "t1", startMs: -900 }).tl, 1)).toBe("0-500@0 500-1000@2000");
  });
  it("複製：原本的留著", () => {
    const r = O.moveClips(three(), ["a"], "a", { track: "t1", startMs: 50 }, true);
    expect(show(r.tl)).toBe(show(three()));
    expect(show(r.tl, 1)).toBe("0-1000@50");
    expect(r.ids[0]).not.toBe("a");
  });
  it("放到鎖住的軌：不動", () => {
    const t = O.setTrack(three(), "t1", { locked: true });
    expect(O.moveClips(t, ["a"], "a", { track: "t1", startMs: 0 }).tl).toBe(t);
  });
  it("貼上：主軌從播放線切開插進去，其他軌放在播放線", () => {
    const t = three();
    const clip = t.tracks[0].clips[2];
    expect(show(O.paste(t, [{ clip, row: 0 }], 300, "main").tl)).toBe("0-300@0 4000-5000@300 300-1000@1300 2000-3000@2000 4000-5000@3000");
    // 離邊緣太近切不開：插在那個邊
    expect(show(O.paste(t, [{ clip, row: 0 }], 990, "main").tl)).toBe("0-1000@0 4000-5000@1000 2000-3000@2000 4000-5000@3000");
    expect(show(O.paste(t, [{ clip, row: 0 }], 1000, "main").tl)).toBe("0-1000@0 4000-5000@1000 2000-3000@2000 4000-5000@3000");
    expect(show(O.paste(t, [{ clip, row: 0 }], 300, "t1").tl, 1)).toBe("4000-5000@300");
  });
});

describe("其他軌跟著內容走", () => {
  const withMusic = () => tl(three().tracks[0].clips, [c("m1", 0, 200, 100, { mediaId: "x" }), c("m2", 0, 400, 1500, { mediaId: "x" }), c("m3", 0, 300, 2500, { mediaId: "x" })]);
  it("前面剪短，後面的配樂跟著往前；被剪掉的內容底下的移到接點", () => {
    const t = O.cutSource(withMusic(), M, [{ startMs: 2300, endMs: 2700 }]);
    expect(show(t, 1)).toBe("0-200@100 0-400@1300 0-300@2100");
  });
  it("不會因為往前移就跟前一段撞在一起", () => {
    const t = O.cutSource(tl([c("a", 0, 5000, 0)], [c("m1", 0, 3000, 0, { mediaId: "x" }), c("m2", 0, 500, 3000, { mediaId: "x" })]), M, [{ startMs: 1000, endMs: 2000 }]);
    expect(show(t, 1)).toBe("0-3000@0 0-500@3000");
  });
  it("鎖住的不跟", () => {
    const t = O.cutSource(O.setTrack(withMusic(), "t1", { locked: true }), M, [{ startMs: 2300, endMs: 2700 }]);
    expect(show(t, 1)).toBe("0-200@100 0-400@1500 0-300@2500");
  });
  it("播放線：內容剪掉了就到它後面第一段還在的內容", () => {
    const a = three().tracks[0].clips;
    const b = O.removeClips(three(), ["b"]).tracks[0].clips;
    expect(O.remap(a, b, 500)).toBe(500);
    expect(O.remap(a, b, 1500)).toBe(1000);
    expect(O.remap(a, b, 2500)).toBe(1500);
    expect(O.remap(a, b, 3000)).toBe(2000);
  });
});

describe("留著空白時，播放線留在原地", () => {
  const row = (...clips: Clip[]) => clips;
  const a = row(c("a", 0, 1000, 0), c("b", 5000, 6000, 3000));
  it("剪短前一段的尾巴，播放線剛好在剪掉的那一截、後面隔著空白：不跳到下一段的頭", () => {
    expect(O.remap(a, row(c("a", 0, 600, 0), a[1]), 800)).toBe(800);
  });
  it("剪短開頭、整段刪掉也一樣", () => {
    expect(O.remap(a, row(a[0], c("b", 5400, 6000, 3400)), 3100)).toBe(3100);
    expect(O.remap(a, row(a[1]), 800)).toBe(800);
  });
  it("後面有補上來的，照舊到接起來的地方", () => {
    expect(O.remap(row(c("a", 0, 1000, 0), c("b", 5000, 6000, 1000)), row(c("a", 0, 600, 0), c("b", 5000, 6000, 600)), 800)).toBe(600);
  });
});

describe("軌道與自動接合", () => {
  it("打開自動接合就收掉所有空白", () => {
    const t = tl([c("a", 0, 1000, 500), c("b", 2000, 3000, 4000)], [c("m", 0, 100, 4200)], false);
    const on = O.setAutoJoin(t, true);
    expect(show(on)).toBe("0-1000@0 2000-3000@1000");
    expect(show(on, 1)).toBe("0-100@1200");
  });
  it("收掉主軌所有空白：配樂跟著內容走，自動接合還是關著", () => {
    const t = tl([c("a", 0, 1000, 500), c("b", 2000, 3000, 4000)], [c("m", 0, 100, 4200)], false);
    const done = O.closeAllGaps(t);
    expect(show(done)).toBe("0-1000@0 2000-3000@1000");
    expect(show(done, 1)).toBe("0-100@1200");
    expect(done.autoJoin).toBe(false);
    expect(O.closeAllGaps(done)).toBe(done);
    const locked = O.setTrack(t, "main", { locked: true });
    expect(O.closeAllGaps(locked)).toBe(locked);
  });
  it("刪掉空的音軌：有東西的、鎖住的、主軌都留著", () => {
    const a = O.addTrack(tl([], [c("m", 0, 100, 0)], false));
    const b = O.addTrack(a.tl);
    const t = O.setTrack(b.tl, b.id, { locked: true });
    const done = O.removeEmptyTracks(t);
    expect(done.tracks.map((x) => x.id)).toEqual(["main", "t1", b.id]);
    expect(O.removeEmptyTracks(done)).toBe(done);
  });
  it("加、刪、排序；主軌永遠在最上面，鎖住的刪不掉", () => {
    const a = O.addTrack(three());
    expect(a.tl.tracks.map((t) => t.id)).toEqual(["main", "t1", a.id]);
    const b = O.addTrack(a.tl, { id: "main", where: "above" });
    expect(b.tl.tracks[0].id).toBe("main");
    expect(O.reorderTrack(a.tl, a.id, 0).tracks.map((t) => t.id)).toEqual(["main", a.id, "t1"]);
    expect(O.reorderTrack(a.tl, "main", 2)).toBe(a.tl);
    expect(O.removeTrack(a.tl, "main")).toBe(a.tl);
    expect(O.removeTrack(O.setTrack(a.tl, "t1", { locked: true }), "t1").tracks).toHaveLength(3);
  });
  it("關掉的設定不留在資料裡，沒變就回同一個物件", () => {
    const t = O.setTrack(three(), "t1", { muted: true });
    expect(O.setTrack(t, "t1", { muted: false }).tracks[1]).toEqual({ id: "t1", kind: "audio", clips: [] });
    expect(O.setTrack(t, "t1", { muted: true })).toBe(t);
    expect(O.setClip(t, ["a"], { gainDb: 0 })).toBe(t);
  });
});

/** 亂按一通：不管順序怎樣，這些事永遠成立。 */
describe("不變的規則", () => {
  let seed = 7;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const check = (t: Timeline) => {
    for (const k of t.tracks) {
      let end = 0;
      k.clips.forEach((x, i) => {
        for (const v of [x.inMs, x.outMs, x.startMs]) expect(Number.isInteger(v)).toBe(true);
        expect(x.inMs).toBeGreaterThanOrEqual(0);
        expect(x.outMs).toBeLessThanOrEqual(D);
        expect(lenOf(x)).toBeGreaterThan(0);
        expect(x.startMs).toBeGreaterThanOrEqual(0);
        expect((x.fadeInMs ?? 0) + (x.fadeOutMs ?? 0)).toBeLessThanOrEqual(lenOf(x));
        const p = k.clips[i - 1];
        if (p) expect(x.startMs).toBeGreaterThanOrEqual(p.startMs);
        if (k.clips[i - 2]) expect(endOf(k.clips[i - 2])).toBeLessThanOrEqual(x.startMs);
        if (k.kind === "main" && t.autoJoin) expect(x.startMs).toBeLessThanOrEqual(end);
        end = Math.max(end, endOf(x));
      });
    }
    const ids = t.tracks.flatMap((k) => k.clips.map((x) => x.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(t.tracks[0].kind).toBe("main");
  };
  it("照順序剪的錄音：剪掉任何一段再放回來，跟剪之前一模一樣", () => {
    const look = (t: Timeline) => t.tracks[0].clips.map(({ id: _id, ...x }) => x);
    for (let n = 0; n < 500; n++) {
      let t = newTimeline(M, D);
      for (let i = rnd(6); i > 0; i--) {
        const x = clipAtMs(t.tracks[0], rnd(durationOf(t)));
        const at = x ? x.startMs + 100 + rnd(Math.max(1, lenOf(x) - 200)) : 0;
        if (x) t = O.splitAt(t, at, [x.id]);
      }
      for (const x of t.tracks[0].clips) if (rnd(3) === 0) t = O.setClip(t, [x.id], { gainDb: -1 - rnd(9) });
      for (let i = rnd(3); i > 0; i--) {
        const a = rnd(D);
        const r = [{ startMs: a, endMs: Math.min(D, a + 100 + rnd(900)) }];
        t = O.rememberRemoved(t, O.cutSource(t, M, r), M, r);
      }
      const a = rnd(D - 200);
      const r = { startMs: a, endMs: Math.min(D, a + 100 + rnd(4000)) };
      const cut = O.rememberRemoved(t, O.cutSource(t, M, [r]), M, [r]);
      if (cut === t) continue;
      // 剪完太短的碎屑會一起剪掉，那種情況不要求一格不差
      const main = t.tracks[0].clips;
      if (main.some((x) => [r.startMs - x.inMs, x.outMs - r.endMs].some((d) => d > 0 && d < 80))) continue;
      expect(look(O.restoreSource(cut, M, r, D, true))).toEqual(look(t));
    }
  });
  it("一萬次隨機操作", () => {
    let t = newTimeline(M, D);
    const locked = JSON.stringify(t);
    expect(JSON.stringify(t)).toBe(locked);
    for (let i = 0; i < 10000; i++) {
      const all = t.tracks.flatMap((k) => k.clips.map((x) => x.id));
      const id = all.length ? all[rnd(all.length)] : "";
      const at = rnd(durationOf(t) + 500);
      const track = t.tracks[rnd(t.tracks.length)].id;
      const src = rnd(D);
      const prev = t;
      switch (rnd(16)) {
        case 0:
        case 1:
        case 2: {
          const x = clipAtMs(t.tracks[rnd(t.tracks.length)], at);
          if (x && all.length < 40) t = O.splitAt(t, at, [x.id]);
          break;
        }
        case 3: t = all.length > 6 ? O.removeClips(t, [id]) : t; break;
        case 4: t = O.trim(t, id, rnd(2) ? "head" : "tail", rnd(1000) - 500, D); break;
        case 5: t = O.roll(t, id, rnd(1000) - 500, D); break;
        case 6: t = O.moveClips(t, [id, all[rnd(all.length)]], id, { track, startMs: at }, rnd(4) === 0 && all.length < 40).tl; break;
        case 7: t = O.moveClips(t, [id], id, { track, startMs: at }).tl; break;
        case 8: {
          const r = [{ startMs: src, endMs: src + 1 + rnd(300) }];
          t = O.rememberRemoved(t, O.cutSource(t, M, r), M, r);
          break;
        }
        case 9: t = O.restoreSource(t, M, { startMs: src, endMs: Math.min(D, src + rnd(3000)) }, D, rnd(2) === 0); break;
        case 10: t = O.setAutoJoin(t, rnd(2) === 0); break;
        case 11: t = O.cutRange(t, at, at + rnd(200)); break;
        case 12: t = t.tracks.length < 4 ? O.addTrack(t).tl : t; break;
        case 13: t = O.setClip(t, [id], { fadeInMs: rnd(800), fadeOutMs: rnd(800) }); break;
        case 14: t = O.setLap(t, id, rnd(3) ? rnd(1200) : 0, () => D); break;
        case 15: t = O.lapOver(t, id, rnd(300)); break;
      }
      if (t !== prev) check(t);
    }
  }, 120_000);
});

describe("往前疊（沒有多的聲音可以借的交叉淡化）", () => {
  const main = (t: Timeline) => t.tracks[0].clips.map((x) => [x.id, x.inMs, x.outMs, x.startMs]);
  const row = (autoJoin: boolean): Timeline => ({
    autoJoin,
    tracks: [{ id: "main", kind: "main", clips: [c("a", 0, 1000, 0), c("b", 0, 1000, 1000), c("c", 5000, 6000, 2000), c("d", 7000, 8000, 4000)] }],
  });
  it("自動接合關著：緊接著的跟著往前，空白後面的不動；內容一格都沒少", () => {
    expect(main(O.lapOver(row(false), "b", 200))).toEqual([["a", 0, 1000, 0], ["b", 0, 1000, 800], ["c", 5000, 6000, 1800], ["d", 7000, 8000, 4000]]);
  });
  it("自動接合開著：後面全部跟著，其他軌也跟著底下的內容走", () => {
    const t: Timeline = { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: row(true).tracks[0].clips.slice(0, 3) }, { id: "t2", kind: "audio", clips: [c("x", 0, 500, 2500)] }] };
    const next = O.lapOver(t, "b", 200);
    expect(main(next)).toEqual([["a", 0, 1000, 0], ["b", 0, 1000, 800], ["c", 5000, 6000, 1800]]);
    expect(next.tracks[1].clips[0].startMs).toBe(2300);
  });
  it("不會跟再隔壁的重疊撞在一起", () => {
    const t = O.lapOver(O.lapOver(row(false), "c", 900), "b", 900);
    expect(main(t).slice(0, 3)).toEqual([["a", 0, 1000, 0], ["b", 0, 1000, 900], ["c", 5000, 6000, 1000]]);
  });
  it("第一段、沒貼著的、已經疊著的、鎖住的：不動", () => {
    const t = row(false);
    for (const id of ["a", "d", "nope"]) expect(O.lapOver(t, id, 200)).toBe(t);
    const done = O.lapOver(t, "b", 200);
    expect(O.lapOver(done, "b", 200)).toBe(done);
    const locked = { ...t, tracks: t.tracks.map((k) => ({ ...k, locked: true })) };
    expect(O.lapOver(locked, "b", 200)).toBe(locked);
  });
});

describe("定重疊多長（重疊出來的交叉淡化）", () => {
  /** a 0–1000、b 疊 200 毫秒（800–1800，用的是來源 5000–6000）、c 接在後面。 */
  const lapped = (autoJoin = false): Timeline => ({
    autoJoin,
    tracks: [{ id: "main", kind: "main", clips: [c("a", 0, 1000, 0), c("b", 5000, 6000, 800), c("c", 8000, 9000, 1800)] }],
  });
  const main = (t: Timeline) => t.tracks[0].clips.map((x) => [x.id, x.inMs, x.outMs, x.startMs]);
  const dur = () => D;

  it("拉長：兩邊各多一半，正中間那一點和後面的片段都不動", () => {
    expect(main(O.setLap(lapped(), "b", 400, dur))).toEqual([["a", 0, 1100, 0], ["b", 4900, 6000, 700], ["c", 8000, 9000, 1800]]);
  });
  it("縮短也一樣", () => {
    expect(main(O.setLap(lapped(), "b", 100, dur))).toEqual([["a", 0, 950, 0], ["b", 5050, 6000, 850], ["c", 8000, 9000, 1800]]);
  });
  it("0 = 不疊了：兩段各修到正中間，直接接", () => {
    expect(main(O.setLap(lapped(), "b", 0, dur))).toEqual([["a", 0, 900, 0], ["b", 5100, 6000, 900], ["c", 8000, 9000, 1800]]);
  });
  it("主軌開著自動接合，後面的片段也不會被推走", () => {
    for (const ms of [0, 100, 400]) expect(main(O.setLap(lapped(true), "b", ms, dur))[2]).toEqual(["c", 8000, 9000, 1800]);
  });
  it("來源沒有那麼多聲音就停在放得下的地方", () => {
    // a 後面只剩 50 毫秒：一邊最多長 50
    expect(main(O.setLap(lapped(), "b", 900, () => 1050))).toEqual([["a", 0, 1050, 0], ["b", 4950, 6000, 750], ["c", 8000, 9000, 1800]]);
  });
  it("奇數也接得剛好，不留 1 毫秒的縫或重疊", () => {
    const odd: Timeline = { autoJoin: false, tracks: [{ id: "main", kind: "main", clips: [c("a", 0, 1000, 0), c("b", 5000, 6000, 795)] }] };
    const [x, y] = O.setLap(odd, "b", 0, dur).tracks[0].clips;
    expect(endOf(x)).toBe(y.startMs);
  });
  it("本來沒疊著的、鎖住的軌道不動", () => {
    const plain = three();
    expect(O.setLap(plain, "b", 300, dur)).toBe(plain);
    const locked = { ...lapped(), tracks: lapped().tracks.map((k) => ({ ...k, locked: true })) };
    expect(O.setLap(locked, "b", 0, dur)).toBe(locked);
  });
});

describe("定接點的交叉淡化", () => {
  it("記在後面那一段，連同當時接在哪裡", () => {
    const t = O.setXfade(three(), "b", 400.4);
    expect(t.tracks[0].clips[1].xfade).toEqual({ src: "m", out: 1000, in: 2000, ms: 400 });
    expect(t.tracks[0].clips[0].xfade).toBeUndefined();
  });
  it("null 是拿掉", () => {
    expect(O.setXfade(O.setXfade(three(), "b", 400), "b", null).tracks[0].clips[1]).not.toHaveProperty("xfade");
  });
  it("沒變、前面沒有片段、找不到：回同一個物件，不多一筆復原", () => {
    const t = O.setXfade(three(), "b", 400);
    expect(O.setXfade(t, "b", 400)).toBe(t);
    expect(O.setXfade(t, "d", null)).toBe(t);
    expect(O.setXfade(t, "a", 400)).toBe(t);
    expect(O.setXfade(t, "nope", 400)).toBe(t);
  });
  it("前一段後來又被切一刀：靠接點的那一半換了 id，交叉淡化還在", () => {
    const t = O.splitAt(O.setXfade(three(), "b", 400), 200, ["a"]);
    const [, a2, b] = t.tracks[0].clips;
    expect(a2.id).not.toBe("a");
    expect(seamOf(a2, b, () => D)).toMatchObject({ fadeMs: 400, own: true });
  });
  it("前一段修剪過，再定一次會記新的位置", () => {
    const t = O.setXfade(three(), "b", 400);
    const cut: Timeline = { ...t, tracks: t.tracks.map((k, i) => (i ? k : { ...k, clips: k.clips.map((x) => (x.id === "a" ? { ...x, outMs: 900 } : x.id === "b" ? { ...x, startMs: 900 } : x.id === "d" ? { ...x, startMs: 1900 } : x)) })) };
    expect(O.setXfade(cut, "b", 400).tracks[0].clips[1].xfade).toEqual({ src: "m", out: 900, in: 2000, ms: 400 });
  });
});
