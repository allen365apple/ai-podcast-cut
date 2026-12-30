// 最後更新：2026-12-31 04:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：改專案名稱重新整理之後也退得回去
// 時間軸和聲音以外的事，做成 AI 能用的工具。改到內容的（名稱、詞表、上架資料）各是一筆復原；
// 只改看法的（速率、縮放、面板）不算剪輯，回答裡講原本是什麼，要改回去再設一次。
// 輸出、上架、刪檔、付費、改允許權限都不在這裡：只幫忙設好或打開，最後一下是人按。
import { allPresets, LOUDNESS_TARGETS, parseUserPresets, saveUserPreset, toStored, type ExportDraft, type ExportPreset } from "../analysis/exportPresets";
import { effectiveBitDepth } from "../analysis/convertPlan";
import { FORMATS, hasRates, RATES as QUALITY, RENDER_FORMATS, type BitDepth, type Rate, type RenderFormat } from "../analysis/formats";
import { fromSettings, mergeGlossary, parseGlossary, serializeGlossary, tidy, toSettings, type Entry } from "../analysis/glossary";
import { applySections } from "../analysis/outline";
import { CHAPTER_TITLE_MAX, chapterLines, EMPTY_META, episodeFromName, META_MAX, type Meta } from "../analysis/shownotes";
import { api, errMessage } from "../api";
import { setRate } from "../engine/player";
import { t as tr } from "../i18n";
import { handoffOf } from "../pipeline/shownotes";
import { stemsOf } from "../pipeline/stems";
import { RATES } from "../preview/shuttle";
import { cleanName, fileSafe } from "../project/format";
import { useChapterFold } from "../store/chapterFold";
import { shownChapters } from "../store/chapters";
import { openDialog, useDialogs, type DialogPropMap } from "../store/dialogs";
import { ALLOWED, docked, floated, homed, resized, SIZES, useDock, type Area, type PanelId } from "../store/dock";
import { useEdits } from "../store/edits";
import { useJobs } from "../store/jobs";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { packNow, putPack, usePublish, type PublishState } from "../store/shownotes";
import { useSound } from "../store/sound";
import { useSoundPanel } from "../store/soundPanel";
import { clampZoom, markedRange, useTimeline, ZOOM_STEP } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { TEXT_GAP, TEXT_SIZE, useUi, type TextView } from "../store/ui";
import { formatDuration } from "../time";
import { pickOpenFile, toast } from "../ui";
import { MAX_ROW_H, MIN_ROW_H } from "../timeline/geometry";
import { trackName } from "../tracks/names";
import { among, bool, given, int, need, num, NUM, obj, open, step, swap, swapKind, text, timeOf, ToolError, type Args, type ToolOut, type ToolSpec } from "./kit";

const S = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const FLAG = { type: "boolean" } as const;
const STR = { type: "string" } as const;
const one = (values: readonly unknown[]) => ({ enum: [...values] });

// ---- 專案名稱 ----

const bare = (file: string) => file.replace(/\.[^.]+$/, "");
const episodeOf = (mediaId: string) => useProject.getState().media.find((m) => m.id === mediaId)?.name ?? "";

const nameNow = () => useProject.getState().name;
const setName = (v: string | null) => useProject.getState().setName(v);
swapKind("name", nameNow, setName);

function renameProject(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  const file = bare(episodeOf(mediaId));
  const want = cleanName(args.name);
  if (!want && !bool(args.clear)) throw new ToolError("要給 name，或 clear: true 改回用錄音的檔名。");
  const name = want && want !== file ? want : null;
  if (!swap(mediaId, "改專案名稱", nameNow, setName, name, "name")) throw new ToolError(`沒有變化：本來就叫「${name ?? file}」。`);
  return { edit: true, label: tr("專案名稱改成「{name}」", { name: name ?? file }), text: `改好了，現在叫「${name ?? file}」。輸出的檔名也會用這個名字；原本的錄音檔沒有動。` };
}

// ---- 輸出視窗 ----

const WANT = { both: "聲音＋字幕", audio: "只有聲音", srt: "只有字幕" } as const;
const QUALITY_NAME: Record<Rate, string> = { standard: "標準", small: "檔案小", best: "最高" };

