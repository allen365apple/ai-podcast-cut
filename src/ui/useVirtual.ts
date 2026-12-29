// 最後更新：2026-12-29 06:29（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：捲到某一列時可以指定一律對準列裡面的那個東西（exact）
// windowFor 的 React 外殼：量視窗、量列高、跟著捲動更新。
//
// 列高用 key（不是索引）記，篩選讓清單重排時量過的高度才不會錯位。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { averageHeight, windowFor } from "./virtual";

export interface Virtual {
  /** 掛在捲動容器上。 */
  scrollRef: React.RefObject<HTMLDivElement>;
  start: number;
  end: number;
  padTop: number;
  padBottom: number;
  /** 掛在每一列上（ref callback），用來量高度。 */
  measure: (key: string) => (el: HTMLElement | null) => void;
  /**
   * 把某一列捲進視野（那一列可能根本不在 DOM 裡，所以不能用 scrollIntoView）。
   *
   * block="nearest"（預設）已經看得到就不動 —— 鍵盤連按時清單才不會一直跳。
   * block="center" 一律置中。
   * block="page" 翻頁：放到上面五分之一的地方，前面留幾句，後面還有大半頁可以讀。
   *
   * inner：那一列比畫面還高的時候，改成對準列裡面的這個東西，不然它可能還在畫面外。
   * exact：不管列高，一律對準 inner（逐字稿跟著播放走：要留在中段的是正在唸的那一句，不是整段）。
   */
  scrollToKey: (key: string, opts?: { block?: "nearest" | "center" | "page"; inner?: string; exact?: boolean }) => void;
}

/** 換了排法、列高全變的時候，讓某一列裡的某個東西留在離容器上緣 y 的地方。 */
export interface Hold {
  key: string;
  inner: string;
  y: number;
}

/** 第一行的上緣。跨好幾行的字也一樣。 */
export const topOf = (el: Element): number => (el.getClientRects()[0] ?? el.getBoundingClientRect()).top;

