// 最後更新：2026-12-31 14:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：小聲拉大最多到 12，說明和回報一起改
// 聲音做得到的事，做成 AI 能用的工具。數字的範圍跟面板上的拉桿同一張表，超過就夾住並照實講。
import { EFFECT_LABEL } from "../analysis/effects";
import { spotMs } from "../analysis/preflight";
import { allEffectSpecs, buildFor, effectContext, longest } from "../effects/registry";
import { resolveValues, type EffectSpec, type ParamSpec } from "../effects/spec";
import { t as tr } from "../i18n";
import { PAUSE_OVER_MS } from "../analysis/pauses";
import { qcFor } from "../pipeline/audioQc";
import { readClips, type ClipState } from "../pipeline/clips";
import { aimFor, evened, liftBase, spreadOf, targetOf, type Evened } from "../sound/live";
import { EQ_PRESETS, eqPresetOf, levelsOfLift, LIFT_RANGE, liftOf, LIMITS, outlook, ownComp, readSound, START, withAim, withRange, type SoundSpec } from "../sound/spec";
import { autoSound, clearSound, regrab, stopAuto, tune } from "../sound/tune";
import { dropEmptyLanes, listening, removeLanes } from "../stems/actions";
import { timelineOf } from "../tracks/current";
import { GAIN, lanesOf, MIX, patchLane, setPatches, writePatch, type Patch } from "../stems/model";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSolo } from "../store/solo";
import { useSound } from "../store/sound";
import { formatDuration } from "../time";

import { findClip, lenOf, type Clip, type Timeline } from "../tracks/model";
import * as ops from "../tracks/ops";
import { change, signed } from "./editTools";
import { pausesOf } from "./pauseTool";
import { carveOut } from "../tracks/move";
import { bool, clock, given, mergeSince, num, obj, open, pastNow, editsSince, swap, swapKind, text, ToolError, where, WHERE, WHERE_HELP, type Args, type ToolOut, type ToolSpec } from "./kit";

const TARGETS = [-14, -16, -19, -23];
const clampTo = (v: number, [lo, hi]: readonly [number, number, number]) => Math.max(lo, Math.min(hi, v));

/** 對主軌上這幾段的片段做一件事；先在頭尾切開。 */
function onRuns(tl: Timeline, runs: { startMs: number; endMs: number }[], fn: (tl: Timeline, ids: string[]) => Timeline): Timeline {
  const cut = carveOut(tl, runs);
  const next = cut.ids.reduce((x, ids) => (ids.length ? fn(x, ids) : x), cut.tl);
  return next === cut.tl ? tl : next;
}

const addGain = (tl: Timeline, ids: readonly string[], db: number) =>
  ids.reduce((x, id) => {
    const c = findClip(x, id)?.clip;
    return c ? ops.setClip(x, [id], { gainDb: Math.round(clampTo((c.gainDb ?? 0) + db, [-60, 24, 0.1]) * 10) / 10 }) : x;
  }, tl);

function setVolume(mediaId: string, args: Args): ToolOut {
  const { tl } = open(mediaId);
  const db = num(args.change_db, "change_db");
  const mute = bool(args.mute);
  const [fadeIn, fadeOut] = [num(args.fade_in_ms, "fade_in_ms"), num(args.fade_out_ms, "fade_out_ms")];
  if (db === undefined && mute === undefined && fadeIn === undefined && fadeOut === undefined) throw new ToolError("要給一樣：change_db、mute、fade_in_ms 或 fade_out_ms。");
  const id = text(args.clip, 60);
  const f = id ? findClip(tl, id) : null;
  if (id && !f) throw new ToolError("找不到這個片段。用 get_timeline 看現在的片段 id。");
  if (f ? f.track.locked : tl.tracks[0].locked) throw new ToolError("這一軌鎖住了，請使用者先解鎖。");
  const p = f ? null : where(mediaId, args);
  const edit = (x: Timeline, ids: string[]): Timeline => {
    let next = db ? addGain(x, ids, db) : x;
    if (mute !== undefined) next = ops.setClip(next, ids, { muted: mute });
    const fade = (clip: string, v: number, key: "fadeInMs" | "fadeOutMs") => {
      const c = findClip(next, clip)?.clip as Clip;
      next = ops.setClip(next, [clip], { [key]: Math.round(Math.max(0, Math.min(v, lenOf(c)))) });
    };
    if (fadeIn !== undefined) fade(ids[0], fadeIn, "fadeInMs");
    if (fadeOut !== undefined) fade(ids[ids.length - 1], fadeOut, "fadeOutMs");
    return next;
  };
  const what = [db ? signed(db) : "", mute === undefined ? "" : mute ? "靜音" : "取消靜音", fadeIn === undefined ? "" : fadeIn ? `淡入 ${Math.round(fadeIn)} ms` : "拿掉淡入", fadeOut === undefined ? "" : fadeOut ? `淡出 ${Math.round(fadeOut)} ms` : "拿掉淡出"].filter(Boolean).join("、");
  change(mediaId, "音量", (x) => (f ? edit(x, [f.clip.id]) : onRuns(x, p!.runs, edit)), "沒有變化：本來就是這樣，或這一段太短。", false);
  const say = p?.say ?? tr("{at} 的片段", { at: formatDuration(f!.clip.startMs) });
  const twice = p && p.runs.length > 1 ? `這幾句在成品裡有 ${p.runs.length} 份，都改了。` : "";
  return { edit: true, label: tr("{part}：{what}", { part: say, what }), text: `${say}：${what}。${twice}` };
}