function prepareExport(mediaId: string, args: Args): ToolOut {
  const { tl, d } = open(mediaId);
  if (useJobs.getState().jobs.some((j) => j.kind === "render" && (j.status === "running" || j.status === "queued"))) throw new ToolError("正在輸出，等它做完再設。");
  const presets = allPresets(parseUserPresets(useSettings.getState().s.export_presets));
  const q = text(args.preset, 80);
  const preset = q ? presets.find((p) => p.id === q || p.label === q) : undefined;
  if (q && !preset) throw new ToolError(`preset 只有：${presets.map((p) => `${p.id}（${p.label}）`).join("、")}。`);

  const mine: ExportDraft = {};
  const what = among(args.what, "what", Object.keys(WANT) as (keyof typeof WANT)[]);
  if (what && what !== "audio" && !useTranscript.getState().byMedia[mediaId]?.sentences.length) throw new ToolError("還沒有逐字稿，不能存字幕。");
  if (what) mine.what = what;
  if (preset) Object.assign(mine, { preset: preset.id, format: preset.format, rate: preset.rate ?? "standard", bitDepth: preset.bitDepth ?? 16, targetLufs: preset.targetLufs, leveling: preset.leveling, stems: preset.stems } satisfies ExportDraft);
  const format = among<RenderFormat>(args.format, "format", RENDER_FORMATS);
  if (format) mine.format = format;
  const rate = among<Rate>(args.quality, "quality", QUALITY);
  if (rate) mine.rate = rate;
  const depth = step(args.bit_depth, "bit_depth", [16, 24, 32]) as BitDepth | undefined;
  if (depth) mine.bitDepth = depth;
  const target = step(args.target_lufs, "target_lufs", LOUDNESS_TARGETS.map((x) => x.value));
  if (target !== undefined) mine.targetLufs = target;
  for (const [key, to] of [["leveling", "leveling"], ["keep_dynamics", "preserveDynamics"], ["stems", "stems"]] as const) {
    const v = bool(args[key]);
    if (v !== undefined) mine[to] = v;
  }
  if (given(args.file_name)) {
    const name = fileSafe(text(args.file_name, 120).replace(new RegExp(`\\.(${[...RENDER_FORMATS, "srt"].join("|")})$`, "i"), ""));
    if (!name) throw new ToolError("file_name 不能是空的。");
    mine.name = name;
  }

  const keepAs = text(args.save_as, 40);
  if (keepAs && presets.some((p) => p.label === keepAs)) throw new ToolError(`已經有叫「${keepAs}」的預設了，換一個名字；要改掉原本那個，請使用者在視窗的「進階」裡按「另存」。`);

  // 視窗已經開著：上次設好的留著，只換這次講的
  const opened = useDialogs.getState().stack.find((e) => e.id === "render")?.props as DialogPropMap["render"] | undefined;
  let range = opened ? (opened.range ?? null) : markedRange(d.outMs);
  if (given(args.start) || given(args.end)) {
    const r = { startMs: given(args.start) ? timeOf(args.start, "start") : 0, endMs: given(args.end) ? Math.min(timeOf(args.end, "end"), d.outMs) : d.outMs };
    if (r.endMs - r.startMs < 100) throw new ToolError(`這一段不對：end 要比 start 晚，成品長 ${formatDuration(d.outMs)}。`);
    range = r;
    Object.assign(mine, { span: true, whole: false });
  } else if (among(args.range, "range", ["all", "marks"]) === "all") mine.whole = true;
  else if (args.range === "marks") {
    range = markedRange(d.outMs);
    if (!range) throw new ToolError("現在沒有標入點和出點。");
    Object.assign(mine, { span: false, whole: false });
  }
  const draft: ExportDraft = { ...opened?.draft, ...mine };
  const part = !draft.whole && range && (range.startMs > 0 || range.endMs < d.outMs) ? range : null;
  if (draft.stems && (part || stemsOf(tl).length < 2)) {
    if (bool(args.stems)) throw new ToolError(part ? "只輸出一段的時候不能另存分軌。" : "只有一條軌有聲音，沒有東西可以分軌。");
    draft.stems = false;
  }
  const f = draft.format ?? "mp3";
  let saved = false;
  if (keepAs) {
    const p = useProject.getState();
    const user = parseUserPresets(useSettings.getState().s.export_presets);
    const shape = { format: f, targetLufs: draft.targetLufs ?? (p.targetLufs || useSettings.getState().s.target_lufs || -16), leveling: draft.leveling ?? p.leveling, stems: draft.stems ?? false, rate: draft.rate ?? "standard", bitDepth: effectiveBitDepth(f, draft.bitDepth ?? 16) ?? 16 } satisfies Partial<ExportPreset>;
    const next = saveUserPreset(user, keepAs, shape);
    const get = () => useSettings.getState().s.export_presets;
    saved = swap(mediaId, "存輸出預設", get, (v) => void useSettings.getState().save({ export_presets: v }), next.map(toStored) as ReturnType<typeof get>);
    // 視窗裡直接顯示剛存的那一個
    draft.preset = next[next.length - 1].id;
    Object.assign(draft, shape);
  }
  openDialog("render", { range, draft });

  const says = [
    part ? `${formatDuration(part.startMs)}–${formatDuration(part.endMs)}` : "整集",
    draft.what ? WANT[draft.what] : "",
    draft.what === "srt" ? "" : `${FORMATS[f].label}${hasRates(f) ? `（${QUALITY_NAME[draft.rate ?? "standard"]}）` : draft.bitDepth && draft.bitDepth !== 16 ? `（${draft.bitDepth}-bit）` : ""}`,
    draft.targetLufs !== undefined ? `目標響度 ${draft.targetLufs} LUFS` : "",
    draft.leveling === undefined ? "" : `逐段平衡${draft.leveling ? "開" : "關"}`,
    draft.preserveDynamics ? "不壓縮" : "",
    draft.stems ? "另存分軌" : "",
    draft.name ? `檔名「${draft.name}」` : "",
  ].filter(Boolean);
  const manual = draft.targetLufs !== undefined && typeof useEdits.getState().sounds[mediaId]?.gainDb === "number";
  const kept = saved ? `存成輸出預設「${keepAs}」了，以後可以直接選；要刪掉它由使用者在「進階」裡按。` : "";
  return { ...(saved ? { edit: true } : {}), label: saved ? tr("存成輸出預設「{name}」，打開輸出視窗", { name: keepAs }) : tr("打開輸出視窗，先設好選項"), text: `${kept}輸出視窗打開了，設成：${says.join("、")}。還沒有輸出：請使用者看一下，自己按「輸出」。${manual ? "注意：總音量是手動的，目標響度不會生效；要照目標就先用 set_sound 把 master_gain_db 設成 auto。" : ""}這些只管這一次輸出，不會改到專案。` };
}

