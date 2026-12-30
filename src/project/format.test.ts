// 最後更新：2026-12-30 13:58（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：沒有主要錄音的專案讀回來還是沒有
import { describe, expect, it } from "vitest";
import { buildProjectFile, cleanName, defaultProjectFileName, fileSafe, NAME_MAX, parseProjectFile, ProjectFormatError } from "./format";

const snap = {
  media: [{ id: "m1", path: "D:\\pod\\ep1.mp3", name: "ep1.mp3", fingerprint: "abc", probe: null }],
  activeMediaId: "m1",
  settings: { aggressiveness: 60, targetLufs: -16 },
  analysis: {},
};

describe("project format", () => {
  it("round-trips", () => {
    const f = buildProjectFile(snap, { name: "AI Podcast Cut", version: "0.1.0" }, null, new Date("2026-09-04T00:00:00Z"));
    const back = parseProjectFile(JSON.parse(JSON.stringify(f)));
    expect(back.media[0].path).toBe("D:\\pod\\ep1.mp3");
    expect(back.settings.aggressiveness).toBe(60);
    expect(back.createdAt).toBe("2026-09-04T00:00:00.000Z");
  });

  it("keeps createdAt from previous file", () => {
    const f = buildProjectFile(snap, { name: "x", version: "0" }, { createdAt: "2020-01-01T00:00:00.000Z" });
    expect(f.createdAt).toBe("2020-01-01T00:00:00.000Z");
  });

  it("rejects wrong versions and shapes", () => {
    expect(() => parseProjectFile({ schemaVersion: 2, media: [] })).toThrow(ProjectFormatError);
    expect(() => parseProjectFile("nope")).toThrow(ProjectFormatError);
    expect(() => parseProjectFile({ schemaVersion: 1 })).toThrow(ProjectFormatError);
  });

  it("clamps settings and tolerates missing fields", () => {
    const p = parseProjectFile({ schemaVersion: 1, media: [{ id: "a", path: "/x/y.wav" }], settings: { aggressiveness: 500 } });
    expect(p.media[0].name).toBe("y.wav");
    expect(p.settings.aggressiveness).toBe(100);
    expect(p.settings.targetLufs).toBe(-16);
    expect(p.activeMediaId).toBe("a");
  });

  it("never serializes anything that looks like a secret", () => {
    const f = buildProjectFile(snap, { name: "x", version: "0" });
    const json = JSON.stringify(f).toLowerCase();
    for (const bad of ["api_key", "apikey", "x-api-key", "secret", "password", "token"]) {
      expect(json).not.toContain(bad);
    }
  });

  it("derives default file name", () => {
    expect(defaultProjectFileName("ep1.mp3")).toBe("ep1.aicut.json");
    expect(defaultProjectFileName(null)).toBe("untitled.aicut.json");
  });

  it("專案名稱：有取就用它當檔名，不能用的符號換掉", () => {
    expect(defaultProjectFileName("ep1.mp3", "第 3 集 訪談")).toBe("第 3 集 訪談.aicut.json");
    expect(defaultProjectFileName("ep1.mp3", "v1.2 final")).toBe("v1.2 final.aicut.json");
    expect(defaultProjectFileName("ep1.mp3", "  ")).toBe("ep1.aicut.json");
    expect(fileSafe('a/b\\c:d*e?f"g<h>i|j')).toBe("a b c d e f g h i j");
    expect(fileSafe(" ..name.. ")).toBe("name");
    expect(fileSafe("///")).toBeNull();
  });

  it("專案名稱存得進去、讀得回來", () => {
    const f = buildProjectFile({ ...snap, name: "  第 3 集\n訪談  " }, { name: "x", version: "0" });
    expect(f.name).toBe("第 3 集 訪談");
    expect(parseProjectFile(JSON.parse(JSON.stringify(f))).name).toBe("第 3 集 訪談");
  });

  it("主要錄音被拿掉的專案：讀回來還是沒有，不自己挑一個", () => {
    const f = buildProjectFile({ ...snap, activeMediaId: null }, { name: "x", version: "1" });
    expect(parseProjectFile(JSON.parse(JSON.stringify(f))).activeMediaId).toBeNull();
  });
  it("沒取名、舊的專案檔：沒有 name 這一欄", () => {
    const f = buildProjectFile(snap, { name: "x", version: "0" });
    expect("name" in f).toBe(false);
    expect("name" in buildProjectFile({ ...snap, name: " " }, { name: "x", version: "0" })).toBe(false);
    expect(parseProjectFile(JSON.parse(JSON.stringify(f))).name).toBeUndefined();
    expect(parseProjectFile({ ...JSON.parse(JSON.stringify(f)), name: 42 }).name).toBeUndefined();
  });

  it("專案名稱太長會截短", () => {
    expect(cleanName("字".repeat(200))).toHaveLength(NAME_MAX);
    expect(cleanName("")).toBeNull();
    expect(cleanName(undefined)).toBeNull();
  });
});