// ---- 效果 ----

/** 音量用 set_volume，不在這裡重複。 */
const fxSpecs = (): EffectSpec[] => allEffectSpecs().filter((s) => s.id !== "effect.gain");
const fxId = (s: EffectSpec) => s.id.replace(/^.*\./, "");
const paramLine = (p: ParamSpec) => `${p.id}（${p.label}${p.kind === "slider" ? ` ${p.min}–${p.max}${p.unit ? ` ${p.unit}` : ""}，預設 ${p.default}` : p.kind === "select" ? `：${p.options?.map((o) => o.value).join("／")}` : ""}）`;
/** 跟效果面板上寫的一樣。 */
const nameOf = (s: EffectSpec): string => s.simpleLabel ?? s.title;
const specLine = (s: EffectSpec) => `${fxId(s)}：${nameOf(s)}。${s.when ?? s.blurb}${s.exportOnly ? "（播放聽不到，輸出才有）" : ""}${s.params.length ? `。values：${s.params.map(paramLine).join("、")}` : ""}`;

function applyEffect(mediaId: string, args: Args): ToolOut {
  const { tl, d } = open(mediaId);
  const name = text(args.effect, 40);
  if (!name || name === "list") return { label: tr("看有哪些效果"), text: fxSpecs().map(specLine).join("\n") };
  const spec = fxSpecs().find((s) => fxId(s) === name || s.id === name);
  if (!spec) throw new ToolError(`沒有「${name}」這個效果。有的是：${fxSpecs().map(fxId).join("、")}。給 effect: "list" 看每一個怎麼調。`);
  const whole = bool(args.whole);
  const p = whole ? { runs: [{ startMs: 0, endMs: d.outMs }], src: [{ startMs: 0, endMs: d.srcMs }], say: tr("整集") } : where(mediaId, args);
  if (!p.src.length) throw new ToolError("這一段不是主要的錄音，效果加不上去。");
  const ctx = { ...effectContext(mediaId), ranges: p.src };
  const v = obj(args.values);
  const odd = Object.keys(v).filter((k) => !spec.params.some((x) => x.id === k));
  if (odd.length) throw new ToolError(`${name} 沒有 ${odd.join("、")}。values 能給的是：${spec.params.map(paramLine).join("、") || "（沒有）"}。`);
  const hint = spec.suggest?.(ctx, longest(p.src))?.values;
  const values = resolveValues(spec, null, { ...hint, ...(v as Record<string, number>) });
  const bad = spec.validate?.(values, ctx);
  if (bad) throw new ToolError(tr(bad));
  const app = buildFor(spec, values, p.src, ctx);
  const say = spec.params.map((x) => `${x.label} ${values[x.id]}${x.unit ? ` ${x.unit}` : ""}`).join("、");
  if (app.kind === "gain") {
    if (!app.db) throw new ToolError("量起來不需要處理。");
    if (tl.tracks[0].locked) throw new ToolError("主軌鎖住了，請使用者先解鎖。");
    change(mediaId, app.label, (x) => onRuns(x, p.runs, (y, ids) => addGain(y, ids, app.db)), "沒有變化。", false);
  } else {
    if (!app.effects.length) throw new ToolError("量起來不需要處理。");
    useEdits.getState().addEffects(mediaId, app.effects, app.label);
  }
  return { edit: true, label: tr("{part}：{what}", { part: p.say, what: tr(nameOf(spec)) }), text: `${p.say}加上了「${nameOf(spec)}」${say ? `（${say}）` : ""}${app.kind === "gain" ? `，音量 ${signed(app.db)}` : ""}。${spec.exportOnly ? "播放時聽不到，輸出才會有。" : ""}` };
}

