// 最後更新：2026-12-29 06:41（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：正在播的句子維持在中段；回去的鈕在暫停時捲走也出現
import { useEffect, useRef, useState } from "react";
import { usePlayback } from "../store/playback";
import { catchUp, followMove, FREE, grab, seenOf, type Hold, type Seen } from "./follow";
import { onScrollbar } from "./useWordDrag";

function seenIn(box: HTMLElement | null, key: string): Seen {
  const row = box?.querySelector(`[data-sid="${key}"]`)?.getBoundingClientRect();
  if (!box || !row) return "out";
  return seenOf(row, box.getBoundingClientRect());
}

/** 點完字之後多久內畫面不動：夠按下連點的第二下。 */
const QUIET_MS = 500;

/**
 * 逐字稿跟著播放走。
 *
 * 只認使用者真的動了手（滾輪、觸控、捲軸、按在字上），不從「捲動位置變了」回推：
 * 拖著選字會自動捲、篩選會把位置夾回來，那些都不是他要離開。
 *
 * 播放中才會放手；停下來畫面本來就不會自己動，所以一停、一播都重新開始。
 *
 * 放手之後怎麼回來：正在播的那句還看得到，手停一下就自己接回去；
 * 捲到看不到的地方就留在那裡，右下角出現「回到正在播的地方」（暫停時捲走也有）。
 */
export function useFollow(
  v: {
    scrollRef: React.RefObject<HTMLElement>;
    /** 把某一句所在的段落捲進來。 */
    scrollTo: (key: string, opts: { block: "center" | "page"; exact?: boolean }) => void;
  },
  active: string | null,
  opts: {
    dragging: () => boolean;
    /** 這一次跳轉（playback.jumps）畫面不跟。 */
    quietJump: React.RefObject<number>;
    nowKey: () => string | null;
    /** 一直把現在這句放中間（使用者關掉跟隨就不管）。 */
    center?: boolean;
  },
) {
  const picked = usePlayback((s) => s.followMode);
  const mode = opts.center && picked !== "off" ? "center" : picked;
  const playing = usePlayback((s) => s.playing);
  const jumps = usePlayback((s) => s.jumps);
  const previewing = usePlayback((s) => s.preview !== null);
  const hold = useRef<Hold>(FREE);
  const last = useRef({ key: null as string | null, playing, jumps });
  const quietAt = useRef(-Infinity);
  const [away, setAway] = useState(false);
  /** 現在這一句不在畫面裡（不管有沒有在播）。 */
  const [lost, setLost] = useState(false);
  const set = (h: Hold) => {
    hold.current = h;
    setAway(h.on);
  };
  const nowKeyRef = useRef(opts.nowKey);
  nowKeyRef.current = opts.nowKey;
  // 換句、跳轉、開始或停止播放時看一次；捲動時靠下面的捲動事件。不是每次重畫都量（播放時每個字都會重畫）
  const look = useRef(() => {
    const key = nowKeyRef.current();
    setLost(!!key && seenIn(v.scrollRef.current, key) === "out");
  }).current;
  useEffect(look, [look, active, playing, jumps]);
  useEffect(() => {
    const el = v.scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        look();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [v.scrollRef, look]);

  useEffect(() => {
    const was = last.current;
    const jumped = jumps !== was.jumps;
    // 關著的時候不記讀到哪一句，重新打開才會馬上帶過去
    last.current = { key: mode === "off" ? null : (active ?? was.key), playing, jumps };
    if (jumped || playing !== was.playing) set(FREE);
    // 跳到同一句、或跳到沒有人講話的地方也要帶過去：他可能已經捲到別處了
    const key = active ?? (jumped ? opts.nowKey() : null);
    if (!key || (key === was.key && !jumped) || mode === "off" || opts.dragging()) return;
    const quiet = opts.quietJump.current === jumps;
    if (jumped) quietAt.current = quiet ? performance.now() : -Infinity;
    // 在逐字稿上按「聽接起來的樣子」：從頭到尾都留在按的地方
    if (quiet && (jumped || previewing)) return;
    const seen = seenIn(v.scrollRef.current, key);
    // 點在一句的開頭，聲音馬上就跨進那一句；連點的第二下還沒按，畫面不能在這時候跑掉
    if (!jumped && seen !== "out" && performance.now() - quietAt.current < QUIET_MS) return;
    if (!playing) {
      // 停著的時候已經看得到就不要動 —— 點一個字整頁就跳走的話，連點的第二下會落在別的字上。
      // 只是按了暫停也不動：停在兩句之間時游標會落到下一句，那不是他要去的地方
      if (seen === "out" && (jumped || !was.playing)) v.scrollTo(key, { block: "center" });
      return;
    }
    if (hold.current.on) set(catchUp(hold.current, seen, performance.now()));
    const move = hold.current.on ? "none" : followMove(mode, seen, jumped);
    // 翻頁時對準正在唸的那一句：一段很長的時候，留在中段的要是這一句，不是整段的開頭
    if (move !== "none") v.scrollTo(key, { block: move, exact: move === "page" });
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
    /** 畫面停在別處：聲音還在走而他把畫面拿去用了，或現在這一句根本不在畫面裡（暫停時捲走也算）。給一個回去的按鈕。 */
    away: (away && playing && mode !== "off") || lost,
    back: () => {
      set(FREE);
      const key = opts.nowKey();
      if (key) v.scrollTo(key, { block: "center", exact: true });
    },
    /** 掛在捲動容器上。 */
    on: {
      onWheel: (e: React.WheelEvent) => {
        if (e.deltaY && !e.ctrlKey) take("scroll");
      },
      onTouchMove: () => take("scroll"),
      onPointerDownCapture: (e: React.PointerEvent) => {
        // 按在文字上先放手，免得按下去到放開之間畫面剛好翻頁；留白不算，捲軸才算
        if (onScrollbar(e)) take("scroll");
        else if ((e.target as Element).closest("[data-pid] p")) take("pick");
      },
    },
  };
}