// ---- 畫面怎麼看 ----

const VIEWS: Record<TextView, string> = { focus: "只亮現在這句", line: "一句一行", para: "一段一段" };
const PANEL: Record<string, { id: PanelId; name: string }> = {
  media: { id: "media", name: "媒體" },
  transcript: { id: "transcript", name: "逐字稿" },
  chapters: { id: "chapters", name: "章節" },
  sound: { id: "tools", name: "聲音" },
  effects: { id: "effects", name: "效果" },
  timeline: { id: "timeline", name: "時間軸" },
  ai: { id: "ai", name: "AI 助手" },
};
const PLACE = { left: "左邊", right: "右邊", top: "上排", bottom: "下排", float: "浮著", home: "原位" } as const;
const SIZE = { wider: "寬一點", narrower: "窄一點", taller: "高一點", shorter: "矮一點", reset: "恢復原本的大小" } as const;
const ZOOM = { fit: "符合畫面", in: "放大", out: "縮小" } as const;

/** 現在看得到哪幾塊（跟 ProShell 同一個算法）。 */
function shown(): Set<PanelId> {
  const { railOpen, aiOpen } = useUi.getState();
  const { sound, effect } = useSoundPanel.getState();
  return new Set<PanelId>(["media", "transcript", "timeline", ...(railOpen ? (["chapters"] as const) : []), ...(sound ? (["tools"] as const) : []), ...(effect ? (["effects"] as const) : []), ...(aiOpen ? (["ai"] as const) : [])]);
}

function showPanel(id: PanelId, on: boolean): void {
  if (id === "chapters") useUi.getState().setRailOpen(on);
  else if (id === "tools" || id === "effects") useSoundPanel.getState()[on ? "show" : "hide"](id === "tools" ? "sound" : "effect");
  if (on) useDock.getState().raise(id);
}

const nudge = (v: unknown, name: string, now: number, by: number): number | undefined => (v === "bigger" ? now + by : v === "smaller" ? now - by : num(v, name));

