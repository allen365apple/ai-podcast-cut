// 最後更新：2026-12-26 07:04（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：語音模型：列出、選用、選資料夾、預估時間
// 語音辨識的模型：電腦裡有哪些、會用哪一個。
import { create } from "zustand";
import { api, errMessage, type SpeechModel, type SpeechModels } from "../api";
import { pickDirectory, toast } from "../ui";
import { useSettings } from "./settings";

interface SpeechStore {
  models: SpeechModels | null;
  /** 辨識程式裝好了沒；null = 還沒查。 */
  ready: boolean | null;
  refresh: () => Promise<void>;
  /** 換一個模型。還沒下載的也可以選，按下辨識時才下載。 */
  choose: (m: SpeechModel) => Promise<void>;
  /** 自己指定模型資料夾。 */
  pickFolder: () => Promise<void>;
}

export const useSpeech = create<SpeechStore>((set, get) => ({
  models: null,
  ready: null,
  refresh: async () => {
    const [models, ready] = await Promise.all([api.speechModels().catch(() => null), api.speechReady().catch(() => null)]);
    set((s) => ({ models: models ?? s.models, ready }));
  },
  choose: async (m) => {
    await useSettings.getState().save(m.known ? { asr_model: m.name } : { asr_model: "folder", asr_model_dir: m.path });
    await get().refresh();
  },
  pickFolder: async () => {
    const dir = await pickDirectory();
    if (!dir) return;
    try {
      const path = await api.speechCheckFolder(dir);
      await useSettings.getState().save({ asr_model: "folder", asr_model_dir: path });
      await get().refresh();
    } catch (e) {
      toast.error(errMessage(e));
    }
  },
}));

export function activeModel(m: SpeechModels | null): SpeechModel | null {
  return m?.rows[m.active] ?? null;
}

/** MB → 「3.1 GB」「487 MB」。 */
export function sizeText(mb: number): string {
  return mb < 1000 ? `${Math.round(mb)} MB` : `${(mb / 1000).toFixed(1)} GB`;
}

/** 一小時的錄音大約要幾分鐘（Mac 的 GPU 實測；medium 是照大小估的）。 */
const MINUTES_PER_HOUR: Record<string, number> = { small: 4, medium: 8, "large-v3-turbo": 5, "large-v3": 12 };

export function estimateTranscribeMs(durationMs: number, model: string | undefined): number {
  const ms = (durationMs / 60) * (MINUTES_PER_HOUR[model ?? ""] ?? 12);
  return Math.max(30_000, Math.ceil(ms / 30_000) * 30_000);
}
