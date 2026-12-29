// 最後更新：2026-12-29 20:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：遮得更徹底：括號、撇號、空白都算檔名；分成錯誤訊息和對話兩種遮法
// 回報會公開在 GitHub 上。錯誤訊息裡常有完整路徑和檔名（檔名多半就是集名），寧可多遮。
// 路徑到哪裡結束沒辦法確定（名字裡可以有空白、括號、撇號），所以從路徑開頭遮到那一行最後一個副檔名；沒有副檔名就遮到行尾。

const EXT = "wav|mp3|m4a|flac|aac|ogg|opus|aiff?|mp4|mov|mkv|webm|srt|vtt|json|txt|md|drt|xml";
const START = String.raw`(?:file://|~/|(?<![\w/.:])/(?:Users|Volumes|private|var|tmp|home|Applications|Library|opt)/|(?<![A-Za-z])[A-Za-z]:[\\/](?!/)|\\\\)`;
const PATH = new RegExp(String.raw`${START}(?:[^\n]*\.(?:${EXT})(?!\w)(?![^\n]*[\\/])|[^\n]*)`, "gi");
/** 已經換成〈檔案.wav〉的不要再換一次。 */
const DONE = String.raw`(?<!〈檔案\.\w+(?=〉))`;
/** 只有檔名、沒有路徑：錯誤訊息裡從引號、冒號或行首開始都算檔名。 */
const NAME = new RegExp(String.raw`[^\n"「」『』：:〈〉/\\]+\.(${EXT})(?!\w)${DONE}`, "gi");
/** 人打的字、AI 講的話：只遮連在一起的那一串（括號裡可以有空白），不然會把整句話吃掉。 */
const WORD = new RegExp(String.raw`(?:（[^）\n]*）|\([^)\n]*\)|[^\s"「」『』<>|：:，。；、/\\〈〉（(])+\.(${EXT})(?!\w)${DONE}`, "gi");
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const KEY = /\b(?:sk|ghp|gho|ghs|github_pat|AIza|xox[abp])[-_]?[A-Za-z0-9_-]{12,}/g;

const file = (ext?: string) => (ext ? `〈檔案.${ext.toLowerCase()}〉` : "〈檔案〉");

/** names：這個專案的名字、音檔的名字，出現就遮掉。said：這是人或 AI 講的話，不是錯誤訊息。 */
export function scrub(text: string, names: readonly string[] = [], said = false): string {
  let s = text;
  // 長的先換，免得「EP1」先把「EP1 特別集」切開
  for (const n of [...names].map((x) => x.trim()).filter((x) => x.length > 1).sort((a, b) => b.length - a.length)) s = s.split(n).join("〈名稱〉");
  return s
    .replace(EMAIL, "〈信箱〉")
    .replace(KEY, "〈金鑰〉")
    .replace(PATH, (m) => file(new RegExp(`\\.(${EXT})$`, "i").exec(m)?.[1]))
    .replace(said ? WORD : NAME, (_, ext: string) => file(ext));
}