function setView(mediaId: string, args: Args): ToolOut {
  const { tl, d } = open(mediaId);
  const did: string[] = [];
  const todo: (() => void)[] = [];
  /** 先全部檢查過再動手：有一樣給錯就整個不做，不會做一半。 */
  const plan = (say: string, run: () => void) => void (did.push(say), todo.push(run));
  const ui = useUi.getState();
  const line = useTimeline.getState();

  const speed = step(args.speed, "speed", RATES);
  if (speed !== undefined) plan(`播放速率 ${speed}×（原本 ${usePlayback.getState().rate}×）`, () => setRate(speed));
  const zoom = among(args.zoom, "zoom", Object.keys(ZOOM) as (keyof typeof ZOOM)[]);
  if (zoom === "fit") plan("時間軸看整集", () => useTimeline.getState().pxPerSec !== null && useTimeline.getState().toggleFit());
  else if (zoom) plan(`時間軸${ZOOM[zoom]}`, () => line.zoomBy(zoom === "in" ? ZOOM_STEP : 1 / ZOOM_STEP));
  if (given(args.start) || given(args.end)) {
    const [a, b] = [given(args.start) ? timeOf(args.start, "start") : 0, given(args.end) ? Math.min(timeOf(args.end, "end"), d.outMs) : d.outMs];
    if (b - a < 100) throw new ToolError(`end 要比 start 晚，成品長 ${formatDuration(d.outMs)}。`);
    plan(`時間軸放大到 ${formatDuration(a)}–${formatDuration(b)}`, () => {
      line.setPxPerSec(clampZoom((line.viewWidth * 800) / (b - a), line.fitPxPerSec));
      line.setViewStart(a - (b - a) * 0.12);
    });
  }
  const view = among(args.transcript_view, "transcript_view", Object.keys(VIEWS) as TextView[]);
  if (view) plan(`逐字稿${VIEWS[view]}（原本${VIEWS[ui.textView]}）`, () => ui.setTextView(view));
  // 「大一點」只動一小格：讓 AI 自己猜數字會一次跳太多
  const size = nudge(args.text_size, "text_size", ui.textSize, 3);
  if (size !== undefined) plan(`逐字稿字級 ${Math.max(TEXT_SIZE.min, Math.min(TEXT_SIZE.max, Math.round(size)))}（原本 ${ui.textSize}）`, () => ui.setTextSize(size));
  const gap = nudge(args.line_gap, "line_gap", ui.textGap, 15);
  if (gap !== undefined) plan(`逐字稿行距 ${Math.max(TEXT_GAP.min, Math.min(TEXT_GAP.max, Math.round(gap)))}%（原本 ${ui.textGap}%）`, () => ui.setTextGap(gap));
  const listen = among(args.listen, "listen", ["before", "after"]);
  if (listen) {
    if (!useEdits.getState().sounds[mediaId]) throw new ToolError("還沒有調過整集的聲音，沒有處理前後可以比。");
    plan(`現在聽的是${listen === "before" ? "處理前" : "處理後"}（只影響播放，不影響輸出）`, () => useSound.setState({ dry: listen === "before" }));
  }

  const name = among(args.panel, "panel", Object.keys(PANEL));
  if (name) {
    const { id, name: say } = PANEL[name];
    const show = bool(args.show);
    const place = among(args.place, "place", Object.keys(PLACE) as (keyof typeof PLACE)[]);
    const size = among(args.size, "size", SIZES);
    if (show === undefined && !place && !size) throw new ToolError("給了 panel 就要給 show、place 或 size。");
    if (size && (show !== undefined || place)) throw new ToolError("size 要分開給：先打開或換好位置，再調大小。");
    if (size) {
      const now = shown();
      if (!now.has(id)) throw new ToolError(`「${say}」現在關著，先打開再調大小。`);
      const { layout, view } = useDock.getState();
      const next = resized(layout, id, size, view.w, view.h, now);
      if (typeof next === "string") throw new ToolError(next === "full" ? `「${say}」在這個位置本來就從上到下佔滿，不能調高度。` : next === "limit" ? `「${say}」已經不能再${SIZE[size]}了。` : "現在看不到剪輯畫面，不能調大小。");
      plan(`「${say}」${SIZE[size]}`, () => {
        useDock.getState().set(() => next);
        useDock.getState().keep();
      });
    }
    if (show !== undefined && ["media", "transcript", "timeline", "ai"].includes(id)) throw new ToolError(id === "ai" ? "AI 助手這一塊要使用者自己開關，不然這段對話會看不到。" : `「${say}」一直都在，不能關掉。`);
    if (show === false && place) throw new ToolError("關掉的時候不用給 place。");
    if (place && place !== "home" && !ALLOWED[id].includes(place)) throw new ToolError(`「${say}」只能放在：${ALLOWED[id].join("、")}。`);
    if (show !== undefined) plan(`${show ? "打開" : "關掉"}「${say}」`, () => showPanel(id, show));
    if (place)
      plan(`「${say}」放到${PLACE[place]}`, () => {
        const { set, keep } = useDock.getState();
        set((l) => (place === "float" ? floated(l, id) : place === "home" ? (l.floating.includes(id) ? homed(l, id) : l) : docked(l, id, place as Area, Number.MAX_SAFE_INTEGER, shown())));
        keep();
      });
  } else if (given(args.show) || given(args.place) || given(args.size)) throw new ToolError(`要給 panel：${Object.keys(PANEL).join("、")}。`);

  if (given(args.track) || given(args.track_height)) {
    const n = int(args.track);
    const x = n === null ? undefined : tl.tracks[n - 1];
    if (!x) throw new ToolError(`track 要是 1 到 ${tl.tracks.length}。`);
    const auto = args.track_height === "auto";
    const h = auto ? null : num(args.track_height, "track_height");
    if (h === undefined) throw new ToolError('要給 track_height：'+`${MIN_ROW_H} 到 ${MAX_ROW_H}`+'，或 "auto"。');
    const px = h === null ? null : Math.max(MIN_ROW_H, Math.min(MAX_ROW_H, h));
    plan(`「${trackName(tl, x.id)}」${px === null ? "回到預設高度" : `高度 ${Math.round(px)}`}`, () => line.setRowH(x.id, px));
  }
  const fold = bool(args.fold_mics);
  if (fold !== undefined) {
    if (!useEdits.getState().stems[mediaId]?.list.length) throw new ToolError("這個錄音沒有分軌的麥克風。");
    plan(fold ? "麥克風收起來，只看混音" : "展開麥克風", () => useTimeline.getState().laneFold.includes(mediaId) !== fold && line.toggleLaneFold(mediaId));
  }

  const chapters = among(args.chapter_view, "chapter_view", ["color", "free"]);
  if (chapters) plan(`章節看${chapters === "color" ? "照顏色的" : "AI 自己分的"}那一份`, () => useOutline.getState().setView(mediaId, chapters));
  const wide = bool(args.expand_chapters);
  if (wide !== undefined)
    plan(wide ? "章節全部展開" : "章節全部收合", () => {
      const { t } = need(mediaId);
      const [main, sections] = [outlineOf(mediaId), useEdits.getState().sections[mediaId] ?? []];
      const { parts } = shownChapters(main, freeOutlineOf(mediaId), sections, useOutline.getState().view[mediaId] ?? "color", applySections(main, sections, t));
      useChapterFold.getState().setAll(mediaId, wide ? parts.filter((p) => p.points.length).map((p) => p.id) : []);
    });

  if (!todo.length) throw new ToolError("要給一樣要改的。");
  for (const run of todo) run();
  return { label: tr("畫面：{what}", { what: did.join("、") }), text: `好了：${did.join("、")}。只改看的和聽的方式，剪輯沒有動；要改回去就再設一次。` };
}

