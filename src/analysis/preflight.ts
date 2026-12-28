// 最後更新：2026-12-28 12:58（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：音量落差改用 dB 說
// 輸出前的檢查：按下輸出之前就看得出來的問題。只講看得到的事實，除了整集是空的以外都不擋。
import type { QcSummary } from "./audioQc";

export type PreflightSeverity = "blocker" | "warning" | "note";

/** UI 可以接的下一步。純函式不知道要怎麼做，只說「該去哪」。 */
export type PreflightAction = "listen";

export interface PreflightFinding {
  id: string;
  severity: PreflightSeverity;
  /** 一行講完的事實。 */
  title: string;
  /** 為什麼要在意。 */
  detail?: string;
  action?: PreflightAction;
  /** action = "listen" 時要跳到的來源時間。 */
  atMs?: number;
}

export interface PreflightContext {
  /** 來源、成品長度（ms）。 */
  srcMs: number;
  outMs: number;
  /** 有幾條配樂軌疊在人聲上、又沒開「說話時變小聲」。 */
  loudMusic: number;
  /**
   * 聲音體檢（analysis/audioQc.ts）。逐字稿看不出來的那些毛病。
   *
   * 沒有本機分析時是 undefined —— 那跟「掃過了、很乾淨」是兩回事，
   * 所以不能用零值代替，不然會變成「沒檢查」被講成「沒問題」。
   */
  qc?: QcSummary;
  /** 各挑一個代表位置，讓使用者點下去直接聽（來源時間）。 */
  qcAt?: { clipping?: number; levelJump?: number; deadAir?: number };
}

/** 剪掉超過這個比例就提一下 —— 只是事實，不是判斷。 */
export const CUT_RATIO_NOTE = 0.3;

/**
 * 比例的浮點容差。`1 - (src * 0.7) / src` 會算出 0.30000000000000004，
 * 剛好剪掉三成的專案就會被提醒一次 —— 使用者看到的是「門檻明明沒過卻跳出來」。
 */
const RATIO_EPS = 1e-9;

/**
 * 跑一遍檢查。回傳的順序就是畫面上的順序：擋下的、警告、提醒。
 * 同一級之內依「使用者多可能想處理它」排。
 */
export function preflight(ctx: PreflightContext): PreflightFinding[] {
  const out: PreflightFinding[] = [];

  if (ctx.outMs <= 0) out.push({ id: "empty", severity: "blocker", title: "成品長度是 0", detail: "所有東西都被剪掉了。" });
  if (ctx.loudMusic > 0)
    out.push({
      id: "duck",
      severity: "note",
      title: `${ctx.loudMusic} 條配樂軌沒有在說話時變小聲`,
      detail: "音樂會一直跟人聲一樣大。可以在軌道左邊打開「說話時變小聲」。",
    });
  // --- 聲音本身（逐字稿看不出來的） ---
  const qc = ctx.qc;
  if (qc) {
    if (qc.clipping > 0) {
      out.push({
        id: "qc-clipping",
        severity: "warning",
        title: `${qc.clipping} 處波形打到滿刻度（共 ${Math.round(qc.clippingMs)} ms）`,
        // 只講量到的事實：桶化過的峰值資料證明不了「確定削波」，但打到頂就是打到頂。
        detail: "前級或錄音介面開太大時會這樣，聽起來是破音。降噪救不回來，通常要請對方重錄那一段或接受它。",
        action: "listen",
        atMs: ctx.qcAt?.clipping,
      });
    }
    if (qc.levelJumps > 0) {
      out.push({
        id: "qc-jump",
        severity: "warning",
        title: `${qc.levelJumps} 處音量突然變化（最多差 ${Math.round(Math.abs(qc.maxJumpLu))} dB）`,
        detail: "麥克風被撞到、有人換了位置，或某一段被單獨調過。輸出的響度正規化是整集一個增益，救不了段落之間的落差。",
        action: "listen",
        atMs: ctx.qcAt?.levelJump,
      });
    }
    if (Math.abs(qc.dcPercent) > 0) {
      out.push({
        id: "qc-dc",
        severity: "note",
        title: `直流偏移約 ${Math.abs(qc.dcPercent).toFixed(1)}%`,
        detail: "波形的中線不在零。聽不出來，但會吃掉動態餘裕、讓剪接點容易爆音。打開「聲音」面板的降噪就會一起處理掉。",
      });
    }
    if (qc.deadAir > 0) {
      out.push({
        id: "qc-dead-air",
        severity: "note",
        title: `成品裡有 ${qc.deadAir} 段長空白（最長 ${(qc.longestDeadAirMs / 1000).toFixed(1)} 秒）`,
        detail: "剪完之後還留著的無聲段落。",
        action: "listen",
        atMs: ctx.qcAt?.deadAir,
      });
    }
  }

  // 剪下貼上會讓成品比來源**還長**，這時候 ratio 是負的、這條就不會觸發 —— 那是對的。
  // 不要「修」成 Math.abs：那會把「多了 7%」講成「剪掉了 7%」，剛好講反。
  const ratio = ctx.srcMs > 0 ? 1 - ctx.outMs / ctx.srcMs : 0;
  if (ratio > CUT_RATIO_NOTE + RATIO_EPS) {
    out.push({
      id: "cut-ratio",
      severity: "note",
      title: `剪掉了 ${Math.round(ratio * 100)}%`,
    });
  }

  return out;
}

/** 有沒有會擋住輸出的問題。 */
export function hasBlocker(findings: PreflightFinding[]): boolean {
  return findings.some((f) => f.severity === "blocker");
}

