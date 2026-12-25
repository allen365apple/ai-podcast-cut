// 最後更新：2026-12-26 02:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：跳過剪掉的地方時改成交叉淡化
import { useEffect, useRef } from "react";
import { usePlayback } from "../store/playback";
import { createJoinCover, type JoinCover, type LiveJoin } from "./joinCover";
import { getCoverPlayer, getPlayer, setSkippedCuts } from "./playerRef";
import { setJoinGains } from "./previewGain";
import { nextPlayable } from "./skip";
import { subscribeTick, TICK_PRIORITY } from "./ticker";

const EPS_MS = 8;
/** 淡化中每一步的間隔：每幀 16 ms 太粗，2 倍速時 0.2 秒只剩六步。 */
const FAST_MS = 4;
/** 停好播放線之後等一下再讓副機就位：拖著找位置時不用每一格都跳。 */
const PARK_DELAY_MS = 60;

/**
 * 跳播：剪掉的地方不播，接點真的交叉淡化（joinCover.ts）。停著的時候點進剪掉的地方，貼到它後面。
 * skipEnabled=false（播放原始）或預聽指定 skip=false 時停用。
 *
 * 播放中走共用 ticker 的第一個 priority：這一幀先把位置修好，之後的增益與播放線才畫得對。
 */
export function useSkipPlayback(joins: LiveJoin[]) {
  const skipEnabled = usePlayback((s) => s.skipEnabled);
  const preview = usePlayback((s) => s.preview);
  const enabled = preview ? preview.skip : skipEnabled;
  const ref = useRef<JoinCover | null>(null);
  const joinsRef = useRef(joins);
  joinsRef.current = joins;

  useEffect(() => {
    const el = getPlayer();
    const cover = getCoverPlayer();
    if (!el || !cover || !enabled) return;
    const jc = createJoinCover({ main: el, cover, now: () => performance.now(), setGains: setJoinGains });
    ref.current = jc;
    jc.setJoins(joinsRef.current);
    setSkippedCuts(joinsRef.current);

    let fast: number | null = null;
    let parkTimer: number | null = null;
    let unTick: (() => void) | null = null;
    const step = () => {
      jc.step();
      if (jc.busy()) fast ??= window.setInterval(step, FAST_MS);
      else if (fast !== null) {
        clearInterval(fast);
        fast = null;
      }
    };
    const parkSoon = () => {
      if (parkTimer !== null) clearTimeout(parkTimer);
      parkTimer = window.setTimeout(jc.park, PARK_DELAY_MS);
    };
    const onPlay = () => {
      unTick ??= subscribeTick(step, TICK_PRIORITY.skip);
    };
    const onPause = () => {
      unTick?.();
      unTick = null;
      if (fast !== null) clearInterval(fast);
      fast = null;
      jc.stop();
      parkSoon();
    };
    const onSeeking = () => {
      if (!jc.onSeeking()) parkSoon();
    };
    const onSeeked = () => {
      const ms = el.currentTime * 1000;
      const to = nextPlayable(joinsRef.current, ms);
      if (to !== ms && el.paused) el.currentTime = (to + EPS_MS) / 1000;
    };
    // 分頁在背景時沒有每幀回呼，靠這個（一秒四次）接手
    const onTime = () => {
      if (!el.paused) step();
    };
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onPause);
    el.addEventListener("seeking", onSeeking);
    el.addEventListener("seeked", onSeeked);
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("ratechange", parkSoon);
    el.addEventListener("loadedmetadata", parkSoon);
    if (!el.paused) onPlay();
    return () => {
      ref.current = null;
      setSkippedCuts([]);
      if (parkTimer !== null) clearTimeout(parkTimer);
      if (fast !== null) clearInterval(fast);
      unTick?.();
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onPause);
      el.removeEventListener("seeking", onSeeking);
      el.removeEventListener("seeked", onSeeked);
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("ratechange", parkSoon);
      el.removeEventListener("loadedmetadata", parkSoon);
      jc.stop();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    setSkippedCuts(joins);
    ref.current?.setJoins(joins);
  }, [joins, enabled]);
}
