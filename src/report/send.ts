// 最後更新：2026-12-29 20:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：送出回報、查 GitHub 上處理到哪了
import { useState } from "react";
import { api, errMessage } from "../api";
import { t } from "../i18n";
import { OUTCOME_TEXT } from "../journal/share";
import { machine, type Kind, type ReportState } from "./compose";

const NAME_KEY = "aicut:report-name";

/** 回報的人的稱呼，填過一次就記著。 */
export function useReporter(): [string, (v: string) => void] {
  const [name, set] = useState(() => {
    try {
      return localStorage.getItem(NAME_KEY) ?? "";
    } catch {
      return "";
    }
  });
  return [
    name,
    (v) => {
      set(v);
      try {
        localStorage.setItem(NAME_KEY, v.trim());
      } catch {
        /* 記不住就下次再填 */
      }
    },
  ];
}

export const thisMachine = () => ({ version: `${__APP_VERSION__}（${__APP_COMMIT__}）`, machine: machine(navigator.userAgent) });

/** 送出。成功回開成第幾號（收件口沒講就是 0）；失敗回原因。 */
export async function sendReport(kind: Kind, title: string, body: string): Promise<{ number: number } | { why: string }> {
  try {
    const r = await api.reportSend(kind, title, body);
    if (r.result === "ok") return { number: r.number ?? 0 };
    return { why: t(r.result === "full" ? "今天的回報太多了，明天再送" : OUTCOME_TEXT[r.result]) };
  } catch (e) {
    const m = errMessage(e);
    return { why: /not found|report_send/i.test(m) ? t("這個功能要先換上新版的程式") : m };
  }
}

/** 同一則十分鐘內問過就不再問：GitHub 不登入一小時只給問 60 次。 */
const ASK_AGAIN_MS = 10 * 60_000;
const asked = new Map<number, number>();

/** 這一則在 GitHub 上處理到哪了；剛問過、問不到都回 null。 */
export async function stateOf(number: number): Promise<ReportState | null> {
  if (Date.now() - (asked.get(number) ?? 0) < ASK_AGAIN_MS) return null;
  asked.set(number, Date.now());
  return api.reportState(number).catch(() => null);
}