// ---- 詞表 ----

const LIST_MAX = 200;
const words = (): Entry[] => fromSettings(useSettings.getState().s.hotwords, useSettings.getState().s.corrections);
const key = (s: string) => s.trim().toLowerCase();
const listIn = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,，、;；]+/) : []).map((x) => text(x, 60)).filter(Boolean);

function editGlossary(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  const act = among(args.action, "action", ["list", "add", "remove"]) ?? "list";
  const now = words();
  const right = text(args.right, 60);
  const wrongs = listIn(args.wrongs);
  if (act === "list") {
    const q = key(text(args.query, 60));
    const hits = q ? now.filter((e) => [e.right, ...e.wrongs.map((w) => w.text)].some((x) => key(x).includes(q))) : now;
    const more = hits.length > LIST_MAX ? `\n（還有 ${hits.length - LIST_MAX} 個沒列，用 query 找）` : "";
    return { label: tr("看詞表"), text: hits.length ? `詞表 ${hits.length} 個（正確寫法 = 常聽錯成；後面有 ? 的要看上下文，不自動改）：\n${serializeGlossary(hits.slice(0, LIST_MAX))}${more}` : q ? `詞表裡沒有「${q}」。` : "詞表是空的。" };
  }
  if (!right) throw new ToolError("要給 right（正確的寫法）。");
  const at = now.findIndex((e) => key(e.right) === key(right));
  let next: Entry[];
  if (act === "add") next = mergeGlossary(now, parseGlossary(`${right.replace(/[=＝]/g, "")}${wrongs.length ? ` = ${wrongs.join("、")}` : ""}`));
  else {
    if (at < 0) throw new ToolError(`詞表裡沒有「${right}」。`);
    const drop = new Set(wrongs.map((w) => key(w.replace(/[?？]+$/, ""))));
    next = wrongs.length ? now.map((e, i) => (i === at ? { ...e, wrongs: e.wrongs.filter((w) => !drop.has(key(w.text))) } : e)) : now.filter((_, i) => i !== at);
  }
  const get = () => ({ hotwords: useSettings.getState().s.hotwords ?? "", corrections: useSettings.getState().s.corrections ?? "" });
  const set = (v: { hotwords: string; corrections: string }) => void useSettings.getState().save(v);
  // 只是存法整理過、內容一樣的不算改
  if (serializeGlossary(tidy(next)) === serializeGlossary(now) || !swap(mediaId, "改詞表", get, set, toSettings(next))) throw new ToolError(act === "add" ? "沒有變化：詞表裡已經有了，或那個錯字已經對到別的詞。" : "沒有變化。");
  const line = words().find((e) => key(e.right) === key(right));
  return act === "add"
    ? { edit: true, label: tr("詞表加上「{word}」", { word: right }), text: `加好了：${line ? serializeGlossary([line]) : right}。之後辨識會照這個寫；這一集的逐字稿還沒改，要改用 fix_words。只改這台電腦的詞表，團隊共用的那一份沒有動。` }
    : { edit: true, label: tr("詞表拿掉「{word}」", { word: wrongs.length ? wrongs.join("、") : right }), text: `拿掉了${wrongs.length ? `「${right}」的錯字：${wrongs.join("、")}` : `「${right}」`}。只改這台電腦的詞表，團隊共用的那一份沒有動。` };
}

