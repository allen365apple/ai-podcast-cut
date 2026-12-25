// 最後更新：2026-12-26 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：把使用者塗的章節和 AI 分的內容合在一起給畫面用
// 畫面上的章節：使用者塗的顏色加上 AI 分的內容。面板與時間軸看同一份。
import { useMemo } from "react";
import { applySections, transcriptKey, type Outline, type ShownPart } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import type { Section } from "../tracks/sections";
import { useEdits } from "./edits";
import { useOutline } from "./outline";
import { useTranscript } from "./transcript";

const NO_SECTIONS: Section[] = [];
const NO_PARTS: ShownPart[] = [];

export function useChapters(mediaId: string | null): { transcript: Transcript | null; outline: Outline | null; sections: Section[]; parts: ShownPart[] } {
  const transcript = useTranscript((s) => (mediaId ? (s.byMedia[mediaId] ?? null) : null));
  const stored = useOutline((s) => (mediaId ? (s.byMedia[mediaId] ?? null) : null));
  const sections = useEdits((s) => (mediaId ? (s.sections[mediaId] ?? NO_SECTIONS) : NO_SECTIONS));
  const outline = stored && transcript && stored.transcript === transcriptKey(transcript) ? stored : null;
  const parts = useMemo(() => (transcript ? applySections(outline, sections, transcript) : NO_PARTS), [outline, sections, transcript]);
  return { transcript, outline, sections, parts };
}