/** 列高記在 key 上：會讓每一列都變高變矮的設定（字級、排法）要寫進 key 裡，estimate 也要跟著換。 */
export function useVirtual(keys: string[], estimate: number, overscan = 6, hold: Hold | null = null): Virtual {
  const scrollRef = useRef<HTMLDivElement>(null);
  const heights = useRef(new Map<string, number>());
  const [measured, bump] = useState(0);
  const [view, setView] = useState({ top: 0, height: 0 });

  // 量到的高度變了要重算視窗，但**不是每量一列就重繪一次** ——
  // 一次捲動會量到十幾列，逐列 setState 會打成十幾次繪製。統一併到下一格。
  const pendingBump = useRef(false);
  const scheduleBump = useCallback(() => {
    if (pendingBump.current) return;
    pendingBump.current = true;
    requestAnimationFrame(() => {
      pendingBump.current = false;
      bump((n) => n + 1);
    });
  }, []);

  const els = useRef(new Map<string, HTMLElement>());
  const measure = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (!el) {
        els.current.delete(key);
        return;
      }
      els.current.set(key, el);
      const h = el.offsetHeight;
      if (h <= 0) return;
      const prev = heights.current.get(key);
      if (prev != null && Math.abs(prev - h) < 0.5) return;
      heights.current.set(key, h);
      scheduleBump();
    },
    [scheduleBump],
  );

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    sync();
    // 捲動事件每格只處理一次就夠了
    let queued = false;
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        sync();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    // 容器變寬變窄，畫著的列會重新換行、高度跟著變；不重量的話視窗是照舊高度算的，畫面會空一大塊
    const ro = new ResizeObserver(() => {
      sync();
      let changed = false;
      for (const [key, row] of els.current) {
        const h = row.offsetHeight;
        if (h <= 0 || Math.abs((heights.current.get(key) ?? -1) - h) < 0.5) continue;
        heights.current.set(key, h);
        changed = true;
      }
      if (changed) scheduleBump();
    });
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [scheduleBump]);

  const heightList = useMemo(() => keys.map((k) => heights.current.get(k)), [keys, view, estimate, measured]); // eslint-disable-line react-hooks/exhaustive-deps
  // 量到第一批就定下來：上面還有上千列沒畫過，平均每變 1px，整頁就會跳掉上千 px
  const typical = useRef({ estimate, height: 0 });
  if (typical.current.estimate !== estimate) typical.current = { estimate, height: 0 };
  if (!typical.current.height && heightList.some((h) => h)) typical.current.height = averageHeight(heightList, estimate);
  const est = typical.current.height || estimate;
  // 換排法的那一次，舊的捲動位置對不上新的列高：從要留住的那一列倒推，它才一定畫得出來
  const heldAt = hold ? keys.indexOf(hold.key) : -1;
  const heldTop = hold && heldAt >= 0 ? heightList.slice(0, heldAt).reduce<number>((sum, h) => sum + (h ?? est), 0) - hold.y : null;
  const win = windowFor({ count: keys.length, heights: heightList, estimate: est, scrollTop: heldTop ?? view.top, viewportHeight: view.height, overscan });

  // 沒量過的列是用平均高度估的，跳得遠會差上幾百 px：到了那裡、量到真的高度之後再對準。
  const aim = useRef(0);
  // 畫上去之前就對準，不會先閃到別的地方
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const row = hold && els.current.get(hold.key);
    if (!box || !row) return;
    cancelAnimationFrame(aim.current);
    const off = topOf(row.querySelector(hold.inner) ?? row) - topOf(box) - hold.y;
    if (Math.abs(off) > 1) box.scrollTop += off;
  });
  const aimAt = useCallback((key: string, part: number, inner?: string, exact = false) => {
    const box = scrollRef.current;
    const row = els.current.get(key);
    if (!box || !row) return false;
    const el = (inner && (exact || row.offsetHeight > box.clientHeight) && row.querySelector<HTMLElement>(inner)) || row;
    const off = el.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - el.offsetHeight) / part;
    if (Math.abs(off) > 1) box.scrollTop += off;
    return true;
  }, []);
  const settle = useCallback((key: string, part: number, inner?: string, exact = false) => {
    cancelAnimationFrame(aim.current);
    let left = 6;
    const step = () => {
      aimAt(key, part, inner, exact);
      if (--left > 0) aim.current = requestAnimationFrame(step);
    };
    aim.current = requestAnimationFrame(step);
  }, [aimAt]);
  useEffect(() => () => cancelAnimationFrame(aim.current), []);

  const scrollToKey = useCallback(
    (key: string, opts?: { block?: "nearest" | "center" | "page"; inner?: string; exact?: boolean }) => {
      const el = scrollRef.current;
      if (!el) return;
      const idx = keys.indexOf(key);
      if (idx < 0) return;
      const h = (i: number) => heights.current.get(keys[i]) ?? est;
      let top = 0;
      for (let i = 0; i < idx; i++) top += h(i);
      const height = h(idx);
      if (opts?.block === "center" || opts?.block === "page") {
        const part = opts.block === "page" ? 5 : 2;
        // 已經在畫面附近就照它真正的位置走；用估的會先跳錯地方再修回來，看起來閃一下
        if (!aimAt(key, part, opts.inner, opts.exact)) el.scrollTop = Math.max(0, top - (el.clientHeight - height) / part);
        settle(key, part, opts.inner, opts.exact);
        return;
      }
      // 已經看得到就不要動（鍵盤連按時清單一直跳很難用）
      if (top >= el.scrollTop && top + height <= el.scrollTop + el.clientHeight) return;
      el.scrollTop = top < el.scrollTop ? top : top + height - el.clientHeight;
    },
    [keys, est, aimAt, settle],
  );

  // keys 變短（篩選）之後捲動位置可能懸空，拉回範圍內
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    if (el.scrollTop > max) el.scrollTop = max;
  }, [keys.length]);

  return { scrollRef, start: win.start, end: win.end, padTop: win.padTop, padBottom: win.padBottom, measure, scrollToKey };
}