function removeEffect(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  const list = useEdits.getState().effects[mediaId] ?? [];
  if (!list.length) throw new ToolError("現在沒有加過效果。");
  const id = text(args.effect_id, 200);
  const keep = id === "all" ? [] : list.filter((e) => e.id !== id);
  if (keep.length === list.length) throw new ToolError('找不到這個效果。effect_id 用 get_timeline 列的，或給 "all"。');
  const gone = list.filter((e) => !keep.includes(e));
  useEdits.getState().commit(mediaId, "移除效果", { effects: keep });
  const names = [...new Set(gone.map((e) => tr(EFFECT_LABEL[e.kind])))].join("、");
  return { edit: true, label: tr("拿掉效果：{names}", { names }), text: `拿掉了 ${gone.length} 個效果。` };
}

// ---- 整集的聲音 ----

const specNow = (mediaId: string): SoundSpec => useEdits.getState().sounds[mediaId] ?? START;

const EVENED: Record<Evened, string> = { even: "已經很平均了", better: "有變平均", same: "差不多沒變", worse: "反而差更多" };

/** 大小聲調得怎樣：先說有沒有變好，還不夠的話下一步能怎麼做。 */
function spreadText(mediaId: string): string {
  const spread = spreadOf(mediaId);
  if (!spread) return "";
  const { leveling } = useProject.getState();
  const s = specNow(mediaId);
  const state = evened(spread);
  const base = liftBase(mediaId);
  const [lift, most] = [base ? liftOf(s, base) : 0, LIFT_RANGE[1]];
  const next = state === "even" ? "" : !leveling ? "還沒開逐段平衡（leveling），先開它。" : lift < most ? `還想更平，用 lift_quiet_db 拉大（現在 ${lift}，最多 ${most}）。` : "能拉的都拉了；剩下的差距多半是同一段話裡忽大忽小，要一段一段調音量。";
  return `說話大小聲：${EVENED[state]}。最小聲和最大聲原本差 ${spread.before.toFixed(1)} dB，照現在的設定約 ${spread.after.toFixed(1)} dB（越小越平均）。${next}跟使用者先說有沒有變好，再說數字。`;
}

function soundText(mediaId: string): string {
  const s = specNow(mediaId);
  const { leveling } = useProject.getState();
  const { denoise: d, comp: c, eq } = s;
  const on = (v: boolean) => (v ? "開" : "關");
  const base = liftBase(mediaId);
  const fit = useSound.getState().fits[mediaId];
  const now = outlook(s.gainDb, fit, targetOf());
  const preset = eqPresetOf(eq.bands);
  return [
    `降噪 ${on(d.on)}：減 ${d.db} dB、低頻切到 ${d.rumbleHz} Hz、齒音 ${d.deess}`,
    `壓縮器 ${on(c.on)}：臨界值 ${c.threshold} dB、${c.ratio}:1、起動 ${c.attackMs} ms、釋放 ${c.releaseMs} ms`,
    `EQ ${on(eq.on)}：${eq.bands.map((b) => `${b.hz} Hz ${signed(b.db)}（q ${b.q}）`).join("、")}${preset ? `（現成設定 ${preset}）` : ""}`,
    `總音量：${s.gainDb === null ? "自動對齊目標" : signed(s.gainDb)}${fit ? `，現在推 ${signed(now.gain)}，整集約 ${now.lufs.toFixed(1)} LUFS` : ""}；上限 ${s.ceilingDb} dBTP；目標響度 ${targetOf()} LUFS`,
    `逐段平衡 ${on(leveling)}；小聲拉大 ${base === null ? "（還沒分析完）" : `${liftOf(s, base)} dB（最多 ${LIFT_RANGE[1]}）`}`,
    spreadText(mediaId),
  ]
    .filter(Boolean)
    .join("\n");
}

/** 目標響度和逐段平衡：是整個專案的，不在剪輯內容裡。 */
const goalNow = () => ({ target: useProject.getState().targetLufs, level: useProject.getState().leveling });
const setGoal = (v: ReturnType<typeof goalNow>) => {
  useProject.getState().setTargetLufs(v.target);
  useProject.getState().setLeveling(v.level);
};
swapKind("goal", goalNow, setGoal);

