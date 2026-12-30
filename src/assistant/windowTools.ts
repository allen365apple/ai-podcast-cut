// 最後更新：2026-12-31 03:25（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：轉檔、合併、片頭片尾、字幕視窗先設好再打開；設定；背景工作
// 跟輸出同一套規矩：AI 只打開視窗、把選項設好，最後一下是人按。設定改得回來；選資料夾一定是人選。
import type { CaptionFormat } from "../analysis/captions";
import { describeConvert, DEFAULT_CONVERT } from "../analysis/convertPlan";
import { LOUDNESS_TARGETS } from "../analysis/exportPresets";
import { FORMATS, RENDER_FORMATS, type BitDepth, type RenderFormat } from "../analysis/formats";
import type { AppSettings } from "../api";
import { errMessage } from "../api";
import { MEDIA_EXTENSIONS } from "../brand";
import { t as tr } from "../i18n";
import { openDialog, useDialogs, type ConvertDraft, type MergeDraft, type MusicDraft } from "../store/dialogs";
import { useJobs, type JobKind } from "../store/jobs";
import { useProject, type MediaItem } from "../store/project";
import { useSettings } from "../store/settings";
import { activeModel, sizeText, useSpeech } from "../store/speech";
import { useTranscript } from "../store/transcript";
import { pickDirectory, pickOpenFiles, toast } from "../ui";
import { among, bool, editsSince, given, num, open, pastNow, step, swap, text, ToolError, type Args, type ToolOut, type ToolSpec, type Wait } from "./kit";
import { isOwnJob } from "./ownJobs";

const S = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const FLAG = { type: "boolean" } as const;
const STR = { type: "string" } as const;
const one = (values: readonly unknown[]) => ({ enum: [...values] });

const live = (kind: JobKind) => useJobs.getState().jobs.some((j) => j.kind === kind && (j.status === "running" || j.status === "queued"));
const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** 講到的檔（id 或檔名）→ 媒體清單裡的；"all" 是全部。 */
function filesIn(v: unknown): MediaItem[] {
  const { media } = useProject.getState();
  const asked = (Array.isArray(v) ? v : given(v) ? [v] : []).map((x) => text(x, 200)).filter(Boolean);
  if (asked.length === 1 && asked[0] === "all") return [...media];
  return asked.map((q) => {
    const hit = media.find((m) => m.id === q) ?? media.find((m) => m.name === q) ?? media.find((m) => m.name.toLowerCase().includes(q.toLowerCase()));
    if (!hit) throw new ToolError(`媒體清單裡沒有「${q}」。有的是：${media.map((m) => `「${m.name}」`).join("、")}。要用別的檔就給 pick: true，讓使用者選。`);
    return hit;
  });
}

const propsOf = <T>(id: "convert" | "merge" | "introOutro"): T | undefined => useDialogs.getState().stack.find((e) => e.id === id)?.props as T | undefined;
const ASK = "請使用者看一下，自己按";

// ---- 轉檔 ----

