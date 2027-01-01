// 最後更新：2027-01-02 04:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：把線索合起來，猜新加的檔要接在後面、前面，還是另一支麥克風、分開放
import type { bySession, Side } from "./clues";

export type Where = Side | "mic" | "apart";

export interface Clues {
  session: ReturnType<typeof bySession>;
  /** 前一檔剛存好，後一檔就建立。複製過的檔也會這樣，所以只拿來加分。 */
  times: Side | null;
  seam: Side | null;
  name: Side | "mic" | null;
  sameLength: boolean;
  /** 從頭到尾同時起伏（兩支麥克風錄同一場）；沒查是 null。 */
  together: boolean | null;
  /** 兩邊各自有沒有分軌。 */
  aStems: boolean;
  bStems: boolean;
  aMs: number;
  bMs: number;
}

export interface Guess {
  pick: Where;
  /** 檔頭寫得清清楚楚，不用問。 */
  sure: boolean;
  /** 有線索，不是隨便挑的。 */
  hint: boolean;
  /** 依畫面上的順序。 */
  options: Where[];
  /** 同一場中間少了第幾段。 */
  missing: number[];
  /** 同一場，但那一段已經在裡面了（或夾在接好的中間）。 */
  inside: boolean;
}

/** 這麼長的才像是一段錄音；短的多半是音效、補一句話。 */
export const LONG_MS = 180_000;

export function guess(c: Clues): Guess {
  // 有自己的分軌就是一整份錄音，不會是別人的一支麥克風
  const options: Where[] = ["after", "before", ...(c.sameLength && !c.bStems ? (["mic"] as const) : []), "apart"];
  const out = (pick: Where, x: Partial<Guess> = {}): Guess => ({ pick, sure: false, hint: true, options, missing: [], inside: false, ...x });
  const s = c.session;
  if (s && s !== "other") {
    if (s.at === "same") return out("apart", { inside: true });
    return out(s.at, { sure: !s.missing.length, missing: s.missing });
  }
  const score = { after: 0, before: 0 };
  // 短的檔（音效、補一句話）開頭結尾常常只有底噪，接什麼都像對的：光靠接點不算數
  if (c.seam) score[c.seam] += Math.min(c.aMs, c.bMs) >= LONG_MS ? 4 : 0.5;
  if (c.name === "after" || c.name === "before") score[c.name] += 2;
  if (c.times) score[c.times] += 1;
  const best = score.before > score.after ? "before" : "after";
  const mic = options.includes("mic") ? (c.together ? 6 : 0) + (c.name === "mic" ? 1.5 : 0) : 0;
  if (mic > score[best]) return out("mic");
  if (score[best] >= 2) return out(best);
  if (c.aStems && c.bStems) return out(best);
  if (Math.min(c.aMs, c.bMs) >= LONG_MS && c.name !== "mic") return out(best, { hint: false });
  return out("apart", { hint: false });
}