const BAND = ["low", "low_mid", "high_mid", "high"] as const;

function setSound(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  if (bool(args.reset)) {
    if (!useEdits.getState().sounds[mediaId]) throw new ToolError("本來就沒有調過整集的聲音。");
    clearSound();
    return { edit: true, label: tr("拿掉整集的聲音處理"), text: "降噪、壓縮器、EQ、總音量都拿掉了，回到原本的聲音。" };
  }
  const was = specNow(mediaId);
  const [n, c, e] = [obj(args.denoise), obj(args.compressor), obj(args.eq)];
  const what: string[] = [];
  let next = was;
  const pick = (o: Args, keys: Record<string, string>) => {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) {
      if (!(k in keys)) throw new ToolError(`沒有 ${k} 這個設定，能用的是：${Object.keys(keys).join("、")}。`);
      out[keys[k]] = k === "on" ? bool(o[k]) : num(o[k], k);
    }
    // 改了數字就是要它開著
    return Object.keys(out).length && out.on === undefined ? { ...out, on: true } : out;
  };
  const dn = pick(n, { on: "on", db: "db", rumble_hz: "rumbleHz", deess: "deess" });
  if (Object.keys(dn).length) {
    next = { ...next, denoise: { ...next.denoise, ...dn } };
    what.push("降噪");
  }
  // 壓縮器先放：小聲拉大是從「壓縮器這樣壓完差多少」起算的，順序反了，說的跟滑桿會不一樣
  const cp = pick(c, { on: "on", threshold: "threshold", ratio: "ratio", attack_ms: "attackMs", release_ms: "releaseMs" });
  const own = Object.keys(cp).length > 0;
  if (own) {
    next = ownComp(next, cp);
    what.push("壓縮器");
  }
  const lift = num(args.lift_quiet_db, "lift_quiet_db");
  if (lift !== undefined) {
    const base = liftBase(mediaId, next);
    if (base === null) throw new ToolError("這個錄音還沒分析完，現在不能設小聲拉大。");
    if (lift > 0 && !(bool(args.leveling) ?? useProject.getState().leveling)) throw new ToolError("小聲拉大要先打開逐段平衡（leveling: true）。");
    const to = levelsOfLift(lift, base);
    next = withRange(next, to.rangeDb, to.rideDb);
    // 他自己指定了壓縮器就不要再替他改
    next = own ? { ...next, compWas: null } : withAim(next, aimFor(mediaId, next));
  }
  if (Object.keys(e).length) {
    const preset = given(e.preset) ? EQ_PRESETS.find((p) => p.id === e.preset) : undefined;
    if (given(e.preset) && !preset) throw new ToolError(`EQ 的 preset 只有：${EQ_PRESETS.map((p) => `${p.id}（${p.label}）`).join("、")}。`);
    const odd = Object.keys(e).filter((k) => k !== "on" && k !== "preset" && !(BAND as readonly string[]).includes(k));
    if (odd.length) throw new ToolError(`EQ 沒有 ${odd.join("、")}，能用的是：on、preset、${BAND.join("、")}。`);
    const bands = (preset?.bands ?? next.eq.bands).map((b, i) => {
      const x = obj(e[BAND[i]]);
      return { hz: num(x.hz, "hz") ?? b.hz, db: num(x.db, "db") ?? b.db, q: num(x.q, "q") ?? b.q };
    });
    next = { ...next, eq: { on: bool(e.on) ?? true, bands } };
    what.push("EQ");
  }
  if (args.master_gain_db !== undefined) {
    next = { ...next, gainDb: args.master_gain_db === "auto" || args.master_gain_db === null ? null : num(args.master_gain_db, "master_gain_db")! };
    what.push("總音量");
  }
  const top = num(args.ceiling_db, "ceiling_db");
  if (top !== undefined) {
    next = { ...next, ceilingDb: top };
    what.push("上限");
  }
  // 超過拉桿範圍的夾回來
  next = readSound(next)!;
  const target = num(args.target_lufs, "target_lufs");
  if (target !== undefined && !TARGETS.includes(target)) throw new ToolError(`target_lufs 只有：${TARGETS.join("、")}。`);
  const level = bool(args.leveling);
  const proj = useProject.getState();
  const changed = JSON.stringify(next) !== JSON.stringify(was);
  const side: string[] = [];
  if (target !== undefined && target !== targetOf()) side.push(`目標響度 ${target} LUFS`);
  if (level !== undefined && level !== proj.leveling) side.push(`逐段平衡${level ? "打開" : "關掉"}`);
  if (!changed && !side.length) throw new ToolError(what.length || target !== undefined || level !== undefined ? "沒有變化：本來就是這樣。" : "要給一樣要改的設定。");
  const before = pastNow();
  if (changed) {
    regrab();
    tune("調整聲音", () => next);
  }
  if (side.length) {
    const now = goalNow();
    swap(mediaId, "調整聲音", goalNow, setGoal, { target: target ?? now.target, level: level ?? now.level }, "goal");
  }
  mergeSince(before, "調整聲音");
  // 小聲拉大說的是滑桿現在的數字，不是要求的數字
  let short = "";
  if (lift !== undefined) {
    const base = liftBase(mediaId);
    const s = specNow(mediaId);
    const now = base ? liftOf(s, base) : 0;
    if (s.rangeDb !== was.rangeDb || s.rideDb !== was.rideDb) what.push(`小聲拉大 ${now} dB`);
    if (now < Math.round(lift)) short = `小聲拉大要了 ${lift} dB，最多只能到 ${LIFT_RANGE[1]} dB，現在是 ${now} dB。`;
  }
  const names = [...(changed ? what : []), ...side].join("、") || "聲音";
  return { edit: true, label: tr("整集的聲音：{what}", { what: names }), text: `改好了：${names}。${short}現在是：\n${soundText(mediaId)}` };
}