function convert(args: Args): ToolOut {
  if (live("convert")) throw new ToolError("正在轉檔，等它做完再設。");
  const was = propsOf<{ paths?: string[]; draft?: ConvertDraft }>("convert");
  const draft: ConvertDraft = { ...was?.draft };
  const format = among<RenderFormat>(args.format, "format", RENDER_FORMATS);
  if (format) draft.format = format;
  const depth = step(args.bit_depth, "bit_depth", [16, 24, 32]) as BitDepth | undefined;
  if (depth) {
    if (!FORMATS[draft.format ?? DEFAULT_CONVERT.format].bitDepths.length) throw new ToolError("這個格式沒有位元深度，wav、flac、aiff 才有。");
    draft.bitDepth = depth;
  }
  const rate = step(args.sample_rate, "sample_rate", [0, 44100, 48000]);
  if (rate !== undefined) draft.sampleRate = rate as 0 | 44100 | 48000;
  const channels = among(args.channels, "channels", ["auto", "mono", "stereo"]);
  if (channels) draft.channels = channels === "auto" ? 0 : channels === "mono" ? 1 : 2;
  const level = bool(args.normalize);
  if (level !== undefined) draft.targetLufs = level ? -16 : null;
  const copy = bool(args.copy_if_possible);
  if (copy !== undefined) draft.copyIfPossible = copy;
  const files = filesIn(args.files).map((m) => m.path);
  const paths = files.length ? files : (was?.paths ?? []);
  const what = describeConvert({ ...DEFAULT_CONVERT, ...draft });
  if (bool(args.pick)) {
    void pickOpenFiles([{ name: tr("音訊 / 影片"), extensions: MEDIA_EXTENSIONS }])
      .then((list) => list.length && openDialog("convert", { paths: [...new Set([...paths, ...list])], draft }))
      .catch((e) => toast.error(errMessage(e)));
    return { label: tr("打開選檔視窗"), text: `選檔視窗打開了。使用者選好，轉檔視窗就會帶著這些檔打開，設成：${what}；還沒有轉，要他自己按「開始轉檔」。` };
  }
  openDialog("convert", { paths, draft });
  return { label: tr("打開轉檔視窗，先設好選項"), text: `轉檔視窗打開了，設成：${what}；${paths.length ? `檔案：${paths.map(nameOf).join("、")}` : "還沒有檔案，要他按「加檔案」（或給 files、pick）"}。還沒有轉：${ASK}「開始轉檔」。要換存放的資料夾也是他在視窗裡選。` };
}

// ---- 合併 ----

const JOIN = { gap: "中間留空白", crossfade: "交越" } as const;

function merge(args: Args): ToolOut {
  if (live("merge")) throw new ToolError("正在合併，等它做完再設。");
  const draft: MergeDraft = { ...propsOf<{ draft?: MergeDraft }>("merge")?.draft };
  const files = filesIn(args.files);
  if (files.length) draft.media = [...new Set(files.map((m) => m.id))];
  const join = among(args.join, "join", Object.keys(JOIN) as (keyof typeof JOIN)[]);
  if (join) draft.join = join;
  const ms = num(args.join_ms, "join_ms");
  if (ms !== undefined) draft.joinMs = Math.round(ms / 50) * 50;
  const max = (draft.join ?? "gap") === "gap" ? 5000 : 3000;
  draft.joinMs = Math.max(0, Math.min(max, draft.joinMs ?? 500));
  const channels = among(args.channels, "channels", ["auto", "mono", "stereo"]);
  if (channels) draft.channels = channels === "auto" ? "auto" : channels === "mono" ? "1" : "2";
  const level = bool(args.normalize);
  if (level !== undefined) draft.level = level;
  openDialog("merge", { draft });
  const { media } = useProject.getState();
  const names = (draft.media ?? []).flatMap((id) => media.filter((m) => m.id === id).map((m) => m.name));
  return {
    label: tr("打開合併視窗，先設好選項"),
    text: `合併視窗打開了，設成：${JOIN[draft.join ?? "gap"]} ${draft.joinMs} 毫秒${draft.level ? "、拉到同一響度" : ""}${draft.channels && draft.channels !== "auto" ? (draft.channels === "1" ? "、單聲道" : "、立體聲") : ""}；${names.length ? `順序：${names.join("、")}` : "還沒有檔案"}。還沒有合併：${ASK}「合併」${names.length < 2 ? "（至少要兩個檔，別的檔他按「加檔案」加）" : ""}。`,
  };
}

// ---- 片頭片尾 ----

