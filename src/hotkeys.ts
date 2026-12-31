// 最後更新：2026-12-31 03:35（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：游標在空的輸入框裡按 ⌘Z：沒有字可以退，就退剪輯
import { seekBy } from "./engine/player";
import { allCommands, runCommandObject, useCommands } from "./commands/registry";
import { chordKey, chordOf, effectiveKey, isPageNav, parseShortcut, typingTarget } from "./commands/shortcut";
import type { Command } from "./commands/types";

/** 照 Resolve：一格（1/30 秒），按 Shift 一秒。 */
const arrowStep = (shift: boolean) => (shift ? 1000 : 1000 / 30);

export interface HotkeyHandlers {
  /** J / K / L 轉盤。slow = 按住 K 的時候點的（0.5x）。 */
  shuttle: (key: "J" | "K" | "L", opts: { slow: boolean }) => void;
  /** Alt+← / →：微調播放線（Shift 再細一級）。 */
  nudge: (ms: number) => void;
}

/**
 * 畫面上有反白的文字（例如 AI 的回覆），而且最後點的就是那種可以反白的地方。
 * 只看反白不夠：點時間軸、逐字稿不會清掉別處的反白，那時候 ⌘C 要的是片段。
 */
function readingText(pressed: Element | null): boolean {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false;
  return !!pressed?.isConnected && getComputedStyle(pressed).userSelect !== "none";
}

/**
 * 全域鍵盤快捷鍵。
 *
 * 絕大多數鍵由指令註冊表派發（core.ts 的 `shortcuts`）：這裡只剩三種手寫的 ——
 * J/K/L（要記住 K 有沒有被按住、要忽略 auto-repeat）、方向鍵（auto-repeat 就是要的：按住捲動）、
 * 以及 `global` 指令（F1、Ctrl+K）要在「對話框開著就讓路」的檢查**之前**處理。
 *
 * 對話框開啟（body.dataset.modalCount）或焦點在輸入框時讓路。
 */
export function installHotkeys(h: HotkeyHandlers): () => void {
  // chord → 指令。註冊表一變就重建（version 變了才重建，不是每次按鍵）
  let map = new Map<string, Command>();
  let builtAt = -1;
  const ensureMap = () => {
    const v = useCommands.getState().version;
    if (v === builtAt) return;
    builtAt = v;
    map = new Map();
    for (const c of allCommands()) {
      if (c.shortcutManual) continue;
      for (const s of c.shortcuts ?? []) map.set(chordKey(parseShortcut(s)), c);
    }
  };

  // 按住 K 再點 J / L 是慢速 —— 需要知道 K 現在有沒有被壓著
  let kHeld = false;
  const onKeyUp = (e: KeyboardEvent) => {
    if (effectiveKey(e).toLowerCase() === "k") kHeld = false;
  };
  let pressed: Element | null = null;
  const onPress = (e: PointerEvent) => {
    pressed = e.target instanceof Element ? e.target : null;
  };
  const onKey = (e: KeyboardEvent) => {
    ensureMap();
    const chord = chordOf(e);
    // 瀏覽器預設是「上一頁 / 下一頁」。就算下面讓路（打字中、對話框開著），也不能離開剪到一半的頁面
    if (isPageNav(chord)) e.preventDefault();
    const cmd = map.get(chordKey(chord));
    // 「?」也是全域的，但在輸入框裡就是打一個問號
    if (cmd?.global && !(typingTarget(e) && e.key.length === 1 && !chord.ctrl && !chord.alt)) {
      e.preventDefault();
      void runCommandObject(cmd, "hotkey");
      return;
    }
    if (document.body.dataset.modalCount) return;
    // 跟 AI 說完話，游標還留在空的輸入框：先讓它退自己打過的字，沒有字可以退才退剪輯
    if (cmd && (cmd.id === "edit.undo" || cmd.id === "edit.redo") && e.target instanceof HTMLTextAreaElement && !e.target.value) {
      e.preventDefault();
      const box = e.target;
      document.execCommand(cmd.id === "edit.undo" ? "undo" : "redo");
      if (!box.value) void runCommandObject(cmd, "hotkey");
      return;
    }
    if (typingTarget(e)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = effectiveKey(e);
    if (k.toLowerCase() === "k" && !ctrl && !e.altKey) kHeld = true;
    // 反白了文字再按複製：複製的是文字，不是時間軸的片段。剪下對看的文字沒有作用，也不能剪到片段
    if (ctrl && !e.shiftKey && !e.altKey && (chord.key === "c" || chord.key === "x") && readingText(pressed)) {
      // Mac 上的 Ctrl+C 瀏覽器不會自己複製，所以由這裡做；做不到才留給瀏覽器
      if (chord.key === "x" || document.execCommand("copy")) e.preventDefault();
      return;
    }
    if (cmd) {
      e.preventDefault();
      void runCommandObject(cmd, "hotkey");
      return;
    }
    if (ctrl) return;
    switch (k) {
      // 轉盤：按住不放不會一直加速（剪輯軟體的 JKL 是「點一下走一格」）
      case "j":
      case "J":
      case "k":
      case "K":
      case "l":
      case "L":
        if (e.repeat || e.altKey) return;
        h.shuttle(k.toUpperCase() as "J" | "K" | "L", { slow: kHeld && k.toLowerCase() !== "k" });
        return;
      case "ArrowLeft":
        e.preventDefault();
        // Alt = 微調（Shift 再細一級）
        if (e.altKey) h.nudge(e.shiftKey ? -1 : -10);
        else seekBy(-arrowStep(e.shiftKey));
        return;
      case "ArrowRight":
        e.preventDefault();
        if (e.altKey) h.nudge(e.shiftKey ? 1 : 10);
        else seekBy(arrowStep(e.shiftKey));
        return;
      default:
        return;
    }
  };
  window.addEventListener("pointerdown", onPress, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKeyUp);
  // 失焦時 keyup 收不到，K 會永遠卡在「按住」→ 之後每次 J / L 都變慢速
  const onBlur = () => {
    kHeld = false;
  };
  window.addEventListener("blur", onBlur);
  return () => {
    window.removeEventListener("pointerdown", onPress, true);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
  };
}
