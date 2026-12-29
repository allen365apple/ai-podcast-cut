// 最後更新：2026-12-25 21:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：匯入逐字稿：對齊腳本的字幕解析與輸出形狀
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { normalizeTranscript, type ServerTranscript } from "../src/analysis/normalize";

const PY = process.platform === "win32" ? "python" : "python3";
function hasPython(): boolean {
  try {
    execFileSync(PY, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** 只用標準函式庫跑腳本裡的純函式，不需要 faster-whisper。 */
function py<T>(code: string): T {
  const out = execFileSync(PY, ["-B", "-c", `import sys, json; sys.path.insert(0, "src-tauri/src"); import align_transcript as A\n${code}`], {
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  return JSON.parse(out) as T;
}

describe.skipIf(!hasPython())("匯入逐字稿", () => {
  it("讀得懂 SRT 與 VTT（CRLF、標籤、多行、沒有小時）", () => {
    const srt = "1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>第一行</i>\r\n第二行\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\nA &amp; B\r\n";
    const vtt = "WEBVTT\n\n00:02.000 --> 00:03.250 align:start\n哈囉\n";
    expect(py(`print(json.dumps([A.parse_cues(${JSON.stringify(srt)}), A.parse_cues(${JSON.stringify(vtt)})]))`)).toEqual([
      [{ s: 1.5, e: 3, text: "第一行 第二行" }, { s: 3600, e: 3601, text: "A & B" }],
      [{ s: 2, e: 3.25, text: "哈囉" }],
    ]);
  });

  it("對齊結果拆回每一句；離字幕太遠或文字對不上就退回平均分配", () => {
    const r = py<{ bad: number; bad2: number; w: [string, number, number][][] }>(`
c=[{"s":10,"e":11,"text":"你好"},{"s":11,"e":12,"text":"世界"}]
al=[{"word":"你","start":0.1,"end":0.4},{"word":"好世","start":0.4,"end":1.2},{"word":"界","start":9.0,"end":9.5}]
bad=A.split_by_cue(c,al,10.0); w=[x["w"] for x in c]
print(json.dumps({"bad":bad,"w":w,"bad2":A.split_by_cue(c,al[:1],10.0)}))`);
    expect(r.bad).toBe(1);
    expect(r.w[0].map((x) => x[0])).toEqual(["你", "好"]);
    expect(r.w[1]).toEqual([["世", 11, 11.5], ["界", 11.5, 12]]);
    expect(r.bad2).toBe(2);
  });

  it("輸出能直接餵給 normalizeTranscript，文字一字不差", () => {
    const doc = py<ServerTranscript>(`
c=[{"s":1,"e":2,"text":"陶陶","w":[["陶",1.0,1.5],["陶",1.5,2.0]]},{"s":2,"e":3,"text":"好","w":[["好",2.0,3.0]]}]
print(json.dumps(A.to_doc(c, 5.0)))`);
    const tr = normalizeTranscript(doc);
    expect(tr.words.map((w) => w.text).join("")).toBe("陶陶好");
    // 沒標點、沒停頓也照字幕分句
    expect(tr.sentences.map((s) => s.wordIds.length)).toEqual([2, 1]);
    expect(tr.durationMs).toBe(5000);
    expect(tr.words.every((w) => w.prob === 1)).toBe(true);
  });
});