function music(mediaId: string, args: Args): ToolOut {
  const draft: MusicDraft = { ...propsOf<{ draft?: MusicDraft }>("introOutro")?.draft };
  const [file] = filesIn(args.files);
  if (file?.id === mediaId) throw new ToolError("這是主要的錄音，不能當片頭片尾音樂。");
  if (file) draft.media = file.id;
  const where = among(args.where, "where", ["intro", "outro"]);
  if (where) draft.where = where;
  const gain = num(args.gain_db, "gain_db");
  if (gain !== undefined) draft.gainDb = Math.max(-30, Math.min(0, Math.round(gain)));
  const duck = bool(args.duck);
  if (duck !== undefined) draft.duck = duck;
  openDialog("introOutro", { draft });
  const bed = useProject.getState().media.find((m) => m.id === draft.media) ?? useProject.getState().media.find((m) => m.id !== mediaId && m.probe);
  return { label: tr("打開片頭片尾視窗，先設好選項"), text: `片頭片尾視窗打開了，設成：${draft.where === "outro" ? "片尾" : "片頭"}、音量 ${draft.gainDb ?? -12} dB${draft.duck === false ? "" : "、講話時自動變小聲"}；${bed ? `音樂是「${bed.name}」` : "還沒有音樂檔，要他按「選音樂檔」"}。還沒有放：${ASK}「放上去」。使用者要你直接放、不用看視窗的話，用 add_audio。` };
}

// ---- 字幕 ----

const CAPTION = { srt: "SRT", vtt: "WebVTT", md: "Markdown", txt: "純文字" } as const;

function captions(mediaId: string, args: Args): ToolOut {
  if (!useTranscript.getState().byMedia[mediaId]?.sentences.length) throw new ToolError("這個錄音還沒有逐字稿，沒有字幕可以存。");
  const format = among<CaptionFormat>(args.format, "format", Object.keys(CAPTION) as CaptionFormat[]) ?? "srt";
  openDialog("captions", { format });
  return { label: tr("打開字幕視窗，先選好格式"), text: `字幕視窗打開了，格式是 ${CAPTION[format]}，內容照剪好的樣子。還沒有存：${ASK}「存檔」或「複製」。` };
}

const WINDOW = { convert: (_: string, a: Args) => convert(a), merge: (_: string, a: Args) => merge(a), intro_outro: music, captions } as const;

function prepareWindow(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  const w = among(args.window, "window", Object.keys(WINDOW) as (keyof typeof WINDOW)[]);
  if (!w) throw new ToolError(`要給 window：${Object.keys(WINDOW).join("、")}。`);
  return WINDOW[w](mediaId, args);
}

// ---- 設定 ----

const LANG = { zh: "中文（可夾英文）", en: "英文", ja: "日文", auto: "自動判斷" } as const;
const settings = () => useSettings.getState().s;
const pickKeys = <K extends keyof AppSettings>(...keys: K[]) => () => Object.fromEntries(keys.map((k) => [k, settings()[k] ?? null])) as Pick<AppSettings, K>;
const put = (v: Partial<AppSettings>) => void useSettings.getState().save(v);

function settingsText(): string {
  const { models } = useSpeech.getState();
  const now = activeModel(models);
  const s = settings();
  return [
    `語音辨識模型：${now?.name ?? s.asr_model}${now && !now.path ? `（還沒下載，按下辨識才會抓 ${sizeText(now.size_mb)}）` : ""}。能選的：${models?.rows.map((m) => `${m.name}（${m.path ? "已經在電腦裡" : `要下載 ${sizeText(m.size_mb)}`}）`).join("、") ?? "現在查不到"}。`,
    `辨識語言：${LANG[s.asr_language as keyof typeof LANG] ?? s.asr_language}。`,
    `新專案的目標響度：${s.target_lufs} LUFS。`,
    `輸出資料夾：${s.output_dir ?? "跟音檔放一起"}。`,
  ].join("\n");
}