/** 對話那邊等工具最多等一分鐘；整集很長時先回，讓它在背景做完。 */
const AUTO_WAIT_MS = 50_000;

const autoTool: ToolSpec = {
  name: "auto_sound",
  description: "聽一遍整集，自動調好降噪、壓縮器、EQ、大小聲和總音量（跟使用者按「自動調整」一樣，會蓋掉現在的設定）。他說「幫我把聲音調好」時用。",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  run: () => {
    throw new ToolError("這個工具現在用不了。");
  },
  later: async (mediaId, _args, wait) => {
    open(mediaId);
    if (useSound.getState().step !== null) throw new ToolError("已經在自動調整了，等它做完。");
    const before = pastNow();
    const levelWas = useProject.getState().leveling;
    wait.busy(tr("在聽整集、調聲音…"));
    wait.onStop(stopAuto);
    const run = autoSound();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = await Promise.race([run.then(() => true), new Promise<false>((r) => (timer = setTimeout(() => r(false), AUTO_WAIT_MS)))]);
    clearTimeout(timer);
    const made = editsSince(before).filter((p) => (p as { label?: string }).label === "自動調整聲音");
    if (!done && !made.length) return { label: tr("自動調整還在跑"), text: "這一集比較長，還在調，畫面上看得到進度；做完會自己套用（那一步要復原請使用者按 ⌘Z）。先跟使用者說一聲，不用再呼叫一次。" };
    if (!made.length) throw new ToolError("沒有調成：聽不到人聲，或中途停掉了。");
    return { edit: true, made, label: tr("自動調整整集的聲音"), text: `調好了${!levelWas && useProject.getState().leveling ? "，逐段平衡也打開了" : ""}。現在是：\n${soundText(mediaId)}` };
  },
};

// ---- 分軌麥克風 ----

