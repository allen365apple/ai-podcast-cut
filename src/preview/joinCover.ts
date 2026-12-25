// 最後更新：2026-12-26 02:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接回原本播放器時先用聽不到的音量跑著，兩邊對準到 1 毫秒左右才交棒
// 播放時的接點：真的聽得到交叉淡化，而且不斷音。
//
// 只有一個 <audio> 的話，遇到剪掉的地方只能跳過去：聲音硬切，跳的時候還會空一小段。
// 這裡多用一個隱藏的 <audio>（副機）。主機快到剪點時，副機已經停在剪點後面等著；
// 到了就兩邊交叉淡化，主機趁靜音跳過去，對準之後再換回來。
//
// 主機永遠是時鐘：波形、播放線、範圍播放都綁在它身上，副機只負責把洞補起來。
// 任何一步不對勁（副機沒準備好、卡住、使用者跳走）就退回「直接跳過去」，不會沒有聲音。
import { cutIndexAt, nextCutStart, type Range } from "./skip";

export interface LiveJoin extends Range {
  /** 接點兩邊各淡多長（來源 ms）。 */
  halfMs: number;
}

/** 剪掉一小段時也淡一下，只求接起來沒有「喀」一聲。 */
export const MIN_HALF_MS = 12;
/** 副機提早多久開始跑（實際時間），吸收它起播的延遲。 */
const LEAD_MS = 120;
/** 提早不到這麼久，起播的延遲就蓋不掉，不如直接跳。 */
const MIN_LEAD_MS = 20;
/** 播放中才去停車：副機跳過去大概要這麼久。 */
const PARK_MS = 60;
/** 直接跳的時候提早多久跳、跳到剪點後面多少。 */
const HOP_LEAD_MS = 40;
const HOP_EPS_MS = 8;
/** 換回主機的淡接長度。兩邊是同一段聲音，短到聽不出重疊即可。 */
const RETURN_MS = 24;
/** 主機對不準時最多重對幾次、誤差多少以內算對準。 */
const MAX_ALIGN = 3;
const ALIGN_OK_MS = 6;
/**
 * 主機跳過去之後，它回報的位置會先停住幾十毫秒才又往前走。
 * 兩邊的差要在這麼長的時間裡都沒什麼變才算數；太早相信會漏掉那一小段聲音。
 */
const SETTLE_MS = 100;
const STEADY_MS = 16;
/**
 * 先跑著、還不要出聲的那一邊用這個音量（−60 dB，聽不到）。
 * 不能用 0：瀏覽器對完全靜音的播放器會少報約 45 ms，一出聲位置才跳過去，兩邊就對不準。
 */
const HUSH = 0.001;
/** 副機這麼久沒有前進就當作卡住。 */
const STALL_MS = 160;

/** 用得到的 <audio> 欄位（測試給假的）。 */
export type Deck = Pick<HTMLAudioElement, "currentTime" | "paused" | "seeking" | "readyState" | "playbackRate" | "play" | "pause" | "duration">;

export interface CoverDeps {
  main: Deck;
  cover: Deck;
  now: () => number;
  /** 主機、副機各自的淡化係數（0–1），其他音量來源由外面相乘。 */
  setGains: (main: number, cover: number) => void;
}

type Phase =
  | { k: "idle" }
  /** 副機停在（或正跳去）接點後面等。 */
  | { k: "parked"; j: LiveJoin; atMs: number; leadMs: number }
  | { k: "rolling"; j: LiveJoin; atMs: number }
  | { k: "fading"; j: LiveJoin }
  /** 副機在出聲，主機靜音跳過來。 */
  | { k: "carry"; tries: number; from: number; seen: { t: number; off: number }[] }
  | { k: "return"; t0: number };

export interface JoinCover {
  setJoins: (joins: LiveJoin[]) => void;
  /** 走一步。播放中每幀、淡化中每 4 ms 叫一次。 */
  step: () => void;
  /** 接下來需要比每幀更密的步伐（快到接點、正在淡化）。 */
  busy: () => boolean;
  /** 主機被人搬走了：回 true 表示是這裡自己跳的，不用理。 */
  onSeeking: () => boolean;
  /** 主機停了 / 速率變了 / 要收掉。 */
  stop: () => void;
  /** 把副機停到下一個接點等著（跳完、剪完、暫停時叫）。 */
  park: () => void;
  phase: () => Phase["k"];
}