async function changeSettings(mediaId: string, args: Args, _wait?: Wait): Promise<ToolOut> {
  open(mediaId);
  await useSpeech.getState().refresh().catch(() => {});
  open(mediaId);
  const { models } = useSpeech.getState();
  const before = pastNow();
  const did: string[] = [];
  // 先全部檢查過再改：有一樣給錯就整個不動
  const q = text(args.speech_model, 80);
  const model = q ? models?.rows.find((m) => m.name === q) : undefined;
  if (q && !model) throw new ToolError(models ? `speech_model 只有：${models.rows.map((m) => m.name).join("、")}。` : "現在查不到有哪些模型，請使用者到設定裡選。");
  const lang = among(args.speech_language, "speech_language", Object.keys(LANG) as (keyof typeof LANG)[]);
  const lufs = step(args.default_lufs, "default_lufs", LOUDNESS_TARGETS.map((x) => x.value));
  const folder = among(args.output_folder, "output_folder", ["pick", "beside"]);
  if (model && swap(mediaId, "改語音辨識模型", pickKeys("asr_model", "asr_model_dir"), (v) => (put(v), void useSpeech.getState().refresh()), model.known ? { asr_model: model.name, asr_model_dir: settings().asr_model_dir ?? null } : { asr_model: "folder", asr_model_dir: model.path }))
    did.push(`辨識模型 ${model.name}${model.path ? "" : `（還沒下載，下次按語音辨識會先抓 ${sizeText(model.size_mb)}，要跟使用者說）`}`);
  if (lang && swap(mediaId, "改辨識語言", pickKeys("asr_language"), put, { asr_language: lang })) did.push(`辨識語言${LANG[lang]}`);
  if (lufs !== undefined && swap(mediaId, "改預設的目標響度", pickKeys("target_lufs"), put, { target_lufs: lufs })) did.push(`新專案的目標響度 ${lufs} LUFS`);
  if (folder === "beside" && swap(mediaId, "改輸出資料夾", pickKeys("output_dir"), put, { output_dir: null })) did.push("輸出跟音檔放一起");
  const made = editsSince(before);
  if (folder === "pick")
    void pickDirectory()
      .then((d) => d && useProject.getState().activeMediaId === mediaId && swap(mediaId, "改輸出資料夾", pickKeys("output_dir"), put, { output_dir: d }) && toast.success(tr("之後輸出到 {dir}", { dir: d })))
      .catch((e) => toast.error(errMessage(e)));
  const picking = folder === "pick" ? "選資料夾的視窗打開了，使用者選好就會換；他按取消就不會換，不要說已經換好了。" : "";
  if (!did.length) {
    if (picking) return { label: tr("打開選資料夾的視窗"), text: picking };
    if ([q, lang, lufs, folder].some(given)) throw new ToolError(`沒有變化：本來就是這樣。\n${settingsText()}`);
    return { label: tr("看設定"), text: settingsText() };
  }
  const what = did.join("、");
  return { edit: true, made, label: tr("設定：{what}", { what: did.map((x) => x.replace(/（.*）$/, "")).join("、") }), text: `改好了：${what}。${q || lang ? "下次辨識才會用到，現在的逐字稿不會變。" : ""}${picking}` };
}

// ---- 背景工作 ----

const JOB: Partial<Record<JobKind, string>> = { analyze: "語音辨識", render: "輸出", convert: "轉檔", merge: "合併", stems: "加分軌", waveform: "算波形", outline: "AI 分析章節", proof: "AI 校對", shownotes: "AI 寫文案", join: "找接點" };