// ---- 上架資料 ----

const META: Record<string, { key: keyof Meta; name: string }> = {
  episode_no: { key: "episodeNo", name: "集數" },
  guests: { key: "guests", name: "來賓" },
  sponsor: { key: "sponsor", name: "工商" },
  links: { key: "links", name: "連結" },
  notes: { key: "notes", name: "其他交代" },
};
const NONE: PublishState = { meta: EMPTY_META, result: null, picked: 0, output: null, chapterTitles: {} };
const deskOf = (mediaId: string) => usePublish.getState().byMedia[mediaId] as PublishState | undefined;

/** 上架台左邊列的章節（名字是上架用的，改了不動剪輯台的）。 */
function deskChapters(mediaId: string) {
  const hand = handoffOf(mediaId);
  const { pack } = usePublish.getState();
  return chapterLines(hand?.hints ?? [], { titles: deskOf(mediaId)?.chapterTitles, first: (hand?.teaser ? pack?.teaser : pack?.plain) ?? "", start: hand?.teaser ? tr("精華片段") : tr("開場") });
}

function deskText(mediaId: string): string {
  const s = deskOf(mediaId) ?? NONE;
  const guess = episodeFromName(episodeOf(mediaId));
  const rows = deskChapters(mediaId);
  return [
    ...Object.entries(META).map(([k, m]) => `${m.name}（${k}）：${s.meta[m.key].trim() || (k === "episode_no" && guess ? `空的，會用檔名認出來的 ${guess}` : "空的")}`),
    rows.length ? `章節（上架用的名字）：\n${rows.map((l, i) => `${i + 1}. ${l.time} ${l.title}`).join("\n")}` : "章節：還沒分。",
    s.result ? `標題：\n${s.result.titles.map((x, i) => `${i + 1}. ${x.text}${i === s.picked ? "（現在用這個）" : ""}`).join("\n")}\n節目描述（description）：\n${s.result.description}\n貼文（post）：\n${s.result.post}` : "文案：還沒寫（要使用者在上架台按「寫文案」）。",
  ].join("\n");
}