export function createJoinCover({ main, cover, now, setGains }: CoverDeps): JoinCover {
  let joins: LiveJoin[] = [];
  let phase: Phase = { k: "idle" };
  /** 主機跳過去要多久（實際 ms），邊跑邊學。 */
  let hopCost = 60;
  /** 自己跳的目的地（秒）；null = 沒有在跳。 */
  let own: number | null = null;
  let coverAt = -1;
  let coverMovedAt = 0;

  const ms = (d: Deck) => d.currentTime * 1000;
  const rate = () => main.playbackRate || 1;
  const hop = (toMs: number) => {
    own = Math.max(0, toMs) / 1000;
    main.currentTime = own;
  };
  /** 直接跳過剪掉的那一段。 */
  const hopOver = (c: Range) => hop(c.endMs + HOP_EPS_MS);

  const release = () => {
    if (!cover.paused) cover.pause();
    setGains(1, 0);
    phase = { k: "idle" };
  };

  const nextJoin = (t: number): LiveJoin | null => {
    const s = nextCutStart(joins, t);
    return Number.isFinite(s) ? joins[cutIndexAt(joins, s)] : null;
  };

  const park = () => {
    if (phase.k !== "idle" && phase.k !== "parked") return;
    const j = nextJoin(ms(main));
    // 剪到檔案結尾：後面沒有東西可以接
    if (!j || !(j.endMs + j.halfMs < main.duration * 1000)) {
      phase = { k: "idle" };
      return;
    }
    // 離剪點已經很近（從那附近起播）：少提早一點，兩邊還是對得上
    const room = j.startMs - ms(main) - j.halfMs - (main.paused ? 0 : PARK_MS * rate());
    const leadMs = Math.min(LEAD_MS * rate(), room);
    if (leadMs < MIN_LEAD_MS * rate()) {
      phase = { k: "idle" };
      return;
    }
    const atMs = Math.max(0, j.endMs - j.halfMs - leadMs);
    if (!(phase.k === "parked" && Math.abs(phase.atMs - atMs) < 1)) {
      if (!cover.paused) cover.pause();
      cover.currentTime = atMs / 1000;
    }
    if (cover.playbackRate !== main.playbackRate) cover.playbackRate = main.playbackRate;
    phase = { k: "parked", j, atMs, leadMs };
  };

  /** 副機真的在跑嗎：太久沒前進就不能靠它。 */
  const coverAlive = (t: number): boolean => {
    const at = cover.currentTime;
    if (at !== coverAt) {
      coverAt = at;
      coverMovedAt = t;
    }
    return !cover.paused && !cover.seeking && t - coverMovedAt < STALL_MS;
  };

  /** 副機靠不住：主機馬上接回來。 */
  const bail = () => {
    const i = cutIndexAt(joins, ms(main));
    release();
    if (i >= 0) hopOver(joins[i]);
  };

  const carry = (tries: number) => {
    hop(ms(cover) + hopCost * rate());
    phase = { k: "carry", tries, from: own!, seen: [] };
  };

  const step = () => {
    if (main.paused) return;
    const t = now();
    const at = ms(main);

    switch (phase.k) {
      case "idle":
      case "parked": {
        if (main.seeking) return;
        const i = cutIndexAt(joins, at);
        if (i >= 0) return hopOver(joins[i]);
        const j = nextJoin(at);
        if (!j) return;
        if (phase.k !== "parked" || phase.j !== j) park();
        const left = j.startMs - at;
        if (phase.k === "parked") {
          const early = left - j.halfMs - phase.leadMs;
          // 晚了太多就不用：副機會落後，剪掉的那一段會多漏一點出來
          if (early <= 0 && early > -MIN_LEAD_MS * rate() && !cover.seeking && cover.readyState >= 3) {
            setGains(1, HUSH);
            coverAt = -1;
            void cover.play().catch(() => {});
            phase = { k: "rolling", j, atMs: phase.atMs };
            return;
          }
        }
        if (left < HOP_LEAD_MS) hopOver(j);
        return;
      }
      case "rolling": {
        const { j, atMs } = phase;
        if (at < j.startMs - j.halfMs) return void coverAlive(t);
        // 到了：副機有在前進才淡，不然照舊直接跳
        if (!coverAlive(t) || ms(cover) <= atMs + 1) {
          release();
          if (j.startMs - at < HOP_LEAD_MS) hopOver(j);
          return;
        }
        phase = { k: "fading", j };
        return step();
      }
      case "fading": {
        const { j } = phase;
        if (!coverAlive(t)) return bail();
        const p = Math.min(1, (at - (j.startMs - j.halfMs)) / (2 * j.halfMs));
        if (p >= 1) {
          setGains(HUSH, 1);
          return carry(0);
        }
        // 兩邊是不同的聲音：等功率，中間才不會凹下去
        const th = (Math.max(0, p) * Math.PI) / 2;
        setGains(Math.cos(th), Math.max(HUSH, Math.sin(th)));
        return;
      }
      case "carry": {
        if (!coverAlive(t)) return bail();
        const next = nextJoin(ms(cover));
        // 下一刀緊接著就到：不等對準了，先換回來
        const hurry = !!next && next.startMs - next.halfMs - ms(cover) < (LEAD_MS + RETURN_MS) * rate();
        // 位置還沒動 = 還在跳
        if (main.seeking || at <= phase.from * 1000 + 1) {
          phase.seen = [];
          return;
        }
        const seen = phase.seen;
        seen.push({ t, off: (at - ms(cover)) / rate() });
        while (seen.length > 1 && t - seen[1].t >= SETTLE_MS) seen.shift();
        if (!hurry) {
          const offs = seen.map((x) => x.off).sort((a, b) => a - b);
          if (t - seen[0].t < SETTLE_MS || offs[offs.length - 1] - offs[0] > STEADY_MS) return;
          const off = offs[offs.length >> 1];
          if (Math.abs(off) > ALIGN_OK_MS && phase.tries < MAX_ALIGN) {
            hopCost = Math.min(600, Math.max(0, hopCost - off));
            return carry(phase.tries + 1);
          }
        }
        phase = { k: "return", t0: t };
        return;
      }
      case "return": {
        const p = (t - phase.t0) / RETURN_MS;
        if (p < 1 && coverAlive(t)) {
          // 同一段聲音疊在一起：線性，加起來剛好是原本的大小
          setGains(Math.max(HUSH, p), 1 - p);
          return;
        }
        release();
        park();
      }
    }
  };

  const nearJoin = () => {
    if (main.paused || phase.k !== "parked") return false;
    return phase.j.startMs - ms(main) < phase.j.halfMs + (LEAD_MS + 60) * rate();
  };

  return {
    setJoins: (next) => {
      const same = (a: LiveJoin, b: LiveJoin) => a.startMs === b.startMs && a.endMs === b.endMs && a.halfMs === b.halfMs;
      const cur = phase.k === "rolling" || phase.k === "fading" ? phase.j : null;
      joins = next;
      // 邊播邊剪：正在接的那一刀還在就讓它接完，被改掉了才收
      if (cur && !next.some((j) => same(j, cur))) bail();
      if (phase.k === "parked") phase = { k: "idle" };
      park();
    },
    step,
    busy: () => nearJoin() || phase.k === "rolling" || phase.k === "fading" || phase.k === "carry" || phase.k === "return",
    onSeeking: () => {
      if (own !== null && Math.abs(main.currentTime - own) < 0.002) return true;
      own = null;
      if (phase.k !== "idle" && phase.k !== "parked") release();
      return false;
    },
    stop: () => {
      const wasCover = phase.k === "carry" || phase.k === "fading" || phase.k === "return";
      const heard = ms(cover);
      const inCut = cutIndexAt(joins, ms(main)) >= 0;
      const k = phase.k;
      release();
      // 停在接到一半的地方：播放線要在剛剛聽到的位置，不能留在剪掉的那一段裡
      if (wasCover && (k === "carry" || inCut)) hop(Math.max(heard, joins.find((j) => heard >= j.startMs && heard < j.endMs)?.endMs ?? 0));
    },
    park,
    phase: () => phase.k,
  };
}