function jobs(mediaId: string, args: Args): ToolOut {
  open(mediaId);
  const list = useJobs.getState().jobs.filter((j) => j.status === "running" || j.status === "queued");
  const say = (j: (typeof list)[number]) => JOB[j.kind] ?? j.kind;
  if ((among(args.action, "action", ["list", "cancel"]) ?? "list") === "list")
    return { label: tr("看正在跑的工作"), text: list.length ? list.map((j) => `${j.id}：${say(j)}，${j.step}${j.pct === null ? "" : ` ${Math.round(j.pct)}%`}（${isOwnJob(j.id) ? "你開始的，可以取消" : "使用者開始的，要他自己取消"}）`).join("\n") : "現在沒有工作在跑。" };
  const id = text(args.job, 60);
  const mine = list.filter((j) => isOwnJob(j.id));
  const j = id ? list.find((x) => x.id === id) : mine.length === 1 ? mine[0] : undefined;
  if (!j) throw new ToolError(id ? "沒有這個工作，或已經做完了。" : mine.length ? "你開始的不只一個，要給 job（用 action: list 看）。" : "現在沒有你開始的工作。使用者自己開始的，請他按那個工作旁邊的 ✕。");
  if (!isOwnJob(j.id)) throw new ToolError(`「${say(j)}」是使用者自己開始的，請他按那個工作旁邊的 ✕。`);
  useJobs.getState().cancel(j.id);
  return { label: tr("取消「{what}」", { what: say(j) }), text: `取消了「${say(j)}」。${j.kind === "analyze" ? "原本的逐字稿（如果有）還在。" : ""}` };
}

export const WINDOW_TOOLS: ToolSpec[] = [
  {
    name: "prepare_window",
    description:
      '打開視窗並先設好選項，最後一下由使用者按（輸出用 prepare_export）。只給他講到的。window：convert 轉檔、從影片抽聲音（files、format、normalize 拉到 −16、sample_rate、channels、bit_depth、copy_if_possible）；merge 把幾個檔接成一個新檔（files 照先後、join 是 gap 留空白或 crossfade 交越、join_ms、normalize 拉到同一響度、channels）；intro_outro 片頭片尾音樂（files 給一個、where、gain_db、duck 講話時變小聲）；captions 只存字幕或逐字稿（format：srt、vtt、md、txt）。files 是媒體清單裡的檔名或 id，["all"] 是全部；轉檔要用別的檔就給 pick: true 讓他選。視窗開著時再呼叫一次，會留著你之前設的。',
    inputSchema: S(
      {
        window: { type: "string", ...one(Object.keys(WINDOW)) },
        files: { type: "array", items: STR },
        pick: FLAG,
        format: STR,
        normalize: FLAG,
        sample_rate: { type: "integer", ...one([0, 44100, 48000]) },
        channels: { type: "string", ...one(["auto", "mono", "stereo"]) },
        bit_depth: { type: "integer", ...one([16, 24, 32]) },
        copy_if_possible: FLAG,
        join: { type: "string", ...one(Object.keys(JOIN)) },
        join_ms: { type: "number", minimum: 0 },
        where: { type: "string", ...one(["intro", "outro"]) },
        gain_db: { type: "number" },
        duck: FLAG,
      },
      ["window"],
    ),
    run: prepareWindow,
  },
  {
    name: "change_settings",
    description: "設定視窗裡的：speech_model 語音辨識用哪個模型、speech_language 辨識語言（zh、en、ja、auto）、default_lufs 新專案的目標響度（現在這一集的用 set_sound）、output_folder（pick 打開視窗讓使用者選資料夾；beside 跟音檔放一起）。什麼都不給就是看現在的設定。介面語言、主題、鬆緊用 menu_command；用哪個 AI、登入、允許權限要使用者自己到設定裡改。",
    inputSchema: S({ speech_model: STR, speech_language: { type: "string", ...one(Object.keys(LANG)) }, default_lufs: { type: "number", ...one(LOUDNESS_TARGETS.map((x) => x.value)) }, output_folder: { type: "string", ...one(["pick", "beside"]) } }),
    run: () => {
      throw new ToolError("這個工具現在用不了。");
    },
    later: changeSettings,
  },
  {
    name: "background_jobs",
    description: "正在跑的工作（語音辨識、輸出、轉檔…）：list 看進度；cancel 取消你自己開始的那一個（job 是 list 列的編號）。使用者開始的、清掉紀錄，都要他自己按。",
    inputSchema: S({ action: { type: "string", ...one(["list", "cancel"]) }, job: STR }),
    run: jobs,
  },
];
