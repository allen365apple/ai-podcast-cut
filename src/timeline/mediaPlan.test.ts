// 最後更新：2026-12-30 14:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：指著那一區空的一格就是多開一軌；錄音區原音量，音效配樂區變小聲
import { beforeEach, describe, expect, it, vi } from "vitest";

const info = vi.fn();
vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: (m: string) => info(m), success: vi.fn(), undo: vi.fn() } }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { timelineOf } from "../tracks/current";
import type { Timeline } from "../tracks/model";
import * as ops from "../tracks/ops";
import * as T from "./actions";
import { layoutRows, snapPoints } from "./geometry";
import { aimMedia, planMedia, type MediaAimed } from "./mediaPlan";

const M = "m";

/** 把一個檔案放進時間軸並存起來，跟從媒體清單拖進來走同一條路。 */
function placeMedia(id: string, ms: number, track: string | null): void {
  const tl = timelineOf(M);
  const placed = planMedia(tl, { id, ms: id === "bgm" ? 30_000 : 2000 }, ms, track);
  if (placed) T.commitMedia(tl, placed);
}
const media = (id: string, duration_ms: number | null) => ({ id, name: id, path: `/${id}`, probe: duration_ms === null ? null : { duration_ms } });
const DING = { id: "ding", ms: 2000 };
const BGM = { id: "bgm", ms: 30_000 };
const show = (tl: Timeline) => tl.tracks.map((t) => t.clips.map((c) => `${c.mediaId}:${c.inMs}-${c.outMs}@${c.startMs}`).join(" "));
const rows = () => show(timelineOf(M));
const undos = () => useEdits.getState().past.length;
const track = (i: number) => timelineOf(M).tracks[i].id;

/** 滑鼠在第 row 條軌、哪一區空的那一格（null = 時間尺）的 ms 這裡。一毫秒 0.01 px，磁吸 7 px = 700 毫秒。 */
function over(item: { id: string; ms: number }, row: number | "voice" | "audio" | null, ms: number, { snap = false, fresh = "new" } = {}): MediaAimed {
  const tl = timelineOf(M);
  const { rows: list, slots } = layoutRows(tl.tracks, 300, {}, undefined, fresh);
  const spot = typeof row === "string" ? slots[row]! : row === null ? null : (list[row] ?? slots.audio!);
  const rowY = spot && spot.top + spot.h / 2;
  return aimMedia({ tl, rows: list, slots, item, out: ms, rowY, snaps: snap ? snapPoints(tl, () => false, []) : [], tolMs: 700, fresh });
}

/** 放開：存起來的跟預覽一模一樣、選起來、一次復原就回來。 */
function drop(to: MediaAimed) {
  const before = timelineOf(M);
  const n = undos();
  const placed = to.placed!;
  expect(T.commitMedia(before, placed)).toBe(true);
  const after = timelineOf(M);
  expect(after).toEqual(placed.tl);
  expect(after.tracks[to.row].clips.find((c) => c.id === placed.clip)).toMatchObject({ startMs: to.startMs });
  expect(useTimeline.getState().clips).toEqual([placed.clip]);
  expect(undos()).toBe(n + 1);
  useEdits.getState().undo();
  expect(show(timelineOf(M))).toEqual(show(before));
  useEdits.getState().redo();
  expect(timelineOf(M)).toEqual(after);
}

beforeEach(() => {
  info.mockClear();
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, past: [], future: [] });
  useProject.setState({ activeMediaId: M, media: [media(M, 60_000), media("bgm", 30_000), media("ding", 2000), media("raw", null)] as never });
  useTimeline.getState().clearSelection();
});