/** 選一個規則包檔（.json）換上。選檔是人選的，換錯了按復原就回到原本那一份。 */
function importRules(mediaId: string): ToolOut {
  void (async () => {
    const file = await pickOpenFile([{ name: tr("上架規則包（JSON）"), extensions: ["json"] }]);
    if (!file) return;
    const [doc] = await api.timelineFileRead(file);
    const was = packNow();
    const why = usePublish.getState().importPack(doc?.text ?? "");
    if (why) return void toast.error(tr(why));
    const now = packNow();
    useEdits.getState().note(mediaId, "換上架規則包", { undo: () => putPack(was), redo: () => putPack(now) });
    toast.success(tr("規則包換好了，下次寫文案就照它的規則"));
  })().catch((e) => toast.error(errMessage(e)));
  return { label: tr("打開選檔視窗"), text: "選檔視窗打開了，使用者選好規則包（.json）就會換上；他按取消就不會換，不要說已經換好了。" };
}

function publishInfo(mediaId: string, args: Args): ToolOut {
  need(mediaId);
  if (bool(args.import_rules)) return importRules(mediaId);
  const was = deskOf(mediaId) ?? NONE;
  const did: string[] = [];
  const meta = { ...was.meta };
  for (const [k, m] of Object.entries(META)) {
    if (args[k] === undefined || args[k] === null) continue;
    meta[m.key] = text(typeof args[k] === "number" ? String(args[k]) : args[k], k === "episode_no" ? 20 : META_MAX);
    did.push(m.name);
  }
  let { result, picked } = was;
  const title = int(args.pick_title);
  if (given(args.pick_title) || given(args.description) || given(args.post)) {
    if (!result) throw new ToolError("還沒寫文案，沒有標題、描述和貼文可以改。請使用者到上架台按「寫文案」。");
    if (given(args.pick_title)) {
      if (title === null || title < 1 || title > result.titles.length) throw new ToolError(`pick_title 要是 1 到 ${result.titles.length}。`);
      picked = title - 1;
      did.push("挑標題");
    }
    const [description, post] = [text(args.description, 20_000), text(args.post, 20_000)];
    if (description) did.push("節目描述");
    if (post) did.push("貼文");
    if (description || post) result = { ...result, ...(description ? { description } : {}), ...(post ? { post } : {}) };
  }
  const chapterTitles = { ...was.chapterTitles };
  const asked = (Array.isArray(args.chapter_titles) ? args.chapter_titles : []).map(obj);
  if (asked.length) {
    const rows = deskChapters(mediaId);
    for (const x of asked) {
      const n = int(x.chapter);
      const row = n === null ? undefined : rows[n - 1];
      if (!row) throw new ToolError(rows.length ? `chapter 要是 1 到 ${rows.length}。` : "還沒分章節。");
      const v = text(x.title, CHAPTER_TITLE_MAX);
      if (v) chapterTitles[row.id] = v;
      else delete chapterTitles[row.id];
    }
    did.push("章節名字");
  }
  if (!did.length) return { label: tr("看上架資料"), text: deskText(mediaId) };
  const set = (v: PublishState | undefined) =>
    usePublish.setState((s) => {
      const { [mediaId]: _old, ...rest } = s.byMedia;
      return { byMedia: v ? { ...rest, [mediaId]: v } : rest };
    });
  if (!swap(mediaId, "改上架資料", () => deskOf(mediaId), set, { ...was, meta, result, picked, chapterTitles })) throw new ToolError("沒有變化：本來就是這樣。");
  const what = did.join("、");
  return { edit: true, label: tr("上架資料：{what}", { what }), text: `改好了：${what}。還沒有上架，也沒有送到任何地方；使用者按「上架」就會看到。` };
}

