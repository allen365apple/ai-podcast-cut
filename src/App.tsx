// 最後更新：2026-12-26 04:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉已經停用的功能
import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { errMessage } from "./api";
import { installCommands } from "./commands";
import * as A from "./commands/appActions";
import { installHotkeys } from "./hotkeys";
import { enrichAnalysis } from "./pipeline/persist";
import AudioPlayer from "./preview/AudioPlayer";
import DialogHost from "./shell/DialogHost";
import ProShell from "./shell/ProShell";
import { defaultAggressiveness, selectActiveMedia, useProject } from "./store/project";
import { useSettings } from "./store/settings";
import { useUi } from "./store/ui";
import { applyAppTheme, useTheme } from "./theme";
import { toast, UiHost } from "./ui";
import { TooltipHost } from "./ui/index";
import { installWebDrop } from "./web/drop";
import { isWeb } from "./web/env";
import { installWebSession, lastSession } from "./web/session";
import { restorePlayhead } from "./web/window";
import WebStatus from "./web/WebStatus";

let webSessionResumed = false;

/** 開場畫面至少待這麼久（毫秒）：能開始剪了就不要讓人等。 */
const SPLASH_MIN_MS = 0;
const SPLASH_FADE_MS = 300;

function hideBootSplash(): void {
  const el = document.getElementById("boot-splash");
  if (!el || el.classList.contains("done")) return; // StrictMode 會跑兩次
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const wait = reduced ? 0 : Math.max(0, SPLASH_MIN_MS - performance.now());
  window.setTimeout(() => {
    el.classList.add("done");
    window.setTimeout(() => el.remove(), SPLASH_FADE_MS);
  }, wait);
}

/**
 * App 根：啟動效果 + 選一個殼。所有「動作」在 commands/（指令註冊表），所有對話框在 DialogHost。
 */
export default function App() {
  const active = useProject(selectActiveMedia);

  // 指令註冊表 + 反應性訂閱（冪等，StrictMode 跑兩次沒關係）
  useEffect(() => installCommands(), []);

  // 啟動：套主題、載設定並探測工具狀態。
  useEffect(() => {
    applyAppTheme(useTheme.getState().themeId);
    void useSettings.getState().load().then(async () => {
      // 設定載完才套「預設激進度」：store 的初始值是在模組載入時決定的，那時設定還沒進來。
      // 只在還沒開任何東西的時候套 —— 已經載入的專案有自己存的值，不能被設定蓋掉。
      const p = useProject.getState();
      if (!p.path && p.media.length === 0) p.setAggressiveness(defaultAggressiveness());
      if (!isWeb() || webSessionResumed) return;
      webSessionResumed = true;
      // 分頁重新整理之後回到剛才剪的地方
      const last = await lastSession().catch(() => null);
      if (last && !useProject.getState().media.length) {
        await A.loadProject(last).catch((e) => toast.error(errMessage(e)));
        void restorePlayhead(last).catch(() => {});
      }
    });
    // React 已掛載 → 撤掉 index.html 的開場畫面。
    // 直接 remove() 的話，開場動畫在快的機器上只會閃一下就不見（等於白做），
    // 所以從網頁開始算至少讓它待滿 SPLASH_MIN_MS 再淡出；減少動態偏好時不等。
    hideBootSplash();
  }, []);

  // 自動儲存：專案已有路徑且 dirty → 2 秒後靜默存檔（含逐字稿 / 決策）。
  useEffect(() => {
    let timer: number | undefined;
    const un = useProject.subscribe((s, prev) => {
      if (!s.dirty || !s.path || (s.dirty === prev.dirty && s.path === prev.path)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const st = useProject.getState();
        if (st.dirty && st.path) void st.saveTo(st.path, enrichAnalysis).catch(() => {});
      }, 2000);
    });
    return () => {
      un();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => installWebSession(), []);

  // 拖放音檔 / 專案檔。
  useEffect(() => {
    if (isWeb()) return installWebDrop((p) => void A.openMedia(p));
    let un: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((ev) => {
        const ui = useUi.getState();
        if (ev.payload.type === "enter" || ev.payload.type === "over") {
          if (!ui.dragOver) ui.setDragOver(true);
          return;
        }
        ui.setDragOver(false);
        if (ev.payload.type !== "drop") return;
        for (const p of ev.payload.paths) {
          if (A.isAudioPath(p) || p.endsWith(".aicut.json")) void A.openMedia(p);
        }
      })
      .then((f) => {
        un = f;
      })
      .catch(() => {});
    return () => un?.();
  }, []);

  // 快捷鍵：絕大多數由指令註冊表派發；只有 JKL 與方向鍵手寫。
  useEffect(() => installHotkeys({ shuttle: A.shuttle, nudge: A.nudge }), []);

  return (
    <div className="h-full flex flex-col">
      <AudioPlayer path={active?.path ?? null} />
      <ProShell />
      <DialogHost />
      <UiHost />
      <TooltipHost />
      <WebStatus />
    </div>
  );
}