describe("拖媒體進時間軸：預覽在哪裡，放開就在哪裡", () => {
  it("主軌：插進去，後面讓開，底下的音效跟著走", () => {
    placeMedia("ding", 40_000, track(1));
    const to = over(DING, 0, 10_000);
    expect(to).toMatchObject({ row: 0, startMs: 10_000, lenMs: 2000 });
    expect(show(to.placed!.tl)).toEqual(["m:0-10000@0 ding:0-2000@10000 m:10000-60000@12000", "ding:0-2000@42000"]);
    drop(to);
  });

  it("主軌結尾後面：會靠上去，預覽畫在真正的位置", () => {
    const to = over(DING, 0, 75_000);
    expect(to).toMatchObject({ row: 0, startMs: 60_000 });
    drop(to);
  });

  it("空的音軌：就放在指著的那一條", () => {
    T.addTrack();
    T.setTrack(track(2), { name: "音效" }, "改名");
    for (const [item, row] of [[DING, 1], [DING, 2], [BGM, 1], [BGM, 2]] as const) {
      const to = over(item, row, 5000);
      expect(to).toMatchObject({ pointed: row, row, startMs: 5000, lenMs: item.ms });
      expect(to.placed!.tl.tracks).toHaveLength(3);
      drop(to);
      useEdits.getState().undo();
    }
  });

  it("指到的地方被佔住：預覽畫在真正會去的那一條，是新的就多一條", () => {
    drop(over(DING, 1, 5000));
    const to = over(DING, 1, 6000);
    expect(to).toMatchObject({ pointed: 1, row: 2, startMs: 6000 });
    expect(to.placed!.tl.tracks[2].id).toBe("new");
    drop(to);
    // 同類的軌道有空位就用它，不再多開
    expect(over(DING, 1, 9000).row).toBe(1);
    expect(over(DING, 1, 4000).row).toBe(2);
    expect(over(DING, 1, 4500, { fresh: "new2" }).row).toBe(3);
    placeMedia("ding", 20_000, track(1));
    expect(over(DING, 1, 21_000)).toMatchObject({ pointed: 1, row: 2 });
  });

  it("鎖住的音軌：去別條；鎖住的主軌：放不上去", () => {
    T.setTrack(track(1), { locked: true }, "鎖住");
    const to = over(DING, 1, 5000);
    expect(to).toMatchObject({ pointed: 1, row: 2 });
    expect(to.placed!.tl.tracks[1].clips).toEqual([]);
    drop(to);
    T.setTrack(track(0), { locked: true }, "鎖住");
    expect(over(DING, 0, 5000)).toMatchObject({ placed: null, row: 0, startMs: 5000, lenMs: 2000 });
  });

  it("最下面的下面：多開一條，拖的時候一路是同一條", () => {
    const [a, b] = [over(BGM, 2, 1000), over(BGM, 2, 3000)];
    expect([a.row, b.row]).toEqual([2, 2]);
    expect(a.placed!.tl.tracks[2].id).toBe(b.placed!.tl.tracks[2].id);
    expect(b.placed!.tl.tracks[2]).toMatchObject({ name: "配樂", duck: true });
    drop(b);
  });

  it("在時間尺上：自己找一條", () => {
    const to = over(DING, null, 5000);
    expect(to).toMatchObject({ pointed: -1, row: 1, startMs: 5000 });
    drop(to);
  });

  it("錄音區空的那一格：多開一條錄音軌，原音量、不加淡化", () => {
    const to = over(BGM, "voice", 5000);
    expect(to).toMatchObject({ pointed: -1, row: 1, startMs: 5000 });
    expect(to.placed!.tl.tracks.map((x) => x.kind)).toEqual(["main", "voice", "audio"]);
    expect(to.placed!.tl.tracks[1]).toMatchObject({ id: "new" });
    expect(to.placed!.tl.tracks[1].duck).toBeUndefined();
    const c = to.placed!.tl.tracks[1].clips[0];
    expect([c.gainDb, c.fadeInMs, c.fadeOutMs]).toEqual([undefined, undefined, undefined]);
    drop(to);
    expect(over(DING, "voice", 40_000, { fresh: "new3" })).toMatchObject({ row: 2 });
    expect(over(DING, 1, 40_000)).toMatchObject({ row: 1 });
    // 指著的錄音軌那裡沒位子：還是留在錄音區
    const full = over(DING, 1, 6000, { fresh: "new2" });
    expect(full).toMatchObject({ pointed: 1, row: 2 });
    expect(full.placed!.tl.tracks.map((x) => x.kind)).toEqual(["main", "voice", "voice", "audio"]);
    drop(full);
  });

  it("音效配樂區空的那一格：多開一條，照那一區的樣子", () => {
    const to = over(BGM, "audio", 5000);
    expect(to).toMatchObject({ pointed: 2, row: 2 });
    expect(to.placed!.tl.tracks[2]).toMatchObject({ id: "new", kind: "audio", name: "配樂", duck: true, clips: [{ gainDb: -18, fadeInMs: 2000, fadeOutMs: 2000 }] });
    drop(to);
    // 已經有東西的音軌也一樣會先調小聲
    expect(over(DING, 2, 40_000).placed!.tl.tracks[2].clips[1]).toMatchObject({ gainDb: -6 });
  });

  it("磁吸：開頭或結尾吸到邊緣；關著就不吸", () => {
    placeMedia("ding", 20_000, track(1));
    expect(over(DING, 1, 22_300, { snap: true })).toMatchObject({ row: 1, startMs: 22_000, snapMs: 22_000 });
    expect(over(DING, 1, 17_600, { snap: true })).toMatchObject({ row: 1, startMs: 18_000, snapMs: 20_000 });
    expect(over(DING, 1, 22_300)).toMatchObject({ row: 1, startMs: 22_300, snapMs: null });
    // 開頭往前拖過頭：貼在 0
    expect(over(DING, 1, -900)).toMatchObject({ startMs: 0 });
    drop(over(DING, 1, 22_300, { snap: true }));
  });

  it("插進主軌只看開頭：結尾後面的會讓開，吸過去沒有意義", () => {
    useEdits.getState().commit(M, "切", { timeline: ops.splitAt(timelineOf(M), 10_000, [timelineOf(M).tracks[0].clips[0].id]) });
    expect(over(DING, 0, 8300, { snap: true })).toMatchObject({ startMs: 8300, snapMs: null });
    expect(over(DING, 0, 10_400, { snap: true })).toMatchObject({ startMs: 10_000, snapMs: 10_000 });
  });

  it("主軌自動接合關著：跟拖片段一樣蓋掉底下那一塊，預覽看得到", () => {
    T.toggleAutoJoin();
    const to = over(DING, 0, 10_000);
    expect(show(to.placed!.tl)[0]).toBe("m:0-10000@0 ding:0-2000@10000 m:12000-60000@12000");
    drop(to);
  });

  it("沒有放開（取消）：時間軸、選取、復原都沒動", () => {
    const [tl, was] = [timelineOf(M), rows()];
    for (const row of [null, 0, 1, 2]) over(BGM, row, 5000, { snap: true });
    expect(timelineOf(M)).toBe(tl);
    expect(rows()).toEqual(was);
    expect(undos()).toBe(0);
    expect(useTimeline.getState().clips).toEqual([]);
  });

  it("還沒讀出多長：放不上去，也不會壞", () => {
    expect(over({ id: "raw", ms: 0 }, 1, 5000)).toMatchObject({ placed: null, lenMs: 0 });
  });

  it("算好之後時間軸被別的動作改了：不會把那個改動蓋掉", () => {
    const base = timelineOf(M);
    const to = over(DING, 1, 5000);
    T.addTrack();
    expect(T.commitMedia(base, to.placed!)).toBe(false);
    expect(timelineOf(M).tracks).toHaveLength(3);
  });
});
