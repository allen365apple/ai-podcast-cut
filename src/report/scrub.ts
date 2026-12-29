// 最後更新：2026-12-29 20:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：檔名和集名可以留，只遮資料夾路徑、信箱、金鑰
// 回報會公開在 GitHub 上。檔名可以留；資料夾路徑裡有電腦的使用者名稱，整段遮掉。
// 路徑到哪裡結束沒辦法確定（名字裡可以有空白、括號、撇號），所以從路徑開頭遮到那一行最後一個斜線，留下檔名；
// 認不出副檔名的，遮到行尾。

const EXT = "wav|mp3|m4a|flac|aac|ogg|opus|aiff?|mp4|mov|mkv|webm|srt|vtt|json|txt|md|drt|xml";
const START = String.raw`(?:file://|~/|(?<![\w/.:])/(?:Users|Volumes|private|var|tmp|home|Applications|Library|opt)/|(?<![A-Za-z])[A-Za-z]:[\\/](?!/)|\\\\)`;
const PATH = new RegExp(String.raw`${START}(?:(?:[^\n]*[\\/])?([^\n\\/]*\.(?:${EXT})(?!\w))|[^\n]*)`, "gi");
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const KEY = /\b(?:sk|ghp|gho|ghs|github_pat|AIza|xox[abp])[-_]?[A-Za-z0-9_-]{12,}/g;

export const scrub = (text: string): string =>
  text
    .replace(EMAIL, "〈信箱〉")
    .replace(KEY, "〈金鑰〉")
    .replace(PATH, (_, name?: string) => (name ? `〈路徑〉/${name}` : "〈路徑〉"));