export const DESK_TOOLS: ToolSpec[] = [
  {
    name: "rename_project",
    description: "改專案的名稱（畫面最上面那個，輸出的檔名也用它）。clear: true 改回用錄音的檔名。",
    inputSchema: S({ name: STR, clear: FLAG }),
    run: renameProject,
  },
  {
    name: "prepare_export",
    description:
      "打開輸出視窗並先設好選項，最後的「輸出」由使用者按。只給他講到的：what（both 聲音檔＋SRT 字幕檔，一次兩個都存，這是預設；audio 只要聲音；srt 只要字幕）；range（all 整集、marks 入點到出點）或 start、end 只出一段；preset（youtube-talk、podcast、music-platform、broadcast、editorial，或他自己存的名字）；format；quality（mp3、m4a 的音質：standard、small 檔案小、best 最高）；bit_depth（wav、flac、aiff）；target_lufs；leveling 逐段平衡；keep_dynamics 不壓縮；stems 另存分軌；file_name；save_as 把這一組選項存成新的輸出預設（他說要存才給名字）。視窗開著時再呼叫一次，會留著你之前設的、換掉這次講的（他自己在視窗裡改的不會留）。",
    inputSchema: S({
      what: { type: "string", ...one(Object.keys(WANT)) },
      range: { type: "string", ...one(["all", "marks"]) },
      start: STR,
      end: STR,
      preset: STR,
      format: { type: "string", ...one(RENDER_FORMATS) },
      quality: { type: "string", ...one(QUALITY) },
      bit_depth: { type: "integer", ...one([16, 24, 32]) },
      target_lufs: { type: "number", ...one(LOUDNESS_TARGETS.map((x) => x.value)) },
      leveling: FLAG,
      keep_dynamics: FLAG,
      stems: FLAG,
      file_name: STR,
      save_as: STR,
    }),
    run: prepareExport,
  },
  {
    name: "set_view",
    description:
      'speed 播放速率；zoom 時間軸縮放，或給 start、end 放大到那一段；listen 聽整集聲音處理前（before）還是處理後（after）；transcript_view 逐字稿怎麼排（focus 只亮現在這句、line 一句一行、para 一段一段）、text_size 字級、line_gap 行距 %（使用者說大一點、小一點就給 bigger、smaller；講了數字才給數字）；panel 配 show 開關面板、配 place 換位置（home 是浮著的停回去）、配 size 調大小（wider、narrower、taller、shorter，還不夠就再呼叫一次；reset 恢復原本）；track（第幾條）配 track_height 調軌道高度（像素，"auto" 是預設）；fold_mics 收起麥克風；chapter_view 章節看照顏色（color）還是 AI 自己分（free）、expand_chapters 全部展開或收合。都只改看的和聽的，不動剪輯。',
    inputSchema: S({
      speed: { type: "number", ...one(RATES) },
      zoom: { type: "string", ...one(Object.keys(ZOOM)) },
      start: STR,
      end: STR,
      listen: { type: "string", ...one(["before", "after"]) },
      transcript_view: { type: "string", ...one(Object.keys(VIEWS)) },
      text_size: { type: ["number", "string"] },
      line_gap: { type: ["number", "string"] },
      panel: { type: "string", ...one(Object.keys(PANEL)) },
      show: FLAG,
      place: { type: "string", ...one(Object.keys(PLACE)) },
      size: { type: "string", ...one(SIZES) },
      track: NUM,
      track_height: { type: ["number", "string"] },
      fold_mics: FLAG,
      chapter_view: { type: "string", ...one(["color", "free"]) },
      expand_chapters: FLAG,
    }),
    run: setView,
  },
  {
    name: "edit_glossary",
    description: "詞表（人名、專有名詞的正確寫法，和常聽錯成什麼）：list 看（query 找某個詞）、add 加一個詞或替它加錯字、remove 拿掉整個詞（有給 wrongs 就只拿掉那幾個錯字）。wrongs 是常聽錯的寫法，後面加 ? 的不會自動改、只提醒。以後每一集都會用到；這一集逐字稿上的錯字用 fix_words 改。",
    inputSchema: S({ action: { type: "string", ...one(["list", "add", "remove"]) }, right: STR, wrongs: { type: "array", items: STR }, query: STR }),
    run: editGlossary,
  },
  {
    name: "publish_info",
    description: "上架要用的資料：什麼都不給就是看現在填了什麼、文案寫了什麼。要改就給：episode_no 集數、guests 來賓、sponsor 工商、links 連結、notes 其他交代（空字串是清掉）；chapter_titles 改上架用的章節名字（chapter 是第幾個，title 給空字串就改回原本的，不動剪輯台的章節）；文案寫好之後還能 pick_title 挑第幾個標題、改 description 和 post（要給改完的全文）。import_rules: true 打開選檔視窗，讓使用者選上架規則包換上。工商和連結只填使用者給你的原文，不要自己編。你不能替他上架或寫文案那一步，那要他自己按。",
    inputSchema: S({ episode_no: STR, guests: STR, sponsor: STR, links: STR, notes: STR, chapter_titles: { type: "array", items: S({ chapter: NUM, title: STR }, ["chapter", "title"]) }, pick_title: NUM, description: STR, post: STR, import_rules: FLAG }),
    run: publishInfo,
  },
];