function setMic(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  const s = useEdits.getState().stems[mediaId] ?? null;
  const lanes = lanesOf(mediaId, s);
  if (!s || !lanes.length) throw new ToolError("這個錄音沒有分軌的麥克風。");
  const { commit } = useEdits.getState();
  const hear = text(args.listen, 10);
  if (hear) {
    if (hear !== "mix" && hear !== "mics") throw new ToolError("listen 要是 mix 或 mics。");
    if (!commit(mediaId, hear === "mix" ? "改聽混音" : "改聽麥克風", { stems: listening(s, hear) }, false)) throw new ToolError("沒有變化。");
    useSolo.getState().clear(mediaId);
    return { edit: true, label: hear === "mix" ? tr("改聽混音") : tr("改聽各支麥克風"), text: "換好了。" };
  }
  if (bool(args.remove_empty)) {
    const n = dropEmptyLanes(mediaId);
    if (!n) throw new ToolError("沒有空的聲道。");
    return { edit: true, label: tr("拿掉空的聲道（{n}）", { n }), text: `拿掉了 ${n} 條空的聲道。` };
  }
  const q = text(args.mic, 60);
  const lane = lanes.find((l) => l.id === q) ?? lanes.find((l) => l.name && l.name === q);
  if (!lane) throw new ToolError(`mic 要是其中一條：${lanes.map((l) => `${l.id}${l.name ? `（${l.name}）` : ""}`).join("、")}。`);
  const name = lane.name || (lane.id === MIX ? tr("混音") : tr("聲道 {n}", { n: lane.channel ?? "?" }));
  if (bool(args.remove)) {
    if (lane.id === MIX) throw new ToolError("混音不能拿掉。");
    if (lane.locked) throw new ToolError(`「${name}」鎖住了，請使用者先解鎖。`);
    removeLanes(mediaId, [lane.id], "拿掉分軌");
    return { edit: true, label: tr("拿掉分軌「{name}」", { name }), text: `拿掉了「${name}」，音檔還在專案裡。` };
  }
  const solo = bool(args.solo);
  if (solo !== undefined) {
    if ((useSolo.getState().ids[mediaId] ?? []).includes(lane.id) === solo) throw new ToolError("沒有變化：本來就是這樣。");
    useSolo.getState().toggle(mediaId, lane.id);
    return { label: solo ? tr("只聽「{name}」", { name }) : tr("不再只聽「{name}」", { name }), text: `${solo ? "現在播放只聽得到" : "不再獨聽"}「${name}」。只影響播放，不影響輸出。` };
  }
  const [gain, muted] = [num(args.gain_db, "gain_db"), bool(args.muted)];
  const part = given(args.from) || given(args.start) || given(args.end) || bool(args.selection);
  if (part) {
    if (lane.locked) throw new ToolError(`「${name}」鎖住了，請使用者先解鎖。`);
    if (timelineOf(mediaId).tracks[0].locked) throw new ToolError("主軌鎖住了，請使用者先解鎖。");
    if (gain === undefined && muted === undefined && !bool(args.clear)) throw new ToolError("要給 gain_db、muted 或 clear。");
    const p = where(mediaId, args);
    const v = bool(args.clear) || muted === false ? "clear" : muted ? null : gain!;
    const patches = p.src.reduce<Patch[]>((list, r) => writePatch(list, r, v), [...lane.patches]);
    if (JSON.stringify(patches) === JSON.stringify(lane.patches)) throw new ToolError("沒有變化。");
    let next = setPatches(s, lane.id, patches);
    // 現在聽的是混音、那支麥克風關著：只改一支聽不出來，同一筆裡改成聽各支麥克風
    const swap = v !== "clear" && lane.muted && lane.id !== MIX && !lanes[0].muted;
    if (swap) next = listening(next, "mics");
    commit(mediaId, "只改這一條的這一段", { stems: next }, false);
    if (swap) useSolo.getState().clear(mediaId);
    const what = v === "clear" ? "回到沒改過" : v === null ? "靜音" : signed(v);
    return { edit: true, label: tr("{part}：{what}", { part: `「${name}」${p.say}`, what }), text: `「${name}」在${p.say}：${what}。${swap ? "原本聽的是混音，改成聽各支麥克風了，不然聽不出差別。" : ""}` };
  }
  const lock = bool(args.locked);
  if (lock !== undefined && lane.id === MIX) throw new ToolError("混音跟整條主軌一起鎖：用 set_track 改第 1 條的 locked。");
  const patch = { ...(given(args.name) ? { name: text(args.name, 40) } : {}), ...(gain !== undefined ? { gainDb: Math.max(GAIN.min, Math.min(GAIN.max, gain)) } : {}), ...(muted !== undefined ? { muted } : {}), ...(lock !== undefined ? { locked: lock } : {}) };
  if (!Object.keys(patch).length) throw new ToolError("要給 name、gain_db、muted 或 locked。");
  const next = patchLane(s, lane.id, patch);
  if (JSON.stringify(next) === JSON.stringify(s)) throw new ToolError("沒有變化：本來就是這樣。");
  commit(mediaId, "調整麥克風", { stems: next }, false);
  const what = [patch.name ? `改名「${patch.name}」` : "", patch.gainDb !== undefined ? signed(patch.gainDb) : "", patch.muted === undefined ? "" : patch.muted ? "靜音" : "取消靜音", lock === undefined ? "" : lock ? "鎖住" : "解鎖"].filter(Boolean).join("、");
  return { edit: true, label: tr("{part}：{what}", { part: `「${name}」`, what }), text: `「${name}」：${what}。` };
}

// ---- 體檢 ----

