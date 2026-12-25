// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：指令改接多軌時間軸
import { FileInput } from "lucide-react";
import { api, errMessage } from "../api";
import { AUDIO_EXTENSIONS } from "../brand";
import { t } from "../i18n";
import { useProject } from "../store/project";
import { activeRange } from "../store/timeline";
import { placeAudio } from "../timeline/actions";
import { pickOpenFile, toast } from "../ui";
import { activeId, needsSelection } from "./guards";
import type { Command } from "./types";
import { withUndoToast } from "./undoToast";

/** 音效的頭尾淡化：短到聽不出來，只是不要「喀」一聲。 */
const EDGE_MS = 10;

/** 把一個音檔放進選取的位置（音效軌），最長放到選取的結尾。 */
export async function importIntoSelection(path?: string): Promise<void> {
  const mainId = activeId();
  const sel = activeRange();
  if (!mainId || !sel) return;
  const p = path ?? (await pickOpenFile([{ name: t("音訊"), extensions: AUDIO_EXTENSIONS }]));
  if (!p) return;
  let mediaId: string;
  try {
    mediaId = await useProject.getState().openMedia(p, { activate: false });
  } catch (e) {
    toast.error(errMessage(e));
    return;
  }
  const probed = useProject.getState().media.find((m) => m.id === mediaId)?.probe?.duration_ms;
  const fileMs = Math.floor(probed || (await api.mediaProbe(p).then((x) => x.duration_ms).catch(() => 0)));
  const slotMs = sel.endMs - sel.startMs;
  const useMs = Math.round(Math.min(fileMs || slotMs, slotMs));
  await withUndoToast(
    fileMs > slotMs + 1 ? t("已放進選取的位置（素材比選取長，只放前 {s} 秒）", { s: (useMs / 1000).toFixed(1) }) : t("已放進選取的位置"),
    () => placeAudio(mainId, { mediaId, inMs: 0, outMs: useMs, startMs: Math.round(sel.startMs), fadeInMs: EDGE_MS, fadeOutMs: EDGE_MS }, { name: t("音效") }),
  );
}

export const CLIP_COMMANDS: Command[] = [
  {
    id: "edit.importIntoSelection",
    title: "把音檔放進選取區間…",
    group: "edit",
    section: "選取",
    icon: FileInput,
    surfaces: ["menu", "palette", "context"],
    keywords: ["import", "insert", "place", "clip", "sfx"],
    enabled: needsSelection,
    run: () => void importIntoSelection(),
  },
];
