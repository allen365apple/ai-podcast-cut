// 最後更新：2026-12-29 04:16（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：共用詞表與規則包會去 GitHub 抓最新的；詞表換新版時照新的跟（拿掉的拿掉、改的跟著改）
// 一個節目的夥伴共用同一份詞表和上架規則。這兩樣是節目自己的內容，不寫進程式：
// 放在設定資料夾的 team/ 底下，頁面打開就讀。資料夾裡有寫來源網址的話，主程式再去抓最新的，
// 有換新就再帶入一次（src-tauri/src/team.rs）。沒有這些檔的電腦什麼都不會發生。
import { followGlossary, fromSettings, importGlossary, tidy, toSettings } from "../analysis/glossary";
import { api } from "../api";
import { t } from "../i18n";
import { useSettings } from "../store/settings";
import { usePublish } from "../store/shownotes";
import { toast } from "../ui";
import { isWeb } from "./env";

/** 舊的放法：跟網頁放在一起。主程式還沒有新指令、或新位置沒有檔時讀這裡。 */
const PACK_URL = "/local/publish-pack.json";
const GLOSSARY_URL = "/local/glossary.txt";
/** 上次帶入的是哪一版詞表（內容的指紋）。同一版只帶一次，使用者之後自己刪掉的詞不會又跑回來。 */
const SEEN_KEY = "aicut:team:glossary";
/** 上次帶入的那一版的內容：下一版拿它來比，才知道哪些是上游拿掉、改掉的。 */
const LAST_KEY = "aicut:team:glossary:last";

async function fetched(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return null;
    const text = await r.text();
    // 開發用的伺服器找不到檔會回首頁，那不是我們要的檔
    return text.trim() && !text.trimStart().startsWith("<") ? text : null;
  } catch {
    return null;
  }
}

function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
}

const recall = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 記不住只是下次再合一次，結果一樣 */
  }
};

async function teamGlossary(text: string | null): Promise<void> {
  if (!text) return;
  const stamp = fingerprint(text);
  const last = recall(LAST_KEY);
  if (recall(SEEN_KEY) === stamp) {
    // 這個功能之前帶入的沒有留內容：補上，下一版才有得比
    if (last === null) remember(LAST_KEY, text);
    return;
  }
  const next = importGlossary(text, "glossary.txt").entries;
  if (!next.length) return;
  const s = useSettings.getState().s;
  const base = fromSettings(s.hotwords, s.corrections);
  const old = last ? importGlossary(last, "glossary.txt").entries : [];
  // 沒有上一版就跟按「匯入詞表」同一條路：只加新的，原本自己加的、改過的標記都不動
  const merged = tidy(followGlossary(base, old, next));
  const want = toSettings(merged);
  if (want.hotwords !== (s.hotwords ?? "") || want.corrections !== (s.corrections ?? "")) {
    await useSettings.getState().save(want);
    const now = useSettings.getState().s;
    if (now.hotwords !== want.hotwords) return; // 沒存進去：下次打開再試
    toast.success(last === null ? t("帶入共用詞表：{n} 個詞", { n: merged.length }) : t("共用詞表更新了"));
  }
  remember(SEEN_KEY, stamp);
  remember(LAST_KEY, text);
}

function teamPack(text: string | null): void {
  if (text && usePublish.getState().wantsTeamPack()) usePublish.getState().adoptTeamPack(text);
}

async function adopt(): Promise<void> {
  const own = await api.teamRead().catch(() => null);
  const [glossary, pack] = await Promise.all([own?.glossary ?? fetched(GLOSSARY_URL), own?.pack ?? fetched(PACK_URL)]);
  teamPack(pack);
  await teamGlossary(glossary);
}

/** 抓最新的；有換新就再帶入一次。不等它：沒網路時頁面照樣馬上能用。 */
async function refresh(): Promise<void> {
  const r = await api.teamSync().catch(() => null);
  if (r && (r.glossary === "updated" || r.pack === "updated")) await adopt();
}

let once: Promise<void> | null = null;

/** 設定讀進來之後呼叫。整頁只做一次；桌面版不做。 */
export function loadTeamDefaults(): Promise<void> {
  if (!isWeb()) return Promise.resolve();
  return (once ??= adopt()
    .catch(() => {})
    .then(() => {
      void refresh().catch(() => {});
    }));
}