const QC: Record<string, (v: number) => string> = {
  clipping: (v) => `破音（${Math.round(v)} 個波峰被切平），還沒修，可以用 apply_effect 的 declip 修`,
  clip_left: (v) => `破音，已經修過，還有 ${Math.round(v)} 個波峰是平的：錄音時就破了，只能減輕`,
  level_jump: (v) => `調過之後音量還是突然${v > 0 ? "變大" : "變小"} ${Math.abs(v).toFixed(1)} dB`,
  dc_offset: (v) => `直流偏移 ${v.toFixed(1)}%`,
};

const CLIPS: Record<ClipState, string> = {
  ok: "",
  busy: "破音還沒查完，等一下再查一次。不要說沒有破音。",
  fail: "破音這次沒有查成。不要說沒有破音。",
  unsure: "這份錄音是壓縮過的檔（mp3、m4a），破音查不準：列出來的是真的，沒列到的不代表沒有。",
};
/** 對話那邊等工具最多等一分鐘。 */
const CLIPS_WAIT_MS = 45_000;

function checkAudio(mediaId: string): ToolOut {
  const { d } = open(mediaId);
  const r = qcFor(mediaId);
  if (!r) throw new ToolError("這個錄音的波形還沒分析完，等一下再查。");
  // 太長的停頓跟 shorten_pauses 用同一把尺：檢查說沒有、要縮的時候又找得到，會讓人不知道該信哪個
  const pauses = pausesOf(mediaId, PAUSE_OVER_MS)?.list ?? [];
  const longest5 = [...pauses].sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs)).slice(0, 5);
  const rows = [...r.findings.filter((f) => f.kind !== "dead_air").map((f) => ({ at: spotMs(d, f), say: QC[f.kind]?.(f.value) ?? f.kind, whole: f.kind === "dc_offset" })), ...longest5.map((p) => ({ at: p.startMs, say: `停了 ${((p.endMs - p.startMs) / 1000).toFixed(1)} 秒`, whole: false }))].sort((a, b) => a.at - b.at);
  const rule = `停頓是 ${PAUSE_OVER_MS / 1000} 秒以上才列${pauses.length > longest5.length ? `，共 ${pauses.length} 處，列最長的 5 個` : ""}；要縮短用 shorten_pauses，使用者可以自己講幾秒。`;
  const clips = CLIPS[r.clips];
  const skipped = `${clips && `\n${clips}`}${r.levels ? "" : "\n忽大忽小還沒查：有別的錄音的波形還沒分析完，等一下再查一次。"}`;
  const clean = [r.clips === "ok" ? "破音" : "", r.levels ? "忽大忽小" : "", "太長的停頓"].filter(Boolean).join("、");
  return { label: tr("檢查聲音：{n} 個地方要注意", { n: rows.length }), text: rows.length ? `程式量到的（每一種最多列 5 個）：\n${rows.map((x) => (x.whole ? `整集 ${x.say}` : `${clock(x.at)} ${x.say}`)).join("\n")}\n${rule}${skipped}` : `沒有${clean}。${r.levels ? "忽大忽小是照輸出的樣子算的（逐段平衡、壓縮器都算進去了）。" : ""}${rule}${skipped}` };
}

const S = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const FLAG = { type: "boolean" } as const;
const N = { type: "number" } as const;
const lim = ([lo, hi]: readonly [number, number, number], description?: string) => ({ type: "number", minimum: lo, maximum: hi, ...(description ? { description } : {}) });
const BAND_SCHEMA = S({ hz: lim(LIMITS.hz), db: lim(LIMITS.db), q: lim(LIMITS.q) });

