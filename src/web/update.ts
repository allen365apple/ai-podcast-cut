// 最後更新：2026-12-29 20:28（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：提示改用跟介面更新同一顆按鈕
// 發給夥伴的版本會去問 GitHub 有沒有新的一版（主程式做，見 src-tauri/src/update.rs）。
// 有的話跟介面有新版時用同一顆「有新版本，點此更新」；按了先把手上的修改存好，再請主程式換版。
// 換版時主程式會關掉重開，這一頁等它回來就自己重新整理。自己編的版本不會檢查。
import { api, errMessage } from "../api";
import { t } from "../i18n";
import { needsIdle } from "../commands/guards";
import { toast } from "../ui";
import { isWeb, useWebLink } from "./env";
import { settled } from "./window";

/** 下載加換版通常一分鐘內；這麼久還沒回來就當作沒成功。 */
const GIVE_UP_MS = 5 * 60 * 1000;

/** 下載並換上新的一版。`flush` = 把手上的修改寫進專案檔。 */
export async function applyUpdate(flush: () => Promise<void>): Promise<void> {
  if (useWebLink.getState().updating) return;
  if (!needsIdle().ok) return void toast.error(t("還有工作在跑，做完再更新"));
  if (!(await settled(flush))) return void toast.error(t("還沒存好，請再按一次"));
  const before = useWebLink.getState().boots;
  useWebLink.setState({ updating: true });
  // 主程式重開過 = 新版上來了：重新整理才會拿到新的介面
  const un = useWebLink.subscribe((s) => {
    if (s.state === "ok" && s.boots > before) location.reload();
  });
  const stop = (why: string) => {
    un();
    useWebLink.setState({ updating: false });
    toast.error(why);
  };
  try {
    await api.updateApply();
  } catch (e) {
    return stop(errMessage(e));
  }
  window.setTimeout(() => {
    if (useWebLink.getState().updating) stop(t("更新沒有完成，等一下再試一次"));
  }, GIVE_UP_MS);
}

let once = false;

/** 設定讀進來之後呼叫。整頁只問一次；桌面版不問。 */
export function checkForUpdate(): void {
  if (!isWeb() || once) return;
  once = true;
  void api
    .updateCheck()
    .then((s) => useWebLink.setState({ newer: s.newer }))
    .catch(() => {});
}
