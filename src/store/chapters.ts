// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節面板可以看照顏色的或 AI 自己分的；時間軸一律用照顏色的
// 畫面上的章節：使用者塗的顏色加上 AI 分的內容。面板與時間軸看同一份。
import { useMemo } from "react";
import { applySections, transcriptKey, type Outline, type ShownPart } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import type { Section } from "../tracks/sections";
import { useEdits } from "./edits";
import { useOutline, type OutlineView } from "./outline";
import { useTranscript } from "./transcript";

const NO_SECTIONS: Section[] = [];
const NO_PARTS: ShownPart[] = [];

export interface Chapters {
  transcript: Transcript | null;
  /** 現在看的那一種用的是哪一份分析；還沒分過是 null。 */
  outline: Outline | null;
  sections: Section[];
  /** 章節面板列的：照顏色，或 AI 自己分的。 */
  parts: ShownPart[];
  /** 照顏色的那一份（時間軸的章節條一律用這份，跟面板看哪一種無關）。 */
  byColor: ShownPart[];
  /** 沒塗顏色就只有 AI 自己分的。 */
  view: OutlineView;
}

export function useChapters(mediaId: string | null): Chapters {
  const transcript = useTranscript((s) => (mediaId ? (s.byMedia[mediaId] ?? null) : null));
  const stored = useOutline((s) => (mediaId ? (s.byMedia[mediaId] ?? null) : null));
  const kept = useOutline((s) => (mediaId ? (s.free[mediaId] ?? null) : null));
  const wanted = useOutline((s) => (mediaId ? s.view[mediaId] : undefined)) ?? "color";
  const sections = useEdits((s) => (mediaId ? (s.sections[mediaId] ?? NO_SECTIONS) : NO_SECTIONS));
  const ok = (o: Outline | null) => (o && transcript && o.transcript === transcriptKey(transcript) ? o : null);
  const main = ok(stored);
  // AI 自己分的：另外留著的那份；沒有的話，主要那份如果本來就沒看顏色也算
  const free = ok(kept) ?? (main && !main.basis ? main : null);
  const byColor = useMemo(() => (transcript ? applySections(main, sections, transcript) : NO_PARTS), [main, sections, transcript]);
  if (!sections.length) {
    const only = main ?? free;
    return { transcript, outline: only, sections, parts: only?.parts ?? NO_PARTS, byColor, view: "free" };
  }
  if (wanted === "free") return { transcript, outline: free, sections, parts: free?.parts ?? NO_PARTS, byColor, view: "free" };
  return { transcript, outline: main, sections, parts: byColor, byColor, view: "color" };
}
