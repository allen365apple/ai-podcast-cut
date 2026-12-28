// 最後更新：2026-12-28 18:40（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：自動調整不動限制器的上限
// 聲音面板的動作：改設定、自動調整。每一次拖曳是一筆復原。
import { api, errMessage } from "../api";
import { withUndoToast } from "../commands/undoToast";
import { t } from "../i18n";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { useSoundPanel } from "../store/soundPanel";
import { toast } from "../ui";
import { jobOf, levelOf } from "./live";
import { START, suggest, type SoundSpec } from "./spec";

let grab = 0;
/** 開始一次新的拖曳（或打字）：之後的修改算另一筆復原。 */
export const regrab = (): void => void grab++;

/** 改聲音設定。label 是復原時看到的名稱。 */
export function tune(label: string, change: (s: SoundSpec) => SoundSpec): void {
  const id = useProject.getState().activeMediaId;
  if (!id) return;
  const edits = useEdits.getState();
  edits.commit(id, label, { sound: change(edits.sounds[id] ?? START) }, false, `sound:${label}:${grab}`);
}

/** 改其中一塊。 */
export const tuneDenoise = (label: string, p: Partial<SoundSpec["denoise"]>): void => tune(label, (s) => ({ ...s, denoise: { ...s.denoise, ...p } }));
export const tuneComp = (label: string, p: Partial<SoundSpec["comp"]>): void => tune(label, (s) => ({ ...s, comp: { ...s.comp, ...p } }));
export const tuneBand = (i: number, p: Partial<SoundSpec["eq"]["bands"][number]>): void =>
  tune("EQ", (s) => ({ ...s, eq: { ...s.eq, bands: s.eq.bands.map((b, k) => (k === i ? { ...b, ...p } : b)) } }));

/** 全部拿掉，回到原本的聲音。 */
export function clearSound(): void {
  const id = useProject.getState().activeMediaId;
  if (id) useEdits.getState().commit(id, "拿掉聲音處理", { sound: null }, false);
}

/** 聽一遍整集，給一組設定。 */
export async function autoSound(): Promise<void> {
  const { activeMediaId: id, leveling } = useProject.getState();
  if (!id || useSound.getState().listening) return;
  useSoundPanel.getState().show("sound");
  useSound.setState({ listening: true });
  try {
    const heard = await api.soundListen(jobOf(id, { params: [], level: leveling ? levelOf(id) : [] }));
    if (!heard) toast.error(t("聽不到人聲，沒辦法自動調整"));
    else {
      regrab();
      if (useProject.getState().activeMediaId !== id) return;
      const apply = () => tune("自動調整聲音", (s) => ({ ...suggest(heard), ceilingDb: s.ceilingDb }));
      // 蓋掉手動調過的才講，而且一按就回得去；第一次用不必吵人
      if (useEdits.getState().sounds[id]) void withUndoToast(t("聲音換成自動的設定了"), apply);
      else apply();
    }
  } catch (e) {
    toast.error(errMessage(e));
  } finally {
    useSound.setState({ listening: false });
  }
}
