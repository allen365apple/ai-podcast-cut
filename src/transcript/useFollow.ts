// 最後更新：2026-12-26 04:40（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放中一捲動或選字就不搶畫面，按一下回到正在播的地方
import { useEffect, useRef, useState } from "react";
import { usePlayback } from "../store/playback";
import type { Virtual } from "../ui/useVirtual";
import { catchUp, followMove, FREE, grab, type Hold, type Seen } from "./follow";

/** 捲軸的寬度。macOS 的捲軸疊在內容上，不佔 clientWidth。 */
const BAR_PX = 16;

function seenIn(box: HTMLElement | null, key: string): Seen {
  const row = box?.querySelector(`[data-sid="${key}"]`)?.getBoundingClientRect();
  if (!box || !row) return "out";
  const b = box.getBoundingClientRect();
  if (row.bottom <= b.top || row.top >= b.bottom) return "out";
  return row.top >= b.top && row.bottom <= b.bottom ? "full" : "part";
}

/**
 * 逐字稿跟著播放走。
 *
 * 只認使用者真的動了手（滾輪、觸控、捲軸、按在字上），不從「捲動位置變了」回推：
 * 拖著選字會自動捲、篩選會把位置夾回來，那些都不是他要離開。
 *
 * 播放中才會放手；停下來畫面本來就不會自己動，所以一停、一播都重新開始。
 */
export function useFollow(v: Virtual, active: string | null, opts: { rendered: boolean; dragging: () => boolean; nowKey: () => string | null }) {
  const mode = usePlayback((s) => s.followMode);
  const playing = usePlayback((s) => s.playing);
  const jumps = usePlayback((s) => s.jumps);
  const hold = useRef<Hold>(FREE);
  const last = useRef({ key: null as string | null, playing, jumps });
  const [away, setAway] = useState(false);
  const set = (h: Hold) => {
    hold.current = h;
    setAway(h.on);
  };

  useEffect(() => {
    const was = last.current;
    const jumped = jumps !== was.jumps;
    // 關著的時候不記讀到哪一句，重新打開才會馬上帶過去
    last.current = { key: mode === "off" ? null : (active ?? was.key), playing, jumps };
    if (jumped || playing !== was.playing) set(FREE);
    // 播放中跳到同一句、或跳到沒有人講話的地方也要帶過去：他可能已經捲到別處了
    const go = jumped && playing;
    const key = active ?? (go ? opts.nowKey() : null);
    if (!key || (key === was.key && !go) || mode === "off" || opts.dragging()) return;
    if (!playing) {
      // 停著的時候已經看得到就不要動 —— 點一個字整頁就跳走的話，雙擊的第二下會落在別的字上。
      v.scrollToKey(key, { block: opts.rendered ? "nearest" : "center" });
      return;
    }
    const seen = seenIn(v.scrollRef.current, key);
    if (hold.current.on) set(catchUp(hold.current, seen, performance.now()));
    const move = hold.current.on ? "none" : followMove(mode, seen, jumped);
    if (move !== "none") v.scrollToKey(key, { block: move });
  });

  const take = (how: "scroll" | "pick") => {
    if (playing && mode !== "off") set(grab(hold.current, how, performance.now()));
  };
  const takeRef = useRef(take);
  takeRef.current = take;
  // 點過逐字稿之後按 PageUp / PageDown，捲的是逐字稿，按鍵事件卻發在 body 上
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "PageUp" && e.key !== "PageDown") return;
      if (e.target === document.body || v.scrollRef.current?.contains(e.target as Node)) takeRef.current("scroll");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [v.scrollRef]);
  return {
    /** 畫面停在別處、聲音還在走：給一個回去的按鈕。 */
    away: away && playing && mode !== "off",
    back: () => {
      set(FREE);
      const key = opts.nowKey();
      if (key) v.scrollToKey(key, { block: "center" });
    },
    /** 掛在捲動容器上。 */
    on: {
      onWheel: (e: React.WheelEvent) => {
        if (e.deltaY && !e.ctrlKey) take("scroll");
      },
      onTouchMove: () => take("scroll"),
      onPointerDownCapture: (e: React.PointerEvent) => {
        // 按在字上先放手，免得按下去到放開之間畫面剛好翻頁；留白不算，捲軸才算
        if (e.target === e.currentTarget) {
          if (e.nativeEvent.offsetX >= e.currentTarget.clientWidth - BAR_PX) take("scroll");
        } else if ((e.target as Element).closest("[data-wid]")) take("pick");
      },
    },
  };
}