export const SOUND_TOOLS: ToolSpec[] = [
  {
    name: "set_volume",
    description: `調某一段的音量：change_db 是在現在的音量上再加減幾 dB，mute 靜音（false 取消），fade_in_ms／fade_out_ms 淡入淡出（0 是拿掉）。${WHERE_HELP}配樂、音效的片段改給 clip（get_timeline 列的 id）。`,
    inputSchema: S({ ...WHERE, clip: { type: "string" }, change_db: N, mute: FLAG, fade_in_ms: N, fade_out_ms: N }),
    run: setVolume,
  },
  {
    name: "apply_effect",
    description: `在某一段加效果。effect 有：normalize 音量拉滿、declick 去啪聲、declip 修破音、hum 去嗡聲、dc 直流、echo 回音、reverb 空間感、reverse 倒著播、pitch 變聲。給 effect: "list" 看每個的 values 和範圍；values 不給就用建議值，同一段再加一次是改數值。${WHERE_HELP}whole: true 是整集。整集降噪、EQ、壓縮用 set_sound。`,
    inputSchema: S({ effect: { type: "string" }, values: { type: "object" }, ...WHERE, whole: FLAG }, ["effect"]),
    run: applyEffect,
  },
  { name: "remove_effect", description: '拿掉加過的效果：effect_id 是 get_timeline 列的，或 "all"。', inputSchema: S({ effect_id: { type: "string" } }, ["effect_id"]), run: removeEffect },
  {
    name: "get_sound",
    description: "看整集聲音現在的設定：降噪、壓縮器、EQ、總音量、響度、大小聲差多少。調整集聲音之前先看。",
    inputSchema: S({}),
    run: (id) => {
      open(id);
      return { label: tr("看整集的聲音設定"), text: soundText(id) };
    },
  },
  {
    name: "set_sound",
    description:
      "改整集的聲音，只給要改的。denoise 降噪（db 減多少、rumble_hz 低頻切到哪、deess 齒音 0–1）；compressor 壓縮器；eq（preset：voice 更清楚、muddy 太悶調亮、harsh 太尖調柔、thin 太薄補厚、phone 電話聲修自然、flat 不調；或自己給 low、low_mid、high_mid、high）；lift_quiet_db 把說話小聲的地方拉大幾 dB（0 到 12，每一集都一樣；越大越平均，換氣和底噪不會跟著一直變大。整集響度不變，所以大聲的會跟著小一點）；leveling 逐段平衡；master_gain_db 總音量（\"auto\" 是自動對齊目標）；ceiling_db 上限；target_lufs 目標響度；reset 全部拿掉。每一塊給 on: false 是關掉。",
    inputSchema: S({
      denoise: S({ on: FLAG, db: lim(LIMITS.denoise), rumble_hz: lim(LIMITS.rumble), deess: lim(LIMITS.deess) }),
      compressor: S({ on: FLAG, threshold: lim(LIMITS.threshold), ratio: lim(LIMITS.ratio), attack_ms: lim(LIMITS.attack), release_ms: lim(LIMITS.release) }),
      eq: S({ on: FLAG, preset: { type: "string", enum: EQ_PRESETS.map((p) => p.id) }, low: BAND_SCHEMA, low_mid: BAND_SCHEMA, high_mid: BAND_SCHEMA, high: BAND_SCHEMA }),
      lift_quiet_db: lim(LIFT_RANGE),
      leveling: FLAG,
      master_gain_db: { type: ["number", "string"] },
      ceiling_db: lim(LIMITS.ceiling),
      target_lufs: { type: "number", enum: TARGETS, description: "−16 是 Apple Podcasts 官方建議（±1）。Spotify 官方沒有給 Podcast 數字；它的 −14 是播音樂用的，不要說成 Spotify 對 Podcast 的建議。YouTube 沒公布，−14 是外界實測。−19 是單聲道 Podcast，−23 是廣播" },
      reset: FLAG,
    }),
    run: setSound,
  },
  autoTool,
  {
    name: "set_mic",
    description: "分軌的麥克風（一人一支）：mic 是 get_timeline 列的代號，改 name、gain_db、muted、locked（鎖住就不能只改它的某一段，也拿不掉；鎖是使用者上的，他說要解才解）。只改某一段：再給 from、to 或 start、end（或 selection: true 用選取的），muted 靜音那一段，clear 回到沒改過。listen：mix 聽混音、mics 聽各支麥克風。solo 播放時只聽這一支；remove 拿掉這一條；remove_empty 拿掉所有空的聲道。",
    inputSchema: S({ mic: { type: "string" }, name: { type: "string" }, gain_db: lim([GAIN.min, GAIN.max, GAIN.step]), muted: FLAG, locked: FLAG, clear: FLAG, selection: FLAG, solo: FLAG, remove: FLAG, remove_empty: FLAG, ...WHERE, listen: { type: "string", enum: ["mix", "mics"] } }),
    run: setMic,
    when: (id) => !!useEdits.getState().stems[id]?.list.length,
  },
  { name: "check_audio", description: "程式掃過整集，列出破音、忽大忽小、太長的停頓在哪裡。破音和忽大忽小看的都是調整、修復過後，輸出會有的聲音。這是量的，不是聽的。", inputSchema: S({}),
    run: checkAudio,
    later: async (id, _args, wait) => {
      open(id);
      wait.busy(tr("在查有沒有破音…"));
      await Promise.race([readClips(id), new Promise((r) => setTimeout(r, CLIPS_WAIT_MS))]);
      return checkAudio(id);
    },
  },
];

